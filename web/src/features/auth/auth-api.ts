import { apiRequest } from '../../shared/api/client';
import type { AccountInformationUpdate, EditableProfileDetails, LoginData, LoginInput, ProfilePersonalization, RegisterInput, User } from '../../shared/api/contracts';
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

export function saveProfileDetails(accessToken: string, profileDetails: EditableProfileDetails) {
  return apiRequest<User>('PATCH', '/api/v1/users/me', { body: { profileDetails }, accessToken });
}

export function updateAccountInformation(accessToken: string, changes: AccountInformationUpdate) {
  return apiRequest<User>('PATCH', '/api/v1/users/me/account-information', { body: changes, accessToken });
}
