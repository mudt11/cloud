export interface AccountStatusChangedEvent {
  eventId: string;
  eventType: 'AccountStatusChanged';
  schemaVersion: 1;
  occurredAt: string;
  producer: 'account';
  correlationId: string;
  payload: {
    accountId: string;
    recipientUserId: string;
    accountNumberLastFour: string;
    oldStatus: 'ACTIVE' | 'FROZEN';
    newStatus: 'ACTIVE' | 'FROZEN';
    reason: string;
  };
}
