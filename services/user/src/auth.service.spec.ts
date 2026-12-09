import { AuthService } from './auth.service';
import type { AuthSessionService } from './auth-session.service';

const sessionService = {} as AuthSessionService;
import { createHmac } from 'node:crypto';
import * as argon2 from 'argon2';

const testKey = Buffer.alloc(32, 1);
const registration = {
  email: 'profile@example.test',
  password: 'DemoPassword2026!',
  displayName: 'Nguyễn Văn A',
  identityNumber: '000000000042',
  profileDetails: { phoneNumber: '091 234 5678' },
};

beforeEach(() => {
  jest.replaceProperty(process, 'env', { ...process.env, USER_IDENTITY_HMAC_KEY: testKey.toString('hex') });
});

afterEach(() => jest.restoreAllMocks());

describe('AuthService registration',()=>{
  it('normalizes identity, hashes the password, and never returns the hash',async()=>{
    const repo:any={create:jest.fn((x)=>x),save:jest.fn(async(x)=>({...x,id:'11111111-1111-4111-8111-111111111111',createdAt:new Date('2026-12-02T00:00:00Z')}))};
    const service=new AuthService(repo, sessionService);
    const result=await service.register({...registration,email:' A@Example.test ',displayName:'  Nguyen Van A  '});
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({email:'a@example.test',displayName:'Nguyen Van A',role:'CUSTOMER'}));
    expect(result).toMatchObject({email:'a@example.test',role:'CUSTOMER'});
    expect(JSON.stringify(result)).not.toContain('passwordHash');
  });
  it('rejects unassigned privileged fields',async()=>{
    const repo:any={create:jest.fn(),save:jest.fn()};const service=new AuthService(repo, sessionService);
    await expect(service.register({...registration,role:'ADMIN'})).rejects.toThrow(TypeError);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('normalizes and returns the profile fields submitted by registration', async () => {
    const repo: any = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ ...value, createdAt: new Date() })),
    };
    const service = new AuthService(repo, sessionService);
    const result = await service.register({
      ...registration,
      profileDetails: { ...registration.profileDetails, fullName: '  Nguyễn Văn A ', dateOfBirth: '1990-03-12' },
    });
    expect(result.profileDetails).toEqual({ fullName: 'Nguyễn Văn A', phoneNumber: '+84912345678', dateOfBirth: '1990-03-12', identityLastFour: '0042' });
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({
      profileDetails: result.profileDetails,
      identityFingerprint: createHmac('sha256', testKey).update(registration.identityNumber).digest('hex'),
    }));
    expect(JSON.stringify(repo.save.mock.calls)).not.toContain(registration.identityNumber);
    expect(result).not.toHaveProperty('identityFingerprint');
  });

  it('requires a phone and full CCCD and rejects invalid profile fields before saving', async () => {
    const repo: any = { create: jest.fn(), save: jest.fn() };
    const service = new AuthService(repo, sessionService);
    await expect(service.register({ ...registration, profileDetails: {} })).rejects.toThrow('phoneNumber');
    await expect(service.register({ ...registration, identityNumber: '0042' })).rejects.toThrow('identityNumber');
    await expect(service.register({
      ...registration, profileDetails: { ...registration.profileDetails, identityLastFour: '0042' },
    })).rejects.toThrow('identityLastFour');
    await expect(service.register({
      ...registration, profileDetails: { ...registration.profileDetails, dateOfBirth: '1990-02-31' },
    })).rejects.toThrow('dateOfBirth');
    expect(repo.save).not.toHaveBeenCalled();
  });

  it.each([
    ['users_email_normalized_key', 'EMAIL_ALREADY_EXISTS', 'email'],
    ['users_phone_number_uidx', 'PHONE_ALREADY_EXISTS', 'phoneNumber'],
    ['users_identity_fingerprint_uidx', 'IDENTITY_ALREADY_EXISTS', 'identityNumber'],
  ])('maps %s to a field-specific conflict', async (constraint, code, field) => {
    const repo: any = {
      create: jest.fn((value) => value),
      save: jest.fn().mockRejectedValue({ code: '23505', constraint }),
    };
    await expect(new AuthService(repo, sessionService).register(registration)).rejects.toMatchObject({
      status: 409,
      response: { code, details: [expect.objectContaining({ field })] },
    });
  });
});

describe('AuthService profile changes', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const baseUser = { id, email: 'profile@example.test', displayName: 'Nguyễn Văn A', role: 'CUSTOMER', createdAt: new Date() };

  it('verifies the password and updates the CCCD fingerprint and masked digits together', async () => {
    const currentPassword = 'DemoPassword2026!';
    const passwordHash = await argon2.hash(currentPassword, { type: argon2.argon2id });
    const credentials = { addSelect: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), getOne: jest.fn().mockResolvedValue({ passwordHash }) };
    const update = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const repo: any = {
      createQueryBuilder: jest.fn((alias) => alias ? credentials : update),
      findOneBy: jest.fn().mockResolvedValue({ ...baseUser, profileDetails: { phoneNumber: '+84912345678', identityLastFour: '0042' } }),
    };
    const service = new AuthService(repo, sessionService);
    const patch = { identityNumber: '123456780042' };
    await expect(service.updateAccountInformation(id, patch)).rejects.toThrow('currentPassword');
    await expect(service.updateAccountInformation(id, { ...patch, currentPassword: 'wrong' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INCORRECT_PASSWORD' }),
    });
    expect(update.execute).not.toHaveBeenCalled();

    const result = await service.updateAccountInformation(id, { ...patch, currentPassword });
    expect(update.where).toHaveBeenCalledWith({ id });
    expect(update.setParameter).toHaveBeenCalledWith('profileChanges', '{"identityLastFour":"0042"}');
    expect(update.set).toHaveBeenCalledWith(expect.objectContaining({
      identityFingerprint: createHmac('sha256', testKey).update(patch.identityNumber).digest('hex'),
    }));
    expect(result?.profileDetails).toEqual({ phoneNumber: '+84912345678', identityLastFour: '0042' });

    update.execute.mockRejectedValueOnce({ code: '23505', constraint: 'users_identity_fingerprint_uidx' });
    await expect(service.updateAccountInformation(id, { ...patch, currentPassword })).rejects.toMatchObject({
      status: 409,
      response: { code: 'IDENTITY_ALREADY_EXISTS', details: [expect.objectContaining({ field: 'identityNumber' })] },
    });
  });

  it('rejects an oversized avatar and clears optional personalization with empty values', async () => {
    const repo: any = { update: jest.fn(), findOneBy: jest.fn().mockResolvedValue(baseUser) };
    const service = new AuthService(repo, sessionService);
    const image = `data:image/png;base64,${Buffer.alloc(512 * 1024 + 1).toString('base64')}`;
    const keys = { displayName: 'Nguyễn Văn A', preferredName: '' };

    await expect(service.updatePersonalization(id, { ...keys, avatarDataUrl: image })).rejects.toThrow('avatarDataUrl');
    expect(repo.update).not.toHaveBeenCalled();
    await service.updatePersonalization(id, { ...keys, avatarDataUrl: null });
    expect(repo.update).toHaveBeenCalledWith({ id }, { ...keys, preferredName: null, avatarDataUrl: null });
  });
});
