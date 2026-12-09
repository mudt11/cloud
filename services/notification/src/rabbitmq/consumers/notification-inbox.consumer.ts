import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { randomUUID } from 'node:crypto';
import * as amqplib from 'amqplib';
import {
  RabbitMqService,
  TRANSFER_POSTED_ROUTING_KEY,
  ACCOUNT_STATUS_CHANGED_ROUTING_KEY,
  RETRY_DELAYS_MS,
} from '../rabbitmq.service';
import type { TransferPostedEvent } from '../events/transfer-posted.event';
import type { AccountStatusChangedEvent } from '../events/account-status-changed.event';
import { NotificationEntity } from '../../notifications/entities/notification.entity';
import { ConsumerInboxEntity } from '../../common/entities/consumer-inbox.entity';

export const NOTIFICATION_QUEUE = 'notification.inbox.v1';
export const NOTIFICATION_DLQ = 'notification.inbox.dlq.v1';
export const NOTIFICATION_RETRY_QUEUE = `${NOTIFICATION_QUEUE}.retry`;
const CONSUMER_NAME = 'notification-inbox';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const accountStatuses = ['ACTIVE', 'FROZEN'];
type InboxEvent = TransferPostedEvent | AccountStatusChangedEvent;

function isUuid(value: unknown): boolean {
  return typeof value === 'string' && uuid.test(value);
}

export class PermanentConsumerError extends Error {}

/**
 * Notification Consumer — Tài liệu 06 E01, E02 & N01
 *
 * - Exchange bank.events.v1, routing keys transfer.posted.v1 and account.status.changed.v1
 * - Queue notification.inbox.v1, DLQ notification.inbox.dlq.v1
 * - Trong cùng một DB transaction: chèn consumer_inbox và tạo thông báo của sự kiện
 * - Lỗi tạm thời: retry sau 5, 15, 30, 60, 120s (tổng 6 lần) rồi mới vào DLQ
 */
@Injectable()
export class NotificationInboxConsumer implements OnModuleInit {
  private readonly logger = new Logger(NotificationInboxConsumer.name);

  constructor(
    private readonly rabbitMqService: RabbitMqService,
    private readonly dataSource: DataSource,
    @InjectRepository(NotificationEntity)
    private readonly notificationRepo: Repository<NotificationEntity>,
    @InjectRepository(ConsumerInboxEntity)
    private readonly inboxRepo: Repository<ConsumerInboxEntity>,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
      return;
    }
    this.rabbitMqService.onReady(() => this.setupConsumer());
  }

  private async setupConsumer(): Promise<void> {
    try {
      await this.rabbitMqService.assertQueueTopology(
        NOTIFICATION_QUEUE,
        NOTIFICATION_DLQ,
        TRANSFER_POSTED_ROUTING_KEY,
        ACCOUNT_STATUS_CHANGED_ROUTING_KEY,
      );
      const channel = this.rabbitMqService.getChannel();
      if (!channel) {
        this.logger.warn('No channel available — consumer not started');
        return;
      }

      await channel.prefetch(1);

      await channel.consume(NOTIFICATION_QUEUE, async (msg) => {
        if (!msg) return;
        await this.processMessage(msg, channel);
      });

      this.logger.log(`Consumer started on queue '${NOTIFICATION_QUEUE}'`);
    } catch (err) {
      this.logger.error('Failed to setup NotificationInboxConsumer', err);
    }
  }

  private async processMessage(
    msg: amqplib.ConsumeMessage,
    channel: amqplib.ConfirmChannel,
  ): Promise<void> {
    let event: InboxEvent;
    try {
      event = JSON.parse(msg.content.toString('utf8')) as InboxEvent;
    } catch (err) {
      this.logger.error('Invalid JSON in notification event -> DLQ', err);
      channel.nack(msg, false, false);
      return;
    }

    try {
      this.validateEvent(event);
      await this.handleEvent(event);
      channel.ack(msg);
    } catch (err) {
      if (err instanceof PermanentConsumerError) {
        this.logger.error(
          `[E02] Permanent error for event=${event?.eventId}: ${err.message} -> DLQ`,
        );
        channel.nack(msg, false, false);
        return;
      }

      const headers = msg.properties.headers || {};
      const retryCount = Number(headers['x-retry-count'] || 0);

      if (retryCount >= RETRY_DELAYS_MS.length) {
        this.logger.error(
          `[E02] Exhausted ${retryCount + 1} attempts for event=${event?.eventId} -> DLQ`,
          err,
        );
        channel.nack(msg, false, false);
        return;
      }

      const delayMs = RETRY_DELAYS_MS[retryCount];
      try {
        await this.rabbitMqService.sendToQueueWithConfirm(
          NOTIFICATION_RETRY_QUEUE,
          msg.content,
          {
            expiration: String(delayMs),
            messageId: msg.properties.messageId,
            headers: {
              ...headers,
              'x-retry-count': retryCount + 1,
            },
          },
        );
        channel.ack(msg);
        this.logger.warn(
          `[E02] Scheduled retry #${retryCount + 1} in ${delayMs / 1000}s for event=${event?.eventId}`,
        );
      } catch (publishErr) {
        this.logger.error(
          `[E02] Failed to schedule retry for event=${event?.eventId} -> requeue`,
          publishErr,
        );
        channel.nack(msg, false, true);
      }
    }
  }

  validateEvent(event: InboxEvent): void {
    if (!event || typeof event !== 'object') {
      throw new PermanentConsumerError('Event body must be an object');
    }
    if (event.schemaVersion !== 1) {
      throw new PermanentConsumerError(
        `Unsupported schemaVersion=${String(event.schemaVersion)}`,
      );
    }
    if (event.eventType === 'AccountStatusChanged') {
      const payload = event.payload;
      const reasonLength = typeof payload?.reason === 'string' ? [...payload.reason.trim()].length : 0;
      if (!isUuid(event.eventId) || !payload
          || !isUuid(payload.accountId) || !isUuid(payload.recipientUserId)
          || typeof payload.accountNumberLastFour !== 'string' || !/^[0-9]{4}$/.test(payload.accountNumberLastFour)
          || !accountStatuses.includes(payload.oldStatus) || !accountStatuses.includes(payload.newStatus)
          || payload.oldStatus === payload.newStatus || reasonLength < 5 || reasonLength > 500
          || typeof event.occurredAt !== 'string' || !Number.isFinite(Date.parse(event.occurredAt))) {
        throw new PermanentConsumerError('Invalid AccountStatusChanged fields');
      }
      return;
    }
    if (event.eventType !== 'TransferPosted') throw new PermanentConsumerError('Unexpected notification event type');
    if (
      !event.eventId ||
      !event.payload ||
      !event.payload.transferId ||
      !event.payload.fromUserId ||
      !event.payload.toUserId ||
      !event.payload.amount
    ) {
      throw new PermanentConsumerError('Missing required fields in TransferPosted');
    }
  }

  async handleEvent(event: InboxEvent): Promise<void> {
    const { eventId } = event;

    const inserted = await this.dataSource.transaction(async (manager) => {
      // Ghi consumer_inbox và thông báo trong cùng một transaction.
      const inboxInsert = await manager
        .createQueryBuilder()
        .insert()
        .into(ConsumerInboxEntity)
        .values({ consumerName: CONSUMER_NAME, eventId })
        .orIgnore()
        .execute();

      const insertedRows =
        Array.isArray(inboxInsert.raw) ? inboxInsert.raw.length : undefined;
      const alreadyExists =
        insertedRows === 0 ||
        (typeof inboxInsert.raw?.rowCount === 'number' &&
          inboxInsert.raw.rowCount === 0);

      if (alreadyExists) {
        this.logger.log(`[E02] Duplicate event ${eventId} — skipped`);
        return false;
      }

      const notifications = this.createNotifications(manager, event);
      await manager
        .createQueryBuilder()
        .insert()
        .into(NotificationEntity)
        .values(notifications)
        .orIgnore()
        .execute();
      return true;
    });
    if (inserted) this.logger.log(`[Notification] Processed ${event.eventType} event=${eventId}`);
  }

  private createNotifications(manager: EntityManager, event: InboxEvent) {
    if (event.eventType === 'AccountStatusChanged') {
      const { payload } = event;
      return [manager.create(NotificationEntity, {
        id: randomUUID(),
        eventId: event.eventId,
        recipientUserId: payload.recipientUserId,
        type: 'ACCOUNT_STATUS_CHANGED',
        accountId: payload.accountId,
        accountNumberLastFour: payload.accountNumberLastFour,
        accountStatus: payload.newStatus,
        reason: payload.reason.trim(),
        message: payload.newStatus === 'FROZEN' ? 'Tài khoản VND đã bị khóa' : 'Tài khoản VND đã được mở khóa',
        createdAt: new Date(event.occurredAt),
        readAt: null,
      })];
    }

    const { eventId, payload } = event;
    return [
      manager.create(NotificationEntity, {
        id: randomUUID(),
        eventId,
        recipientUserId: payload.fromUserId,
        type: 'TRANSFER_SUCCEEDED',
        transferId: payload.transferId,
        direction: 'OUTGOING',
        amount: payload.amount,
        currency: payload.currency || 'VND',
        message: this.buildOutgoingMessage(
          payload.amount,
          payload.currency || 'VND',
          payload.toAccountNumber,
        ),
        readAt: null,
      }),
      manager.create(NotificationEntity, {
        id: randomUUID(),
        eventId,
        recipientUserId: payload.toUserId,
        type: 'TRANSFER_SUCCEEDED',
        transferId: payload.transferId,
        direction: 'INCOMING',
        amount: payload.amount,
        currency: payload.currency || 'VND',
        message: this.buildIncomingMessage(
          payload.amount,
          payload.currency || 'VND',
          payload.fromAccountNumber,
        ),
        readAt: null,
      }),
    ];
  }

  private formatVnd(amount: string): string {
    try {
      return new Intl.NumberFormat('vi-VN').format(BigInt(amount));
    } catch {
      return amount;
    }
  }

  private buildOutgoingMessage(
    amount: string,
    currency: string,
    toAccountNumber: string,
  ): string {
    return `Bạn đã chuyển ${this.formatVnd(amount)} ${currency} đến tài khoản ${toAccountNumber}`;
  }

  private buildIncomingMessage(
    amount: string,
    currency: string,
    fromAccountNumber: string,
  ): string {
    return `Bạn đã nhận ${this.formatVnd(amount)} ${currency} từ tài khoản ${fromAccountNumber}`;
  }
}
