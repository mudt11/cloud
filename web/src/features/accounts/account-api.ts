import { apiRequest, apiRequestEnvelope } from '../../shared/api/client';
import type { Account, AccountAuditEntry, AccountListQuery, AccountStatusChange, PaginatedResponse } from '../../shared/api/contracts';

export function getMyAccount(accessToken: string) {
  return apiRequest<Account>('GET', '/api/v1/accounts/me', { accessToken });
}

export function openMyAccount(accessToken: string) {
  return apiRequest<Account>('POST', '/api/v1/accounts', { accessToken, body: {} });
}

export function listAdminAccounts(accessToken: string, query: AccountListQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return apiRequestEnvelope<PaginatedResponse<Account>>('GET', `/api/v1/admin/accounts?${params}`, { accessToken });
}

export function getAdminAccount(accessToken: string, id: string) {
  return apiRequest<Account>('GET', `/api/v1/admin/accounts/${encodeURIComponent(id)}`, { accessToken });
}

export function listAdminAccountAudit(accessToken: string, id: string, page: number) {
  return apiRequestEnvelope<PaginatedResponse<AccountAuditEntry>>(
    'GET', `/api/v1/admin/accounts/${encodeURIComponent(id)}/audit?page=${page}`, { accessToken },
  );
}

export function changeAccountStatus(accessToken: string, id: string, change: AccountStatusChange) {
  return apiRequest<Account>('PATCH', `/api/v1/admin/accounts/${encodeURIComponent(id)}/status`, {
    accessToken, body: change,
  });
}
