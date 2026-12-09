import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { connect } from 'amqplib';
import type { Message } from 'amqplib';

type AmqpConnection = Awaited<ReturnType<typeof connect>>;
type AmqpConfirmChannel = Awaited<ReturnType<AmqpConnection['createConfirmChannel']>>;

const exchange = 'bank.events.v1';
const routingKeys = {
  TransferPosted: 'transfer.posted.v1',
  AccountStatusChanged: 'account.status.changed.v1',
} as const;

type OutboxRow = {
  event_id: string;
  type: keyof typeof routingKeys;
  payload: unknown;
  attempt_count: number;
};

@Injectable()
export class OutboxPublisher implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(OutboxPublisher.name);
  private conn?: AmqpConnection;
  private channel?: AmqpConfirmChannel;
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(private readonly db: DataSource) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.drain(), 1000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.conn?.close().catch(() => undefined);
  }

  private async ensureChannel() {
    if (this.channel) return this.channel;
    if (!this.conn) {
      const conn = await connect(process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672');
      this.conn = conn;
      conn.on('error', () => this.log.warn('RabbitMQ outbox connection error'));
      conn.once('close', () => {
        if (this.conn === conn) {
          this.conn = undefined;
          this.channel = undefined;
        }
      });
    }

    const channel = await this.conn.createConfirmChannel();
    channel.on('error', () => this.log.warn('RabbitMQ outbox channel error'));
    channel.once('close', () => {
      if (this.channel === channel) this.channel = undefined;
    });
    await channel.assertExchange(exchange, 'topic', { durable: true });
    this.channel = channel;
    return channel;
  }

  private async publish(channel: AmqpConfirmChannel, row: OutboxRow) {
    const routingKey = routingKeys[row.type];
    await new Promise<void>((resolve, reject) => {
      let returned = false;
      // RabbitMQ returns an unroutable mandatory message before its publisher confirm.
      const onReturn = (message: Message) => {
        if (message.properties.messageId === row.event_id) returned = true;
      };
      channel.on('return', onReturn);
      try {
        channel.publish(exchange, routingKey, Buffer.from(JSON.stringify(row.payload)), {
          persistent: true,
          mandatory: true,
          contentType: 'application/json',
          messageId: row.event_id,
        }, (error) => {
          channel.off('return', onReturn);
          if (error) reject(error);
          else if (returned) reject(new Error('No queue bound for outbox event'));
          else resolve();
        });
      } catch (error) {
        channel.off('return', onReturn);
        reject(error);
      }
    });
  }

  private async drain() {
    if (this.busy) return;
    this.busy = true;
    try {
      const channel = await this.ensureChannel();
      const rows = await this.db.transaction(async (manager) => {
        const items: OutboxRow[] = await manager.query(
          `SELECT event_id,type,payload,attempt_count FROM outbox
            WHERE published_at IS NULL AND (lease_until IS NULL OR lease_until<now())
            ORDER BY created_at,event_id LIMIT 20 FOR UPDATE SKIP LOCKED`,
        );
        for (const item of items) {
          await manager.query(
            "UPDATE outbox SET lease_until=now()+interval '30 seconds',attempt_count=attempt_count+1 WHERE event_id=$1",
            [item.event_id],
          );
        }
        return items;
      });
      for (const row of rows) {
        try {
          await this.publish(channel, row);
          await this.db.query(
            'UPDATE outbox SET published_at=now(),lease_until=NULL WHERE event_id=$1 AND attempt_count=$2',
            [row.event_id, row.attempt_count + 1],
          );
        } catch {
          this.log.warn(`Outbox delivery deferred for event ${row.event_id}; the publisher will retry`);
        }
      }
    } catch {
      this.log.warn('Outbox delivery deferred; the publisher will retry');
    } finally {
      this.busy = false;
    }
  }
}
