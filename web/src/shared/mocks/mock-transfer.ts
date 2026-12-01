import type { ApiErrorDetail, PaginatedResponse, ReportSummary, Transfer, TransferInput } from '../api/contracts';
import {
  accountNumberPattern,
  normalizeTransferAmount,
  normalizeTransferDescription,
} from '../../features/transfers/transfer-validation';
import { applyMockTransfer, findMockAccountById, findMockAccountByNumber, getMockAccount } from './mock-account';
import { recordMockTransferNotifications } from './mock-notification';
import { mockTransferState, saveMockTransferState } from './mock-transfer-storage';

export const mockTransferIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const idempotencyKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const supportedFields = ['fromAccountId', 'toAccountNumber', 'amount', 'description'];
const listFields = new Set(['page', 'pageSize', 'fromDate', 'toDate', 'status', 'accountId', 'direction']);
const reportFields = new Set(['fromDate', 'toDate', 'scope', 'accountId']);
const exportFields = new Set([...reportFields, 'direction']);
const reportAccountIdPattern = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
const transferStatuses = new Set(['PENDING', 'SUCCEEDED', 'REJECTED']);
const directions = new Set(['INCOMING', 'OUTGOING']);
const dayMs = 86_400_000;
const vietnamOffsetMs = 7 * 3_600_000;
const exportMaxRows = 10_000;
const exportHeader = 'transferId,committedAt,fromAccountNumber,toAccountNumber,direction,amount,currency,description';
const settlementDelayMs = 1_100;

type TransferMockError = { status: number; code: string; message: string; details?: ApiErrorDetail[] };
type TransferMockResult = { transfer: Transfer; replayed: boolean } | TransferMockError;
type TransferListMockResult = Omit<PaginatedResponse<Transfer>, 'requestId'> | TransferMockError;
type ReportContext = {
  accountId: string | null;
  fromDate: string;
  toDate: string;
  dateRange: { startUtc: number; endUtcExclusive: number };
};

const { transfers: transfersById, intents: intentsByKey } = mockTransferState;

function validatedBody(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;

  const fields = input as Record<string, unknown>;
  const { fromAccountId, toAccountNumber, amount, description = '' } = fields;
  if (
    Object.keys(fields).some((field) => !supportedFields.includes(field))
    || typeof fromAccountId !== 'string' || !mockTransferIdPattern.test(fromAccountId)
    || typeof toAccountNumber !== 'string' || !accountNumberPattern.test(toAccountNumber)
    || typeof amount !== 'string' || amount !== normalizeTransferAmount(amount)
    || typeof description !== 'string'
  ) return undefined;

  const normalizedDescription = normalizeTransferDescription(description);
  if (Array.from(normalizedDescription).length > 140) return undefined;

  return { fromAccountId, toAccountNumber, amount, description: normalizedDescription } satisfies Required<TransferInput>;
}

function canReadTransfer(transfer: Transfer, userId: string, ownAccountId: string | undefined, allowAdmin: boolean) {
  return allowAdmin
    || transfer.requesterUserId === userId
    || (transfer.status === 'SUCCEEDED' && ownAccountId === transfer.toAccountId);
}

export function getMockTransfer(transferId: string, userId: string, allowAdmin: boolean) {
  const transfer = transfersById.get(transferId);
  const ownAccountId = getMockAccount(userId)?.id;
  return transfer && canReadTransfer(transfer, userId, ownAccountId, allowAdmin) ? transfer : undefined;
}

function invalidQuery(field: string, code: string, message: string): TransferMockError {
  return {
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Bộ lọc giao dịch không hợp lệ.',
    details: [{ field, code, message }],
  };
}

function parseCalendarDate(value: string) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return null;
  const utcMs = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return new Date(utcMs).toISOString().slice(0, 10) === value ? utcMs : null;
}

function parseMockDateRange(fromDate: string, toDate: string) {
  const fromMs = parseCalendarDate(fromDate);
  const toMs = parseCalendarDate(toDate);
  if (fromMs === null) return invalidQuery('query.fromDate', 'INVALID_FORMAT', 'Ngày bắt đầu không hợp lệ.');
  if (toMs === null) return invalidQuery('query.toDate', 'INVALID_FORMAT', 'Ngày kết thúc không hợp lệ.');
  if (fromMs > toMs) {
    return invalidQuery('query.fromDate', 'OUT_OF_RANGE', 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  }
  if (toMs - fromMs >= 31 * dayMs) {
    return invalidQuery('query.toDate', 'OUT_OF_RANGE', 'Chọn khoảng thời gian tối đa 31 ngày.');
  }
  return { startUtc: fromMs - vietnamOffsetMs, endUtcExclusive: toMs + dayMs - vietnamOffsetMs };
}

function validateQueryFields(params: URLSearchParams, fields: ReadonlySet<string>) {
  for (const key of params.keys()) {
    if (!fields.has(key)) return invalidQuery(key, 'UNKNOWN_FIELD', 'Bộ lọc này không được hỗ trợ.');
    if (params.getAll(key).length > 1) return invalidQuery(key, 'INVALID_TYPE', 'Chỉ truyền một giá trị.');
  }
}

export function listMockTransfers(params: URLSearchParams, userId: string, allowAdmin: boolean): TransferListMockResult {
  const fieldError = validateQueryFields(params, listFields);
  if (fieldError) return fieldError;

  const page = Number(params.get('page') ?? 1);
  const pageSize = Number(params.get('pageSize') ?? 20);
  if (!Number.isSafeInteger(page)) return invalidQuery('page', 'INVALID_TYPE', 'Trang phải là số nguyên.');
  if (page < 1) return invalidQuery('page', 'OUT_OF_RANGE', 'Trang phải từ 1 trở lên.');
  if (!Number.isSafeInteger(pageSize)) {
    return invalidQuery('pageSize', 'INVALID_TYPE', 'Số mục mỗi trang phải là số nguyên.');
  }
  if (pageSize < 1 || pageSize > 100) {
    return invalidQuery('pageSize', 'OUT_OF_RANGE', 'Số mục mỗi trang phải từ 1 đến 100.');
  }

  const status = params.get('status');
  if (status !== null && !transferStatuses.has(status)) {
    return invalidQuery('status', 'INVALID_VALUE', 'Trạng thái giao dịch không hợp lệ.');
  }

  const direction = params.get('direction');
  if (direction !== null && !directions.has(direction)) {
    return invalidQuery('direction', 'INVALID_VALUE', 'Chiều tiền không hợp lệ.');
  }

  const accountId = params.get('accountId')?.toLowerCase();
  if (accountId !== undefined && !mockTransferIdPattern.test(accountId)) {
    return invalidQuery('accountId', 'INVALID_FORMAT', 'Mã tài khoản phải là UUID hợp lệ.');
  }

  const fromDate = params.get('fromDate');
  const toDate = params.get('toDate');
  if ((fromDate === null) !== (toDate === null)) {
    return invalidQuery(
      fromDate === null ? 'query.fromDate' : 'query.toDate',
      'REQUIRED',
      'Cần nhập cả ngày bắt đầu và ngày kết thúc.',
    );
  }

  const dateRange = fromDate !== null && toDate !== null ? parseMockDateRange(fromDate, toDate) : undefined;
  if (dateRange && 'code' in dateRange) return dateRange;

  if (direction && !accountId) {
    return invalidQuery('query.accountId', 'REQUIRED', 'Cần mã tài khoản khi lọc theo chiều tiền.');
  }
  const ownAccountId = getMockAccount(userId)?.id;
  if (accountId && (allowAdmin ? !findMockAccountById(accountId) : accountId !== ownAccountId)) {
    return { status: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Không tìm thấy tài khoản.' };
  }

  const items = [...transfersById.values()].filter((transfer) => {
    if (!canReadTransfer(transfer, userId, ownAccountId, allowAdmin)) return false;
    if (status && transfer.status !== status) return false;
    if (accountId) {
      const matchesOutgoing = direction !== 'INCOMING' && transfer.fromAccountId === accountId;
      const matchesIncoming = direction !== 'OUTGOING' && transfer.toAccountId === accountId;
      if (!matchesOutgoing && !matchesIncoming) return false;
    }
    if (dateRange) {
      const createdAt = Date.parse(transfer.createdAt);
      return createdAt >= dateRange.startUtc && createdAt < dateRange.endUtcExclusive;
    }
    return true;
  });
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

  const offset = (page - 1) * pageSize;
  return {
    data: { items: items.slice(offset, offset + pageSize) },
    meta: { page, pageSize, totalItems: items.length, totalPages: Math.ceil(items.length / pageSize) },
  };
}

function resolveMockReport(params: URLSearchParams, userId: string, admin: boolean): ReportContext | TransferMockError {
  const fromDate = params.get('fromDate');
  const toDate = params.get('toDate');
  if (!fromDate) return invalidQuery('fromDate', 'REQUIRED', 'Chọn ngày bắt đầu.');
  if (!toDate) return invalidQuery('toDate', 'REQUIRED', 'Chọn ngày kết thúc.');

  const scope = params.get('scope') ?? (admin ? 'SYSTEM' : 'ACCOUNT');
  if (scope !== 'ACCOUNT' && scope !== 'SYSTEM') {
    return invalidQuery('scope', 'INVALID_VALUE', 'Phạm vi báo cáo không hợp lệ.');
  }

  const accountId = params.get('accountId')?.toLowerCase();
  if (accountId !== undefined && !reportAccountIdPattern.test(accountId)) {
    return invalidQuery('accountId', 'INVALID_FORMAT', 'Mã tài khoản phải là UUID hợp lệ.');
  }

  const dateRange = parseMockDateRange(fromDate, toDate);
  if ('code' in dateRange) return dateRange;
  if (scope === 'SYSTEM') {
    if (!admin) return { status: 403, code: 'FORBIDDEN', message: 'Báo cáo toàn hệ thống dành cho quản trị viên.' };
    if (accountId !== undefined) return invalidQuery('accountId', 'INVALID_VALUE', 'Báo cáo hệ thống không nhận Account ID.');
    if (params.has('direction')) return invalidQuery('direction', 'INVALID_VALUE', 'Báo cáo hệ thống không lọc theo chiều tiền.');
    return { accountId: null, fromDate, toDate, dateRange };
  }
  if (admin && !accountId) return invalidQuery('accountId', 'REQUIRED', 'Chọn tài khoản để xem báo cáo.');
  const account = admin && accountId ? findMockAccountById(accountId) : getMockAccount(userId);
  if (!account) return { status: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Bạn chưa mở tài khoản VND.' };
  if (accountId !== undefined && accountId !== account.id) {
    return { status: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Không tìm thấy tài khoản.' };
  }

  return { accountId: account.id, fromDate, toDate, dateRange };
}

function* reportTransfers({ accountId, dateRange }: ReportContext) {
  for (const transfer of transfersById.values()) {
    if (transfer.status !== 'SUCCEEDED' || !transfer.committedAt) continue;
    if (accountId && transfer.fromAccountId !== accountId && transfer.toAccountId !== accountId) continue;

    const committedAt = Date.parse(transfer.committedAt);
    if (committedAt >= dateRange.startUtc && committedAt < dateRange.endUtcExclusive) {
      yield { transfer, committedAt: transfer.committedAt };
    }
  }
}

export function getMockReportSummary(params: URLSearchParams, userId: string, admin: boolean): ReportSummary | TransferMockError {
  const fieldError = validateQueryFields(params, reportFields);
  if (fieldError) return fieldError;
  const report = resolveMockReport(params, userId, admin);
  if ('code' in report) return report;

  let transactionCount = 0;
  let incomingCount = 0;
  let outgoingCount = 0;
  let totalIncoming = 0n;
  let totalOutgoing = 0n;
  let volume = 0n;
  for (const { transfer } of reportTransfers(report)) {
    transactionCount += 1;
    const amount = BigInt(transfer.amount);
    volume += amount;
    if (transfer.toAccountId === report.accountId) {
      incomingCount += 1;
      totalIncoming += amount;
    }
    if (transfer.fromAccountId === report.accountId) {
      outgoingCount += 1;
      totalOutgoing += amount;
    }
  }

  const common = {
    fromDate: report.fromDate,
    toDate: report.toDate,
    currency: 'VND',
    timeZone: 'Asia/Ho_Chi_Minh',
    transactionCount,
    generatedAt: new Date().toISOString(),
    consistency: 'EVENTUAL',
  } as const;
  if (report.accountId === null) {
    return { ...common, scope: 'SYSTEM', accountId: null, incomingCount: null, outgoingCount: null,
      totalIncoming: null, totalOutgoing: null, transferVolume: volume.toString() };
  }
  return {
    ...common, scope: 'ACCOUNT', accountId: report.accountId,
    incomingCount,
    outgoingCount,
    totalIncoming: totalIncoming.toString(),
    totalOutgoing: totalOutgoing.toString(),
    transferVolume: null,
  };
}

function quoteCsvCell(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

export function exportMockReport(params: URLSearchParams, userId: string, admin: boolean): { filename: string; csv: string } | TransferMockError {
  const fieldError = validateQueryFields(params, exportFields);
  if (fieldError) return fieldError;

  const direction = params.get('direction');
  if (direction !== null && !directions.has(direction)) {
    return invalidQuery('direction', 'INVALID_VALUE', 'Chiều tiền không hợp lệ.');
  }

  const report = resolveMockReport(params, userId, admin);
  if ('code' in report) return report;

  const rows: Array<{ transfer: Transfer; committedAt: string }> = [];
  for (const row of reportTransfers(report)) {
    if (direction === 'OUTGOING' && row.transfer.fromAccountId !== report.accountId) continue;
    if (direction === 'INCOMING' && row.transfer.toAccountId !== report.accountId) continue;
    if (rows.length === exportMaxRows) {
      return {
        status: 409,
        code: 'EXPORT_TOO_LARGE',
        message: 'Tệp vượt quá 10.000 dòng dữ liệu. Hãy chọn kỳ báo cáo ngắn hơn.',
      };
    }
    rows.push(row);
  }

  rows.sort((a, b) => a.committedAt.localeCompare(b.committedAt) || a.transfer.id.localeCompare(b.transfer.id));
  const lines = rows.map(({ transfer, committedAt }) => {
    const description = /^[=+\-@\x00-\x1f\x7f]/.test(transfer.description)
      ? `'${transfer.description}`
      : transfer.description;
    return [
      transfer.id,
      committedAt,
      transfer.fromAccountNumber,
      transfer.toAccountNumber,
      report.accountId === null ? 'INTERNAL' : transfer.fromAccountId === report.accountId ? 'OUTGOING' : 'INCOMING',
      transfer.amount,
      transfer.currency,
      description,
    ].map(quoteCsvCell).join(',');
  });

  return {
    filename: `transactions-${report.fromDate}-${report.toDate}.csv`,
    csv: `\uFEFF${[exportHeader, ...lines].join('\r\n')}\r\n`,
  };
}

function settleMockTransfer(transfer: Transfer) {
  if (transfersById.get(transfer.id)?.status !== 'PENDING') return;
  const source = getMockAccount(transfer.requesterUserId);
  const recipient = findMockAccountById(transfer.toAccountId);
  const completion = new Date().toISOString();
  const reasonCode = recipient && source?.id === transfer.fromAccountId
    ? applyMockTransfer(source.userId, recipient.userId, transfer.amount, completion)
    : 'ACCOUNT_NOT_FOUND';
  const settled: Transfer = {
    ...transfer,
    status: reasonCode ? 'REJECTED' : 'SUCCEEDED',
    reasonCode,
    updatedAt: completion,
    committedAt: reasonCode ? null : completion,
  };
  transfersById.set(transfer.id, settled);
  saveMockTransferState();
  if (recipient) recordMockTransferNotifications(settled, recipient.userId);
}

function scheduleMockSettlement(transfer: Transfer) {
  const remaining = Date.parse(transfer.createdAt) + settlementDelayMs - Date.now();
  if (remaining > 0) setTimeout(() => settleMockTransfer(transfer), remaining);
  else settleMockTransfer(transfer);
}

for (const transfer of transfersById.values()) {
  if (transfer.status === 'PENDING') scheduleMockSettlement(transfer);
}

export function createMockTransfer(userId: string, rawKey: string | null, input: unknown): TransferMockResult {
  if (!rawKey || !idempotencyKeyPattern.test(rawKey)) {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Khóa giao dịch không hợp lệ.',
      details: [{ field: 'Idempotency-Key', code: 'INVALID_FORMAT', message: 'Dùng UUID v4 chữ thường.' }],
    };
  }

  const body = validatedBody(input);
  if (!body) return { status: 400, code: 'VALIDATION_ERROR', message: 'Thông tin chuyển tiền không hợp lệ.' };

  const scopedKey = userId + ':' + rawKey;
  const bodyFingerprint = JSON.stringify(body);
  const existing = intentsByKey.get(scopedKey);
  if (existing) {
    if (existing.bodyFingerprint !== bodyFingerprint) {
      return { status: 409, code: 'IDEMPOTENCY_CONFLICT', message: 'Mã yêu cầu đã gắn với nội dung giao dịch khác.' };
    }
    const transfer = transfersById.get(existing.transferId);
    if (transfer) return { transfer, replayed: true };
    return { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Chưa truy xuất được giao dịch.' };
  }

  const source = getMockAccount(userId);
  if (!source || source.id !== body.fromAccountId) {
    return { status: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Không tìm thấy tài khoản nguồn.' };
  }

  const recipient = findMockAccountByNumber(body.toAccountNumber);
  if (!recipient) return { status: 404, code: 'RECIPIENT_NOT_FOUND', message: 'Không tìm thấy người nhận.' };
  if (source.id === recipient.id) {
    return { status: 400, code: 'SAME_ACCOUNT', message: 'Số tài khoản nhận phải khác tài khoản nguồn.' };
  }

  const createdAt = new Date().toISOString();
  const transfer: Transfer = {
    id: crypto.randomUUID(),
    requesterUserId: userId,
    fromAccountId: source.id,
    toAccountId: recipient.id,
    fromAccountNumber: source.accountNumber,
    toAccountNumber: recipient.accountNumber,
    amount: body.amount,
    currency: 'VND',
    description: body.description,
    status: 'PENDING',
    reasonCode: null,
    createdAt,
    updatedAt: createdAt,
    committedAt: null,
  };
  transfersById.set(transfer.id, transfer);
  intentsByKey.set(scopedKey, { bodyFingerprint, transferId: transfer.id });

  if (source.status !== 'ACTIVE' || recipient.status !== 'ACTIVE' || BigInt(source.balance) < BigInt(body.amount)) {
    settleMockTransfer(transfer);
    return { transfer: transfersById.get(transfer.id) ?? transfer, replayed: false };
  }

  saveMockTransferState();
  scheduleMockSettlement(transfer);
  return { transfer, replayed: false };
}
