export type UserRole = 'CUSTOMER' | 'ADMIN';

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
}

export interface Account {
  id: string;
  userId: string;
  accountNumber: string;
  accountName: string;
  currency: 'VND';
  balance: string;
  status: 'ACTIVE' | 'FROZEN';
  createdAt: string;
  updatedAt: string;
}

export type RecipientLookup = Pick<Account, 'accountNumber' | 'accountName' | 'currency'>;

export interface TransferInput {
  fromAccountId: string;
  toAccountNumber: string;
  amount: string;
  description?: string;
}

export type TransferStatus = 'PENDING' | 'SUCCEEDED' | 'REJECTED';

export interface TransferListQuery {
  page?: number;
  pageSize?: number;
  fromDate?: string;
  toDate?: string;
  status?: TransferStatus;
  accountId?: string;
  direction?: 'INCOMING' | 'OUTGOING';
}

export interface Transfer {
  id: string;
  requesterUserId: string;
  fromAccountId: string;
  toAccountId: string;
  fromAccountNumber: string;
  toAccountNumber: string;
  amount: string;
  currency: 'VND';
  description: string;
  status: TransferStatus;
  reasonCode: string | null;
  createdAt: string;
  updatedAt: string;
  committedAt: string | null;
}

export interface ReportSummaryQuery {
  fromDate: string;
  toDate: string;
  scope?: 'ACCOUNT' | 'SYSTEM';
  accountId?: string;
}

interface ReportSummaryBase {
  fromDate: string;
  toDate: string;
  timeZone: 'Asia/Ho_Chi_Minh';
  currency: 'VND';
  transactionCount: number;
  generatedAt: string;
  consistency: 'EVENTUAL';
}

export type ReportSummary = ReportSummaryBase & (
  | {
    scope: 'ACCOUNT';
    accountId: string;
    incomingCount: number;
    outgoingCount: number;
    totalIncoming: string;
    totalOutgoing: string;
    transferVolume: null;
  }
  | {
    scope: 'SYSTEM';
    accountId: null;
    incomingCount: null;
    outgoingCount: null;
    totalIncoming: null;
    totalOutgoing: null;
    transferVolume: string;
  }
);

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterInput extends LoginInput {
  displayName: string;
}

export interface LoginData {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: User;
}

export interface ApiSuccess<T> {
  data: T;
  requestId: string;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface PaginatedResponse<T> extends ApiSuccess<{ items: T[] }> {
  meta: PaginationMeta;
}

export interface BankNotification {
  id: string;
  transferId: string;
  type: 'TRANSFER_SUCCEEDED';
  direction: 'OUTGOING' | 'INCOMING';
  amount: string;
  currency: 'VND';
  message: string;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationListQuery {
  page?: number;
  pageSize?: number;
  unreadOnly?: boolean;
}

export interface NotificationListResponse extends PaginatedResponse<BankNotification> {
  meta: PaginationMeta & { unreadCount: number };
}

export interface ApiErrorDetail {
  field: string;
  code: string;
  message: string;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details: ApiErrorDetail[];
  };
  requestId: string;
}

export interface ApiRequest {
  method: 'GET' | 'POST' | 'PATCH';
  path: `/api/v1/${string}`;
  headers: Headers;
  body?: unknown;
}
