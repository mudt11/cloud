import type { Account, Transfer } from '../api/contracts';

interface StoredIntent {
  bodyFingerprint: string;
  transferId: string;
}

interface StatusAuditEntry {
  accountId: string;
  actorId: string;
  before: Account['status'];
  after: Account['status'];
  reason: string;
  requestId: string;
  timestamp: string;
}

interface MockSnapshot {
  accounts: [string, Account][];
  transfers: [string, Transfer][];
  intents: [string, StoredIntent][];
  statusAudit: StatusAuditEntry[];
}

const storageKey = 'minibank:mock-transfer-state:v1';

function restoreMockTransferState() {
  try {
    const value = globalThis.sessionStorage?.getItem(storageKey);
    if (value) {
      const saved = JSON.parse(value) as MockSnapshot;
      return {
        accounts: new Map(saved.accounts),
        transfers: new Map(saved.transfers),
        intents: new Map(saved.intents),
        statusAudit: Array.isArray(saved.statusAudit) ? saved.statusAudit : [],
      };
    }
  } catch {
    // Start a fresh in-memory demo if the snapshot cannot be restored.
  }
  return {
    accounts: new Map<string, Account>(),
    transfers: new Map<string, Transfer>(),
    intents: new Map<string, StoredIntent>(),
    statusAudit: [] as StatusAuditEntry[],
  };
}

export const mockTransferState = restoreMockTransferState();

export function saveMockTransferState() {
  const { accounts, transfers, intents, statusAudit } = mockTransferState;
  try {
    // Keep balances, transfer results and the idempotency index in the same snapshot.
    globalThis.sessionStorage?.setItem(storageKey, JSON.stringify({
      accounts: [...accounts], transfers: [...transfers], intents: [...intents], statusAudit,
    } satisfies MockSnapshot));
  } catch {
    // The current demo can continue using its in-memory state.
  }
}
