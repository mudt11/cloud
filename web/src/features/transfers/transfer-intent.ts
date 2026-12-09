import type { Account, RecipientLookup, Transfer, TransferInput } from '../../shared/api/contracts';
import { accountNumberPattern, normalizeTransferAmount, normalizeTransferDescription } from './transfer-validation';

export interface TransferReview {
  source: Account;
  recipient: RecipientLookup;
  body: Required<TransferInput>;
}

export interface TransferIntent extends TransferReview {
  key: string;
  receivedAt?: number;
  transfer?: Transfer;
}

const activeIntents = new Map<string, TransferIntent>();
const idempotencyKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function storageKey(userId: string) {
  return `minibank:transfer-intent:v1:${userId}`;
}

export function readTransferIntent(userId: string) {
  const current = activeIntents.get(userId);
  if (current) return current;

  try {
    const saved = globalThis.sessionStorage?.getItem(storageKey(userId));
    if (!saved) return undefined;
    const intent = JSON.parse(saved) as TransferIntent;
    const body = intent?.body;
    if (!body || typeof intent.key !== 'string' || !idempotencyKeyPattern.test(intent.key)
        || intent.source?.userId !== userId || intent.source.id !== body.fromAccountId
        || intent.recipient?.accountNumber !== body.toAccountNumber || !accountNumberPattern.test(body.toAccountNumber)
        || typeof body.amount !== 'string' || normalizeTransferAmount(body.amount) !== body.amount
        || typeof body.description !== 'string' || normalizeTransferDescription(body.description) !== body.description
        || Array.from(body.description).length > 140) return undefined;
    if (intent.transfer && (intent.transfer.requesterUserId !== userId || intent.transfer.fromAccountId !== body.fromAccountId
        || typeof intent.transfer.id !== 'string' || !Number.isFinite(intent.receivedAt))) return undefined;
    activeIntents.set(userId, intent);
    return intent;
  } catch {
    return undefined;
  }
}

function saveTransferIntent(userId: string, intent: TransferIntent) {
  activeIntents.set(userId, intent);
  try {
    globalThis.sessionStorage?.setItem(storageKey(userId), JSON.stringify(intent));
  } catch {
    // The active page can still retry when browser storage is unavailable.
  }
}

export function beginTransferIntent(userId: string, review: TransferReview) {
  const intent = { ...review, key: crypto.randomUUID() };
  saveTransferIntent(userId, intent);
  return intent;
}

export function recordTransferResponse(userId: string, key: string, transfer: Transfer) {
  const previous = readTransferIntent(userId);
  if (previous?.key !== key) return undefined;
  if (previous.transfer && previous.transfer.status !== 'PENDING') return previous;

  const intent = { ...previous, transfer, receivedAt: previous.receivedAt ?? Date.now() };
  saveTransferIntent(userId, intent);
  return intent;
}

export function clearTransferIntent(userId: string, key: string) {
  if (readTransferIntent(userId)?.key !== key) return;
  activeIntents.delete(userId);
  try {
    globalThis.sessionStorage?.removeItem(storageKey(userId));
  } catch {
    // Clearing the in-memory intent is enough when browser storage is unavailable.
  }
}
