import type { RecipientLookup } from '../../shared/api/contracts';
import { accountNumberPattern } from './transfer-validation';

export type SavedRecipient = Pick<RecipientLookup, 'accountNumber' | 'accountName'>;

function recipientKeyPrefix(userId: string) {
  return `minibank:saved-recipient:${encodeURIComponent(userId)}:`;
}

export function readSavedRecipients(userId: string): SavedRecipient[] {
  const prefix = recipientKeyPrefix(userId);
  const recipients: SavedRecipient[] = [];

  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;

      const accountNumber = key.slice(prefix.length);
      const accountName = localStorage.getItem(key)?.trim();
      if (accountNumberPattern.test(accountNumber) && accountName) recipients.push({ accountNumber, accountName });
    }
  } catch {
    return [];
  }

  return recipients.sort((a, b) => a.accountName.localeCompare(b.accountName, 'vi') || a.accountNumber.localeCompare(b.accountNumber));
}

export function saveRecipient(userId: string, recipient: SavedRecipient) {
  const accountName = recipient.accountName.trim();
  if (!accountName || !accountNumberPattern.test(recipient.accountNumber)) return false;

  try {
    localStorage.setItem(recipientKeyPrefix(userId) + recipient.accountNumber, accountName);
    return true;
  } catch {
    return false;
  }
}
