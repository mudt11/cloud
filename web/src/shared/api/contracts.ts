export type UserRole = 'CUSTOMER' | 'ADMIN';

export const avatarFileTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const avatarMaxBytes = 512 * 1024;
export const preferredNameMaxLength = 60;

export interface ProfilePersonalization {
  displayName: string;
  preferredName: string;
  avatarDataUrl: string | null;
}

export const editableProfileLimits = {
  contactAddress: 240,
  occupation: 100,
  jobTitle: 100,
  province: 100,
  ward: 100,
  address: 240,
  residencyStatus: 24,
  currentProvince: 100,
  currentWard: 100,
  currentAddress: 240,
  taxCode: 32,
} as const;

export const verifiedProfileLimits = {
  fullName: 100,
  phoneNumber: 12,
  dateOfBirth: 10,
  gender: 24,
  nationality: 100,
} as const;

export const profileUpdateLimits = { ...editableProfileLimits, ...verifiedProfileLimits } as const;

export const profileDetailLimits = {
  ...profileUpdateLimits,
  identityLastFour: 4,
  referralCode: 100,
} as const;

export type EditableProfileDetails = Partial<Record<keyof typeof editableProfileLimits, string>>;
export type UserProfileDetails = Partial<Record<keyof typeof profileDetailLimits, string>>;

export interface AccountInformationUpdate {
  email?: string;
  identityNumber?: string;
  currentPassword?: string;
  profileDetails?: Partial<Record<keyof typeof profileUpdateLimits, string>>;
}

export function requiresProfileVerification({ email, identityNumber, profileDetails }: AccountInformationUpdate) {
  return email !== undefined || identityNumber !== undefined
    || Object.keys(profileDetails ?? {}).some((field) => Object.hasOwn(verifiedProfileLimits, field));
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  preferredName?: string;
  avatarDataUrl?: string;
  profileDetails?: UserProfileDetails;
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

export interface AccountListQuery {
  accountNumber?: string;
  userId?: string;
  status?: Account['status'];
  page?: number;
  pageSize?: number;
}

export interface AccountStatusChange {
  status: Account['status'];
  reason: string;
}

export const uuidInputPattern = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';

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
  profileDetails?: UserProfileDetails;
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
