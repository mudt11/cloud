import { ServiceUnavailableException } from '@nestjs/common';
import { createHmac } from 'node:crypto';

const emailPattern = /^(?!\.)(?!.*\.\.)([a-z0-9._%+-]{1,64})(?<!\.)@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizedEmail(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('email');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[\x00-\x7f]+$/.test(email) || !emailPattern.test(email)) throw new TypeError('email');
  return email;
}

export function normalizedPhone(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('phoneNumber');
  const local = value.normalize('NFC').trim().replace(/[ .-]/g, '').replace(/^(?:\+84|0)/, '');
  if (!/^[1-9][0-9]{8}$/.test(local)) throw new TypeError('phoneNumber');
  return `+84${local}`;
}

export function storedPhone(value: unknown): string | undefined {
  try {
    return normalizedPhone(value);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return undefined;
  }
}

export function readIdentityNumber(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9]{12}$/.test(value.trim())) throw new TypeError('identityNumber');
  return value.trim();
}

export function fingerprintIdentity(identityNumber: string): string {
  return createHmac('sha256', identityKey()).update(identityNumber).digest('hex');
}

export function identityKey(): Buffer {
  const key = process.env.USER_IDENTITY_HMAC_KEY;
  if (!key || !/^[0-9a-f]{64}$/i.test(key)) {
    throw new ServiceUnavailableException({ code: 'SERVICE_UNAVAILABLE', message: 'Tính năng đối chiếu CCCD chưa sẵn sàng' });
  }
  return Buffer.from(key, 'hex');
}

export function readNewPassword(value: unknown, field = 'newPassword'): string {
  if (typeof value !== 'string' || [...value].length < 12 || [...value].length > 128) throw new TypeError(field);
  return value;
}

export function demoRecoveryEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.USER_RECOVERY_DEMO_OTP === 'true';
}
