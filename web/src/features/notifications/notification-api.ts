import { apiRequest, apiRequestEnvelope } from '../../shared/api/client';
import type { BankNotification, NotificationListQuery, NotificationListResponse } from '../../shared/api/contracts';

export function listNotifications(accessToken: string, query: NotificationListQuery = {}) {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  if (query.unreadOnly !== undefined) params.set('unreadOnly', String(query.unreadOnly));
  const search = params.size ? `?${params}` : '';

  return apiRequestEnvelope<NotificationListResponse>('GET', `/api/v1/notifications${search}`, { accessToken });
}

export function markNotificationRead(accessToken: string, notificationId: string) {
  return apiRequest<BankNotification>('PATCH', `/api/v1/notifications/${encodeURIComponent(notificationId)}/read`, {
    accessToken,
    body: {},
  });
}
