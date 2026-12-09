import { apiRequest } from '../../shared/api/client';
import type { TransferPinStatus } from '../../shared/api/contracts';
import type { AccountInformationUpdate, LoginData, LoginInput, ProfilePersonalization, RegisterInput, User } from '../../shared/api/contracts';
import type {
  AdminLoginRecoveryRequest, AdminLoginRecoveryDetail, AdminLoginStatus, LoginRecoveryInput, LoginRecoveryStarted, LoginRecoveryState,
  RecoveryChannel, RecoveryDecision,
} from '../../shared/api/contracts';
import { normalizeDisplayName } from '../../shared/api/user-validation';
import { normalizeLogin, normalizeRegistration } from './auth-validation';

export function registerUser(input: RegisterInput) {
  return apiRequest<User>('POST', '/api/v1/auth/register', { body: normalizeRegistration(input) });
}

export function loginUser(input: LoginInput) {
  return apiRequest<LoginData>('POST', '/api/v1/auth/login', { body: normalizeLogin(input) });
}

export function getProfile(accessToken: string) {
  return apiRequest<User>('GET', '/api/v1/users/me', { accessToken });
}

export function changePassword(accessToken: string, currentPassword: string, newPassword: string) {
  return apiRequest<{ updated: boolean }>('PATCH', '/api/v1/users/me/password', {
    body: { currentPassword, newPassword }, accessToken,
  });
}

export function saveDisplayName(accessToken: string, displayName: string) {
  return apiRequest<User>('PATCH', '/api/v1/users/me', {
    body: { displayName: normalizeDisplayName(displayName) },
    accessToken,
  });
}

export function savePersonalization(accessToken: string, changes: ProfilePersonalization) {
  return apiRequest<User>('PATCH', '/api/v1/users/me/personalization', { body: changes, accessToken });
}

export function updateAccountInformation(accessToken: string, changes: AccountInformationUpdate) {
  return apiRequest<User>('PATCH', '/api/v1/users/me/account-information', { body: changes, accessToken });
}

const recoveryPath = '/api/v1/auth/recovery';
const pinPath = '/api/v1/users/me/transfer-pin';

export function getTransferPinStatus(accessToken: string) {
  return apiRequest<TransferPinStatus>('GET', pinPath, { accessToken });
}

export function setupTransferPin(accessToken: string, currentPassword: string, pin: string) {
  return apiRequest<{ updated: boolean }>('POST', `${pinPath}/setup`, { accessToken, body: { currentPassword, pin } });
}

export function changeTransferPin(accessToken: string, currentPassword: string, currentPin: string, newPin: string) {
  return apiRequest<{ updated: boolean }>('POST', `${pinPath}/change`, { accessToken, body: { currentPassword, currentPin, newPin } });
}

export function sendPinResetOtp(accessToken: string, currentPassword: string, channel: 'EMAIL' | 'SMS') {
  return apiRequest<{ id: string; requestToken: string; expiresAt: string }>('POST', `${pinPath}/reset/send-otp`, { accessToken, body: { currentPassword, channel } });
}

export function verifyPinResetOtp(accessToken: string, requestToken: string, otp: string) {
  return apiRequest<{ resetToken: string; expiresAt: string }>('POST', `${pinPath}/reset/verify-otp`, { accessToken, body: { requestToken, otp } });
}

export function resetTransferPin(accessToken: string, requestToken: string, resetToken: string, newPin: string) {
  return apiRequest<{ updated: boolean }>('POST', `${pinPath}/reset/complete`, { accessToken, body: { requestToken, resetToken, newPin } });
}
const adminRecoveryPath = '/api/v1/auth/admin/recovery-requests';

export function getAdminLoginStatuses(accessToken: string, userIds: string[]) {
  return apiRequest<AdminLoginStatus[]>('POST', '/api/v1/auth/admin/login-status', {
    accessToken, body: { userIds },
  });
}

export function getLoginRecoveryDetail(accessToken: string, id: string) {
  return apiRequest<AdminLoginRecoveryDetail>('GET', `${adminRecoveryPath}/${encodeURIComponent(id)}`, { accessToken });
}

export function lockLogin(accessToken: string) {
  return apiRequest<{ locked: boolean }>('POST', '/api/v1/users/me/login-lock', { accessToken });
}

export function startLoginRecovery(input: LoginRecoveryInput) {
  return apiRequest<LoginRecoveryStarted>('POST', `${recoveryPath}/requests`, { body: input });
}

export function getRecoveryStatus(requestToken: string) {
  return apiRequest<LoginRecoveryState>('POST', `${recoveryPath}/status`, { body: { requestToken } });
}

export function sendRecoveryOtp(requestToken: string, channel: RecoveryChannel) {
  return apiRequest<{ expiresAt: string }>('POST', `${recoveryPath}/send-otp`, { body: { requestToken, channel } });
}

export function verifyRecoveryOtp(requestToken: string, otp: string) {
  return apiRequest<{ resetToken: string; expiresAt: string }>('POST', `${recoveryPath}/verify-otp`, { body: { requestToken, otp } });
}

export function resetRecoveredPassword(requestToken: string, resetToken: string, newPassword: string) {
  return apiRequest<{ updated: boolean }>('POST', `${recoveryPath}/reset-password`, { body: { requestToken, resetToken, newPassword } });
}

export function listLoginRecoveryRequests(accessToken: string) {
  return apiRequest<AdminLoginRecoveryRequest[]>('GET', adminRecoveryPath, { accessToken });
}

export function reviewLoginRecoveryRequest(accessToken: string, id: string, decision: RecoveryDecision) {
  return apiRequest<{ status: RecoveryDecision }>('PATCH', `${adminRecoveryPath}/${encodeURIComponent(id)}`, { body: { decision }, accessToken });
}
