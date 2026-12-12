import { Logger } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { LoginRecoveryService } from './login-recovery.service';
import { LoginRecoveryRequestEntity } from './login-recovery-request.entity';
import { UserEntity } from './user.entity';
import { fingerprintIdentity } from './identity-validation';

const input = { email: 'demo@example.test', phoneNumber: '0901234567', identityNumber: '012345678901' };
async function fixture(locked = false) {
  const user = { id: randomUUID(), email: input.email, role: 'CUSTOMER', sessionVersion: 0,
    displayName: 'Recovery Demo', preferredName: null, avatarDataUrl: null, createdAt: new Date(),
    loginLockedAt: locked ? new Date() : null, profileDetails: { phoneNumber: '+84901234567' },
    identityFingerprint: fingerprintIdentity(input.identityNumber),
    passwordHash: await argon2.hash('OriginalPassword123!') } as UserEntity;
  const rows = new Map<string, LoginRecoveryRequestEntity>();
  const requests = {
    countBy: async () => rows.size,
    create: (data: Partial<LoginRecoveryRequestEntity>) => ({ id: randomUUID(), otpSends: 0, otpAttempts: 0, ...data }),
    save: async (data: LoginRecoveryRequestEntity) => { rows.set(data.id, structuredClone(data)); return structuredClone(data); },
    findOne: async ({ where }: any) => structuredClone([...rows.values()].find(row =>
      where.id ? row.id === where.id : row.requestDigest === where.requestDigest) ?? null),
    update: async (id: string, changes: Partial<LoginRecoveryRequestEntity>) => Object.assign(rows.get(id)!, changes),
  };
  const users = {
    findOne: async () => structuredClone(user),
    update: async (_id: string, changes: Partial<UserEntity>) => Object.assign(user, changes),
    createQueryBuilder: () => {
      let email: string | undefined;
      const query: any = {
        select: () => query, addSelect: () => query, setLock: () => query,
        where: (where: { email?: string }) => { email = where.email; return query; },
        getOne: async () => email && email !== user.email ? null : structuredClone(user),
        getOneOrFail: async () => structuredClone(user),
      };
      return query;
    },
  };
  const manager = { getRepository: (entity: unknown) => entity === UserEntity ? users : requests };
  // Failed OTP returns null inside the transaction, so its attempt counter is committed.
  const db = { transaction: async (run: any) => {
    const before = structuredClone([...rows]); const beforeUser = structuredClone(user);
    try { return await run(manager); }
    catch (error) { rows.clear(); for (const [id,row] of before) rows.set(id,row); Object.assign(user,beforeUser); throw error; }
  } } as any;
  const logs = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  const otp = () => String(logs.mock.calls.at(-1)?.[0]).match(/mã (\d{6})$/)![1];
  return { service: new LoginRecoveryService(db), user, rows, otp };
}

beforeEach(() => { jest.replaceProperty(process, 'env', { ...process.env,
  NODE_ENV: 'development', USER_RECOVERY_DEMO_OTP: 'true', USER_IDENTITY_HMAC_KEY: randomBytes(32).toString('hex') }); });
afterEach(() => jest.restoreAllMocks());

it.each(['EMAIL', 'SMS'] as const)('resets an unlocked customer through %s without ADMIN and consumes the reset token', async channel => {
  const f = await fixture();
  const request = await f.service.start(input, 'password');
  expect(request.status).toBe('APPROVED');
  expect(f.rows.get(request.id)!.requestDigest).not.toBe(request.requestToken);
  expect((await f.service.status(request.requestToken, 'password')).status).toBe('APPROVED');
  await f.service.sendOtp(request.requestToken, channel, 'password');
  const reset = await f.service.verifyOtp(request.requestToken, f.otp(), 'password');
  await f.service.resetPassword(request.requestToken, reset.resetToken, 'ReplacementPassword123!', 'password');
  expect(await argon2.verify(f.user.passwordHash, 'ReplacementPassword123!')).toBe(true);
  expect(f.user.sessionVersion).toBe(1);
  expect(f.user.loginLockedAt).toBeNull();
  expect(f.rows.get(request.id)!.status).toBe('COMPLETED');
  await expect(f.service.resetPassword(request.requestToken, reset.resetToken, 'ThirdPassword123!', 'password')).rejects.toThrow();
});

it('rejects wrong identity details, unknown email, locked customers and ADMIN without creating requests', async () => {
  const f = await fixture();
  for (const data of [{ ...input, email: 'unknown@example.test' }, { ...input, phoneNumber: '0901234568' },
    { ...input, identityNumber: '012345678902' }]) {
    await expect(f.service.start(data, 'password')).rejects.toMatchObject({ status: 400 });
  }
  f.user.loginLockedAt = new Date();
  await expect(f.service.start(input, 'password')).rejects.toMatchObject({ status: 400 });
  f.user.loginLockedAt = null; f.user.role = 'ADMIN';
  await expect(f.service.start(input, 'password')).rejects.toMatchObject({ status: 400 });
  expect(f.rows.size).toBe(0);
});

it('keeps unlock recovery behind ADMIN and prevents swapping tokens between endpoint families', async () => {
  const f = await fixture(true);
  const unlock = await f.service.start(input);
  expect(unlock.status).toBe('PENDING');
  await expect(f.service.sendOtp(unlock.requestToken, 'EMAIL')).rejects.toMatchObject({ status: 409 });
  await expect(f.service.sendOtp(unlock.requestToken, 'EMAIL', 'password')).rejects.toMatchObject({ status: 404 });
  await f.service.review(unlock.id, randomUUID(), 'APPROVED');
  await f.service.sendOtp(unlock.requestToken, 'EMAIL');
  const reset = await f.service.verifyOtp(unlock.requestToken, f.otp());
  await f.service.resetPassword(unlock.requestToken, reset.resetToken, 'ReplacementPassword123!');
  expect(f.user.loginLockedAt).toBeNull();
  const password = await f.service.start(input, 'password');
  await expect(f.service.status(password.requestToken)).rejects.toMatchObject({ status: 404 });
});

it('enforces expiry, resend delay, OTP attempts, reset proof and session-version invalidation', async () => {
  const f = await fixture();
  const request = await f.service.start(input, 'password');
  const row = f.rows.get(request.id)!;
  await f.service.sendOtp(request.requestToken, 'EMAIL', 'password');
  const correctOtp = f.otp();
  await expect(f.service.sendOtp(request.requestToken, 'SMS', 'password')).rejects.toMatchObject({ status: 429 });
  const wrongOtp = correctOtp === '000000' ? '111111' : '000000';
  for (let i=0;i<5;i++) await expect(f.service.verifyOtp(request.requestToken, wrongOtp, 'password')).rejects.toMatchObject({ status: 400 });
  expect(f.rows.get(request.id)!.otpAttempts).toBe(5);
  await expect(f.service.verifyOtp(request.requestToken, correctOtp, 'password')).rejects.toMatchObject({ status: 409 });
  const current = f.rows.get(request.id)!;
  current.otpAttempts = 0; current.otpExpiresAt = new Date(0);
  await expect(f.service.verifyOtp(request.requestToken, correctOtp, 'password')).rejects.toMatchObject({ status: 409 });
  f.rows.get(request.id)!.otpExpiresAt = new Date(Date.now() + 60_000);
  const reset = await f.service.verifyOtp(request.requestToken, correctOtp, 'password');
  await expect(f.service.resetPassword(request.requestToken, randomBytes(32).toString('base64url'), 'ReplacementPassword123!', 'password')).rejects.toMatchObject({ status: 404 });
  await expect(f.service.resetPassword(request.requestToken, reset.resetToken, 'OriginalPassword123!', 'password')).rejects.toMatchObject({ status: 400 });
  f.rows.get(request.id)!.resetExpiresAt = new Date(0);
  await expect(f.service.resetPassword(request.requestToken, reset.resetToken, 'ReplacementPassword123!', 'password')).rejects.toMatchObject({ status: 404 });
  f.user.sessionVersion++;
  await expect(f.service.status(request.requestToken, 'password')).rejects.toMatchObject({ status: 404 });
  expect(row.id).toBe(request.id);
});

it('limits request creation and blocks log OTP when demo delivery is disabled', async () => {
  const f = await fixture();
  const request = await f.service.start(input, 'password');
  for (let i=1;i<5;i++) await f.service.start(input, 'password');
  await expect(f.service.start(input, 'password')).rejects.toMatchObject({ status: 429 });
  process.env.USER_RECOVERY_DEMO_OTP = 'false';
  await expect(f.service.sendOtp(request.requestToken, 'EMAIL', 'password')).rejects.toMatchObject({ status: 503 });
  f.rows.get(request.id)!.expiresAt = new Date(0);
  await expect(f.service.status(request.requestToken, 'password')).rejects.toMatchObject({ status: 404 });
});
