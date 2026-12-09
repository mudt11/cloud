import { apiRequest, apiRequestEnvelope } from '../../shared/api/client';
import type {
  PaginatedResponse,
  RecipientLookup,
  Transfer,
  TransferInput,
  TransferListQuery,
} from '../../shared/api/contracts';

export function lookUpRecipient(accessToken: string, number: string) {
  const query = new URLSearchParams({ number });
  return apiRequest<RecipientLookup>('GET', `/api/v1/accounts/lookup?${query}`, { accessToken });
}

export function submitTransfer(accessToken: string, body: TransferInput, idempotencyKey: string, pin?: string) {
  return apiRequest<Transfer>('POST', '/api/v1/transfers', {
    accessToken, body: { ...body, ...(pin !== undefined && { pin }) }, idempotencyKey,
  });
}

export function listTransfers(accessToken: string, query: TransferListQuery = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const search = params.size ? `?${params}` : '';
  return apiRequestEnvelope<PaginatedResponse<Transfer>>('GET', `/api/v1/transfers${search}`, { accessToken });
}

export function getTransfer(accessToken: string, transferId: string) {
  return apiRequest<Transfer>('GET', `/api/v1/transfers/${encodeURIComponent(transferId)}`, { accessToken });
}
