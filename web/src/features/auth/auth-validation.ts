import type { LoginInput, RegisterInput } from '../../shared/api/contracts';
import { normalizeDisplayName, normalizeEmail } from '../../shared/api/user-validation';

export function normalizeLogin({ email, password }: LoginInput): LoginInput {
  return { email: normalizeEmail(email), password };
}

export function normalizeRegistration({ email, password, displayName, identityNumber, profileDetails }: RegisterInput): RegisterInput {
  return {
    ...normalizeLogin({ email, password }),
    displayName: normalizeDisplayName(displayName),
    identityNumber: identityNumber.trim(),
    profileDetails,
  };
}
