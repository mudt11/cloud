import { BadRequestException, ConflictException, Injectable, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID, createPrivateKey, createPublicKey } from 'node:crypto';
import { In, IsNull, Repository } from 'typeorm';
import * as argon2 from 'argon2';
import { SignJWT, exportJWK, type JWK } from 'jose';
import { UserEntity } from './user.entity';
import { AuthSessionService, type SessionCredentials } from './auth-session.service';
import { demoRecoveryEnabled, fingerprintIdentity, identityKey, normalizedEmail, normalizedPhone, readIdentityNumber, storedPhone } from './identity-validation';

const verifiedProfileFields = {
  fullName: 100,
  phoneNumber: 12,
  dateOfBirth: 10,
  gender: 24,
  nationality: 100,
} as const;

const profileFields = {
  ...verifiedProfileFields,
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

const registrationProfileFields = { ...profileFields, referralCode: 100 } as const;
const vietnamDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });
const avatarMaxBytes = 512 * 1024;

const safeUser = (u: UserEntity) => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  role: u.role,
  createdAt: u.createdAt.toISOString(),
  ...(u.preferredName && { preferredName: u.preferredName }),
  ...(u.avatarDataUrl && { avatarDataUrl: u.avatarDataUrl }),
  ...(u.profileDetails && { profileDetails: u.profileDetails }),
});

function readBody(input: unknown, required: readonly string[], optional: readonly string[] = []) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('body');
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some((key) => !required.includes(key) && !optional.includes(key))
      || required.some((key) => !Object.hasOwn(body, key))) throw new TypeError('body');
  return body;
}

function validBirthDate(value: string) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime())
      || parsed.toISOString().slice(0, 10) !== value) return false;

  const today = vietnamDate.format(new Date());
  const age = Number(today.slice(0, 4)) - Number(value.slice(0, 4));
  return age > 18 || (age === 18 && today.slice(5) >= value.slice(5));
}

function readProfileDetails(input: unknown, limits: Readonly<Record<string, number>>) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('profileDetails');
  const details: Record<string, string> = {};
  for (const [field, raw] of Object.entries(input)) {
    if (!Object.hasOwn(limits, field) || typeof raw !== 'string') throw new TypeError(field);
    const value = field === 'phoneNumber' ? normalizedPhone(raw) : raw.normalize('NFC').trim();
    const length = [...value].length;
    if (length > limits[field] || value.includes('\0')
        || (field === 'fullName' && length < 2)
        || (field === 'dateOfBirth' && !validBirthDate(value))
        || (field === 'gender' && !['Nam', 'Nữ', 'Khác'].includes(value))
        || (field === 'nationality' && !value)
        || (field === 'residencyStatus' && !['', 'Cư trú', 'Không cư trú'].includes(value))) throw new TypeError(field);
    details[field] = value;
  }
  return details;
}

const userConflicts = {
  users_email_normalized_key: { field: 'email', code: 'EMAIL_ALREADY_EXISTS', message: 'Email đã được đăng ký' },
  users_phone_number_uidx: { field: 'phoneNumber', code: 'PHONE_ALREADY_EXISTS', message: 'Số điện thoại đã được đăng ký' },
  users_identity_fingerprint_uidx: { field: 'identityNumber', code: 'IDENTITY_ALREADY_EXISTS', message: 'CCCD đã được đăng ký' },
} as const;

function throwUserWriteError(error: unknown): never {
  const pgError = error as { code?: string; constraint?: string } | null;
  const constraint = pgError?.constraint;
  if (pgError?.code === '23505' && constraint && Object.hasOwn(userConflicts, constraint)) {
    const conflict = userConflicts[constraint as keyof typeof userConflicts];
    throw new ConflictException({ code: conflict.code, message: conflict.message, details: [conflict] });
  }
  throw error;
}

function readAvatar(value: unknown) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > Math.ceil(avatarMaxBytes / 3) * 4 + 32) {
    throw new TypeError('avatarDataUrl');
  }
  const data = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)?.[1];
  if (!data) throw new TypeError('avatarDataUrl');
  const decoded = Buffer.from(data, 'base64');
  if (decoded.length > avatarMaxBytes || decoded.toString('base64') !== data) throw new TypeError('avatarDataUrl');
  return value;
}

@Injectable()
export class AuthService {
  private privateKey = process.env.JWT_PRIVATE_KEY ? createPrivateKey(process.env.JWT_PRIVATE_KEY.replace(/\\n/g, '\n')) : null;
  private publicJwk: JWK | null = null;
  private previousJwks: JWK[] = [];
  private readonly keyId = process.env.JWT_KEY_ID || 'local-demo-key';
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly sessions: AuthSessionService,
  ) {}

  async onModuleInit() {
    if (!this.privateKey || this.privateKey.asymmetricKeyType !== 'rsa' || (this.privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return;
    if(!/^[\x21-\x7e]{1,100}$/.test(this.keyId))throw new Error('JWT_KEY_ID must be 1..100 printable ASCII characters');
    const jwk = await exportJWK(createPublicKey(this.privateKey));
    this.publicJwk = { kty: 'RSA', use: 'sig', alg: 'RS256', kid: this.keyId, n: jwk.n, e: jwk.e };
    const previous=process.env.JWT_PREVIOUS_PUBLIC_KEYS;
    if(previous){const parsed=JSON.parse(previous);if(!Array.isArray(parsed))throw new Error('JWT_PREVIOUS_PUBLIC_KEYS must be a JSON array');this.previousJwks=parsed.map((key:any)=>{if(key?.kty!=='RSA'||key?.alg!=='RS256'||key?.use!=='sig'||typeof key?.kid!=='string'||!/^[\x21-\x7e]{1,100}$/.test(key.kid)||typeof key?.n!=='string'||Buffer.from(key.n,'base64url').length<256||typeof key?.e!=='string'||Object.keys(key).some(k=>['d','p','q','dp','dq','qi','oth'].includes(k)))throw new Error('Invalid public-only previous JWT key');return {kty:'RSA',use:'sig',alg:'RS256',kid:key.kid,n:key.n,e:key.e}})}
  }
  private cleanName(value: unknown): string {
    if (typeof value !== 'string') throw new TypeError('displayName');
    const name = value.normalize('NFC').trim();
    const count = [...name].length;
    if (count < 2 || count > 100 || name.includes('\0')) throw new TypeError('displayName');
    return name;
  }
  async register(input: unknown) {
    const body = readBody(input, ['email', 'password', 'displayName'], ['profileDetails', 'identityNumber']);
    const email = normalizedEmail(body.email);
    if (typeof body.password !== 'string' || [...body.password].length < 12 || [...body.password].length > 128) throw new TypeError('password');
    const displayName = this.cleanName(body.displayName);
    const profileDetails = readProfileDetails(body.profileDetails === undefined ? {} : body.profileDetails, registrationProfileFields);
    if (!profileDetails.phoneNumber) throw new TypeError('phoneNumber');
    const identityNumber = readIdentityNumber(body.identityNumber);
    profileDetails.identityLastFour = identityNumber.slice(-4);
    const identityFingerprint = fingerprintIdentity(identityNumber);
    const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id });
    const user = this.users.create({ email, displayName, profileDetails, identityFingerprint, role: 'CUSTOMER', passwordHash });
    try { return safeUser(await this.users.save(user)); }
    catch (error) { throwUserWriteError(error); }
  }
  async login(input: unknown) {
    const body = readBody(input, ['email', 'password']);
    const email = normalizedEmail(body.email);
    if (typeof body.password !== 'string' || [...body.password].length < 1 || [...body.password].length > 128) throw new TypeError('password');
    const user = await this.users.createQueryBuilder('u').addSelect('u.passwordHash').where('u.email_normalized = :email', { email }).getOne();
    if (!user || !(await argon2.verify(user.passwordHash, body.password))) throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email hoặc mật khẩu không đúng' });
    if (user.loginLockedAt) {
      throw new ForbiddenException({ code: 'LOGIN_LOCKED', message: 'Đăng nhập đã bị khóa. Hãy chọn Yêu cầu mở khóa để khôi phục tài khoản.' });
    }
    if (!this.privateKey) throw new Error('JWT signing key is unavailable');
    const started = await this.sessions.start(user);
    return this.issueLogin(started.user, started.credentials);
  }

  async refreshLogin(input: unknown) {
    const { refreshToken, activityAgeMs } = readBody(input, ['refreshToken', 'activityAgeMs']);
    const refreshed = await this.sessions.refresh(refreshToken, activityAgeMs);
    return this.issueLogin(refreshed.user, refreshed.credentials);
  }

  async restoreLogin(refreshToken: string) {
    const restored = await this.sessions.refresh(refreshToken, 0, true);
    return this.issueLogin(restored.user, restored.credentials);
  }

  logout(input: unknown) {
    const { refreshToken } = readBody(input, ['refreshToken']);
    return this.sessions.revoke(refreshToken);
  }

  private async issueLogin(user: UserEntity, credentials: SessionCredentials) {
    if (!this.privateKey) throw new Error('JWT signing key is unavailable');
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(now + this.sessions.accessTokenSeconds, Math.floor(credentials.absoluteExpiresAt.getTime() / 1000));
    if (expiresAt <= now) {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Phiên đã hết thời gian tối đa. Vui lòng đăng nhập lại.' });
    }
    const accessToken = await new SignJWT({ name: user.displayName, role: user.role, sv: user.sessionVersion, sid: credentials.sessionId })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: this.keyId }).setSubject(user.id)
      .setIssuer('mini-bank-user').setAudience('mini-bank-api').setIssuedAt(now).setExpirationTime(expiresAt).setJti(randomUUID())
      .sign(this.privateKey);
    return { accessToken, tokenType: 'Bearer', expiresIn: expiresAt - now, user: safeUser(user), ...credentials };
  }
  async sessionIsActive(id: string, role: UserEntity['role'], version: number, sessionId: string) {
    return await this.users.existsBy({ id, role, sessionVersion: version, loginLockedAt: IsNull() })
      && await this.sessions.isActive(sessionId, id, version);
  }

  async adminLoginStatuses(input: unknown) {
    const { userIds } = readBody(input, ['userIds']);
    if (!Array.isArray(userIds) || userIds.length > 100 || userIds.some((id) =>
      typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))) {
      throw new TypeError('userIds');
    }
    if (!userIds.length) return [];
    const users = await this.users.find({
      select: { id: true, loginLockedAt: true },
      where: { id: In([...new Set(userIds)]) },
    });
    return users.map((user) => ({ userId: user.id, loginLockedAt: user.loginLockedAt }));
  }

  async lockLogin(id: string, version: number) {
    if (!demoRecoveryEnabled()) {
      throw new ServiceUnavailableException({ code: 'RECOVERY_UNAVAILABLE', message: 'Khôi phục đăng nhập demo chưa được bật' });
    }
    identityKey();
    const activeCustomer = { id, role: 'CUSTOMER' as const, sessionVersion: version, loginLockedAt: IsNull() };
    const user = await this.users.createQueryBuilder('user')
      .select(['user.id', 'user.profileDetails'])
      .addSelect('user.identityFingerprint')
      .where(activeCustomer)
      .getOne();
    if (!user) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Phiên đăng nhập đã hết hiệu lực' });
    if (!user.identityFingerprint || !storedPhone(user.profileDetails?.phoneNumber)) {
      throw new ConflictException({ code: 'RECOVERY_DETAILS_REQUIRED', message: 'Hãy cập nhật số điện thoại và nhập đủ 12 số CCCD trong mục Thông tin trước khi khóa đăng nhập.' });
    }
    const result = await this.users.createQueryBuilder().update(UserEntity)
      .set({ loginLockedAt: () => 'CURRENT_TIMESTAMP', sessionVersion: () => 'session_version + 1' })
      .where(activeCustomer).execute();
    if (result.affected !== 1) {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Phiên đăng nhập đã hết hiệu lực' });
    }
    return { locked: true };
  }

  jwks() { if (!this.publicJwk) throw new ServiceUnavailableException({code:'SERVICE_UNAVAILABLE',message:'Khóa công khai JWT chưa sẵn sàng'}); return { keys: [this.publicJwk,...this.previousJwks] }; }
  isSigningKeyReady(){return this.publicJwk!==null}
  async profile(id: string) { const user = await this.users.findOneBy({ id }); if (!user) return null; return safeUser(user); }
  async rename(id: string, input: unknown) {
    const body = readBody(input, ['displayName']);
    const displayName = this.cleanName(body.displayName);
    await this.users.update({ id }, { displayName });
    return this.profile(id);
  }

  private async verifyCurrentPassword(id: string, password: unknown) {
    if (typeof password !== 'string' || !password.length || [...password].length > 128) throw new TypeError('currentPassword');
    const user = await this.users.createQueryBuilder('user')
      .addSelect('user.passwordHash').where({ id }).getOne();
    if (!user) return null;
    if (!(await argon2.verify(user.passwordHash, password))) {
      const message = 'Mật khẩu hiện tại không đúng';
      throw new BadRequestException({ code: 'INCORRECT_PASSWORD', message, details: [{ field: 'currentPassword', code: 'INCORRECT_PASSWORD', message }] });
    }
    return user;
  }

  async changePassword(id: string, input: unknown) {
    const { currentPassword, newPassword } = readBody(input, ['currentPassword', 'newPassword']);
    if (typeof newPassword !== 'string' || [...newPassword].length < 12
        || [...newPassword].length > 128 || newPassword === currentPassword) throw new TypeError('newPassword');

    const user = await this.verifyCurrentPassword(id, currentPassword);
    if (!user) return false;

    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    // Match the verified hash so concurrent requests cannot overwrite a newer password.
    const result = await this.users.update({ id, passwordHash: user.passwordHash }, {
      passwordHash, sessionVersion: () => 'session_version + 1',
    });
    if (result.affected !== 1) {
      const message = 'Mật khẩu vừa được thay đổi. Vui lòng nhập lại mật khẩu hiện tại.';
      throw new ConflictException({ code: 'PASSWORD_CHANGED', message, details: [{ field: 'currentPassword', code: 'PASSWORD_CHANGED', message }] });
    }
    return true;
  }

  async updateAccountInformation(id: string, input: unknown) {
    const body = readBody(input, [], ['email', 'identityNumber', 'currentPassword', 'profileDetails']);
    const email = body.email === undefined ? undefined : normalizedEmail(body.email);
    const details = body.profileDetails === undefined ? {} : readProfileDetails(body.profileDetails, profileFields);
    const identityNumber = body.identityNumber === undefined ? undefined : readIdentityNumber(body.identityNumber);
    if (identityNumber !== undefined) details.identityLastFour = identityNumber.slice(-4);
    const fields = Object.keys(details);
    if (email === undefined && !fields.length) throw new TypeError('body');

    if (email !== undefined || identityNumber !== undefined || fields.some((key) => Object.hasOwn(verifiedProfileFields, key))) {
      if (!(await this.verifyCurrentPassword(id, body.currentPassword))) return null;
    }

    // Merging in PostgreSQL preserves unrelated fields when separate forms save concurrently.
    const update = this.users.createQueryBuilder().update(UserEntity).set({
      ...(email !== undefined && { email }),
      ...(identityNumber !== undefined && { identityFingerprint: fingerprintIdentity(identityNumber) }),
      ...(fields.length > 0 && { profileDetails: () => `COALESCE(profile_details, '{}'::jsonb) || CAST(:profileChanges AS jsonb)` }),
    }).where({ id });
    if (fields.length) update.setParameter('profileChanges', JSON.stringify(details));

    try {
      const result = await update.execute();
      if (result.affected === 0) return null;
    } catch (error) { throwUserWriteError(error); }
    return this.profile(id);
  }

  async updatePersonalization(id: string, input: unknown) {
    const body = readBody(input, ['displayName', 'preferredName', 'avatarDataUrl']);
    const displayName = this.cleanName(body.displayName);
    if (typeof body.preferredName !== 'string') throw new TypeError('preferredName');
    const preferredName = body.preferredName.normalize('NFC').trim();
    if ([...preferredName].length > 60 || preferredName.includes('\0')) throw new TypeError('preferredName');

    const avatarDataUrl = readAvatar(body.avatarDataUrl);
    await this.users.update({ id }, { displayName, preferredName: preferredName || null, avatarDataUrl });
    return this.profile(id);
  }
}
