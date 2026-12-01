import { uuidInputPattern } from '../api/contracts';
import type { Account, AccountStatusChange } from '../api/contracts';
import { mockTransferState, saveMockTransferState } from './mock-transfer-storage';
import { transferDemoUsers } from './mock-user';

const { accounts: accountsByUser, statusAudit } = mockTransferState;
let nextAccountNumber = 1_000_000_003;

for (const account of accountsByUser.values()) {
  nextAccountNumber = Math.max(nextAccountNumber, Number(account.accountNumber) + 1);
}

transferDemoUsers.forEach((user, index) => {
  if (accountsByUser.has(user.id)) return;
  accountsByUser.set(user.id, {
    id: crypto.randomUUID(),
    userId: user.id,
    accountNumber: String(1_000_000_001 + index),
    accountName: user.displayName,
    currency: 'VND',
    balance: index === 0 ? '1000000' : '200000',
    status: 'ACTIVE',
    createdAt: user.createdAt,
    updatedAt: user.createdAt,
  });
});

saveMockTransferState();

export function getMockAccount(userId: string) {
  return accountsByUser.get(userId);
}

export function findMockAccountByNumber(accountNumber: string) {
  return Array.from(accountsByUser.values()).find((account) => account.accountNumber === accountNumber);
}

export function findMockAccountById(id: string) {
  return Array.from(accountsByUser.values()).find((account) => account.id === id.toLowerCase());
}

const accountFilters = new Set(['accountNumber', 'userId', 'status', 'page', 'pageSize']);
const uuidPattern = new RegExp('^' + uuidInputPattern + '$');

export function listMockAccounts(params: URLSearchParams) {
  for (const key of params.keys()) {
    if (!accountFilters.has(key) || params.getAll(key).length !== 1) return { error: 'Bộ lọc không hợp lệ.' };
  }
  const accountNumber = params.get('accountNumber');
  const userId = params.get('userId')?.toLowerCase();
  const status = params.get('status');
  const page = Number(params.get('page') ?? 1);
  const pageSize = Number(params.get('pageSize') ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return { error: 'Tham số phân trang không hợp lệ.' };
  }
  if (accountNumber !== null && !/^\d{10}$/.test(accountNumber)) return { error: 'Số tài khoản phải có 10 chữ số.' };
  if (userId !== undefined && !uuidPattern.test(userId)) return { error: 'User ID phải là UUID.' };
  if (status !== null && status !== 'ACTIVE' && status !== 'FROZEN') return { error: 'Trạng thái không hợp lệ.' };
  const accounts = [...accountsByUser.values()].filter((account) =>
    (!accountNumber || account.accountNumber === accountNumber)
    && (!userId || account.userId === userId)
    && (!status || account.status === status));
  accounts.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return {
    data: { items: accounts.slice((page - 1) * pageSize, page * pageSize) },
    meta: { page, pageSize, totalItems: accounts.length, totalPages: Math.ceil(accounts.length / pageSize) },
  };
}

export function setMockAccountStatus(account: Account, change: AccountStatusChange, actorId: string, requestId: string) {
  if (account.status === change.status) return account;
  const timestamp = new Date().toISOString();
  const updated = { ...account, status: change.status, updatedAt: timestamp };
  accountsByUser.set(account.userId, updated);
  statusAudit.push({
    accountId: account.id, actorId, before: account.status, after: change.status,
    reason: change.reason, requestId, timestamp,
  });
  saveMockTransferState();
  return updated;
}

export function applyMockTransfer(fromUserId: string, toUserId: string, amount: string, committedAt: string) {
  const source = getMockAccount(fromUserId);
  const destination = getMockAccount(toUserId);
  if (!source || !destination) return 'ACCOUNT_NOT_FOUND';
  if (source.status !== 'ACTIVE' || destination.status !== 'ACTIVE') return 'ACCOUNT_FROZEN';

  const value = BigInt(amount);
  const sourceBalance = BigInt(source.balance);
  if (sourceBalance < value) return 'INSUFFICIENT_FUNDS';

  accountsByUser.set(fromUserId, { ...source, balance: String(sourceBalance - value), updatedAt: committedAt });
  accountsByUser.set(toUserId, {
    ...destination,
    balance: String(BigInt(destination.balance) + value),
    updatedAt: committedAt,
  });
  return null;
}

export function openMockAccount(userId: string, accountName: string): { account: Account; created: boolean } {
  const existing = getMockAccount(userId);
  if (existing) return { account: existing, created: false };

  const openedAt = new Date().toISOString();
  const account: Account = {
    id: crypto.randomUUID(),
    userId,
    accountNumber: String(nextAccountNumber++),
    accountName,
    currency: 'VND',
    balance: '0',
    status: 'ACTIVE',
    createdAt: openedAt,
    updatedAt: openedAt,
  };

  accountsByUser.set(userId, account);
  saveMockTransferState();
  return { account, created: true };
}
