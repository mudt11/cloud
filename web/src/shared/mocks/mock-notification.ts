import type { ApiErrorEnvelope, BankNotification, NotificationListResponse, Transfer, TransferNotification } from '../api/contracts';
import { formatVnd } from '../format/format-vnd';

const listFields = new Set(['page', 'pageSize', 'unreadOnly']);
const mailboxes = new Map<string, Map<string, BankNotification>>();

export function recordMockTransferNotifications(transfer: Transfer, recipientUserId: string) {
  if (transfer.status !== 'SUCCEEDED' || !transfer.committedAt) return;

  const createdAt = transfer.committedAt;
  const amount = formatVnd(transfer.amount);

  function record(userId: string, direction: TransferNotification['direction'], message: string) {
    const mailbox = mailboxes.get(userId) ?? new Map<string, BankNotification>();
    if (mailbox.has(transfer.id)) return;

    mailbox.set(transfer.id, {
      id: crypto.randomUUID(),
      transferId: transfer.id,
      type: 'TRANSFER_SUCCEEDED',
      direction,
      amount: transfer.amount,
      currency: transfer.currency,
      message,
      createdAt,
      readAt: null,
    });
    mailboxes.set(userId, mailbox);
  }

  record(transfer.requesterUserId, 'OUTGOING', `Bạn đã chuyển ${amount} đến tài khoản ${transfer.toAccountNumber}`);
  record(recipientUserId, 'INCOMING', `Bạn đã nhận ${amount} từ tài khoản ${transfer.fromAccountNumber}`);
}

function invalidQuery(field: string, code: string, message: string): ApiErrorEnvelope['error'] {
  return {
    code: 'VALIDATION_ERROR',
    message: 'Bộ lọc thông báo không hợp lệ.',
    details: [{ field, code, message }],
  };
}

export function listMockNotifications(
  params: URLSearchParams,
  userId: string,
): Omit<NotificationListResponse, 'requestId'> | ApiErrorEnvelope['error'] {
  for (const key of params.keys()) {
    if (!listFields.has(key)) return invalidQuery(key, 'UNKNOWN_FIELD', 'Bộ lọc này không được hỗ trợ.');
    if (params.getAll(key).length > 1) return invalidQuery(key, 'INVALID_TYPE', 'Chỉ truyền một giá trị.');
  }

  const page = Number(params.get('page') ?? 1);
  const pageSize = Number(params.get('pageSize') ?? 20);
  const unreadOnly = params.get('unreadOnly') ?? 'false';
  if (!Number.isSafeInteger(page)) return invalidQuery('page', 'INVALID_TYPE', 'Trang phải là số nguyên.');
  if (page < 1) return invalidQuery('page', 'OUT_OF_RANGE', 'Trang phải từ 1 trở lên.');
  if (!Number.isSafeInteger(pageSize)) return invalidQuery('pageSize', 'INVALID_TYPE', 'Số mục mỗi trang phải là số nguyên.');
  if (pageSize < 1 || pageSize > 100) {
    return invalidQuery('pageSize', 'OUT_OF_RANGE', 'Số mục mỗi trang phải từ 1 đến 100.');
  }
  if (unreadOnly !== 'true' && unreadOnly !== 'false') {
    return invalidQuery('unreadOnly', 'INVALID_VALUE', 'unreadOnly chỉ nhận giá trị true hoặc false.');
  }

  const notifications = [...(mailboxes.get(userId)?.values() ?? [])];
  const unread = notifications.filter((notification) => notification.readAt === null);
  const filtered = unreadOnly === 'true' ? unread : notifications;
  filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

  const offset = (page - 1) * pageSize;
  return {
    data: { items: filtered.slice(offset, offset + pageSize) },
    meta: {
      page,
      pageSize,
      totalItems: filtered.length,
      totalPages: Math.ceil(filtered.length / pageSize),
      unreadCount: unread.length,
    },
  };
}

export function markMockNotificationRead(userId: string, notificationId: string) {
  const mailbox = mailboxes.get(userId);
  if (!mailbox) return undefined;

  for (const [transferId, notification] of mailbox) {
    if (notification.id !== notificationId) continue;
    if (notification.readAt !== null) return notification;

    const updated = { ...notification, readAt: new Date().toISOString() };
    mailbox.set(transferId, updated);
    return updated;
  }
  return undefined;
}
