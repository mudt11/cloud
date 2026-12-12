import {
  BadRequestException, ConflictException, HttpException, Injectable, Logger,
  NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import * as argon2 from 'argon2';
import { DataSource, EntityManager, MoreThan } from 'typeorm';
import {
  demoRecoveryEnabled, fingerprintIdentity, normalizedEmail, normalizedPhone, readIdentityNumber, readNewPassword, storedPhone,
} from './identity-validation';
import { LoginRecoveryRequestEntity } from './login-recovery-request.entity';
import { UserEntity } from './user.entity';

const requestDuration = 24 * 60 * 60_000;
const otpDuration = 5 * 60_000;
const resetDuration = 10 * 60_000;
const resendDelay = 30_000;
const maxAttempts = 5;
const maxSends = 3;

export type RecoveryChannel = 'EMAIL' | 'SMS';
export type RecoveryDecision = 'APPROVED' | 'REJECTED';
export type RecoveryPurpose = 'unlock' | 'password';

const newSecret = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
// Bind opaque tokens to their endpoint family without adding a schema column.
const requestDigest = (value: string, purpose: RecoveryPurpose) =>
  digest(purpose === 'password' ? 'password-recovery\0' + value : value);
const otpDigest = (requestToken: string, otp: string) => createHmac('sha256', requestToken).update(otp).digest('hex');

function token(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new TypeError(field);
  return value;
}

function sameDigest(left: string | null, right: string): boolean {
  if (!left || left.length !== right.length) return false;
  return timingSafeEqual(Buffer.from(left, 'ascii'), Buffer.from(right, 'ascii'));
}

function invalidRequest() {
  return new NotFoundException({ code: 'RECOVERY_REQUEST_INVALID', message: 'Yêu cầu khôi phục không còn hiệu lực. Vui lòng tạo yêu cầu mới.' });
}

function invalidState(message: string) {
  return new ConflictException({ code: 'RECOVERY_STATE_INVALID', message });
}

@Injectable()
export class LoginRecoveryService {
  private readonly logger = new Logger(LoginRecoveryService.name);

  constructor(private readonly db: DataSource) {}

  async start(input: { email: unknown; phoneNumber: unknown; identityNumber: unknown }, purpose: RecoveryPurpose = 'unlock') {
    const email = normalizedEmail(input.email);
    const phone = normalizedPhone(input.phoneNumber);
    const identity = fingerprintIdentity(readIdentityNumber(input.identityNumber));
    const requestToken = newSecret();

    return this.db.transaction(async (manager) => {
      const user = await manager.getRepository(UserEntity).createQueryBuilder('user')
        .select(['user.id', 'user.role', 'user.profileDetails', 'user.loginLockedAt', 'user.sessionVersion'])
        .addSelect('user.identityFingerprint')
        .where({ email }).setLock('pessimistic_write').getOne();

      if (!user || (purpose === 'unlock' ? !user.loginLockedAt : !!user.loginLockedAt)
          || user.role !== 'CUSTOMER' || storedPhone(user.profileDetails?.phoneNumber) !== phone
          || !sameDigest(user.identityFingerprint, identity)) {
        throw new BadRequestException({ code: 'RECOVERY_DETAILS_INVALID', message: 'Không thể tạo yêu cầu với thông tin đã nhập. Hãy kiểm tra email, số điện thoại và CCCD đã đăng ký.' });
      }

      const requests = manager.getRepository(LoginRecoveryRequestEntity);
      const now = new Date();
      const recent = await requests.countBy({ userId: user.id, sessionVersion: user.sessionVersion, createdAt: MoreThan(new Date(now.getTime() - 60 * 60_000)) });
      if (recent >= 5) {
        throw new HttpException({ code: 'RATE_LIMITED', message: 'Đã gửi quá nhiều yêu cầu mở khóa. Vui lòng thử lại sau.' }, 429);
      }

      const request = await requests.save(requests.create({
        userId: user.id, sessionVersion: user.sessionVersion, requestDigest: requestDigest(requestToken, purpose),
        status: purpose === 'password' ? 'APPROVED' : 'PENDING', createdAt: now,
        expiresAt: new Date(now.getTime() + (purpose === 'password' ? 30 * 60_000 : requestDuration)),
      }));
      return { id: request.id, requestToken, status: request.status, expiresAt: request.expiresAt };
    });
  }

  async status(value: unknown, purpose: RecoveryPurpose = 'unlock') {
    const requestToken = token(value, 'requestToken');
    return this.withRequest({ requestDigest: requestDigest(requestToken, purpose) }, async (_, request) => ({
      status: request.status === 'VERIFIED' && (request.resetExpiresAt?.getTime() ?? 0) <= Date.now()
        ? 'EXPIRED' as const : request.status,
      expiresAt: request.expiresAt,
    }), purpose);
  }

  async listPending() {
    const rows = await this.db.getRepository(LoginRecoveryRequestEntity).createQueryBuilder('request')
      .innerJoin(UserEntity, 'u', 'u.id = request.user_id AND u.session_version = request.session_version AND u.login_locked_at IS NOT NULL')
      .select('request.id', 'id')
      .addSelect('request.createdAt', 'createdAt')
      .addSelect('request.expiresAt', 'expiresAt')
      .addSelect('u.email', 'email')
      .addSelect("u.profile_details ->> 'phoneNumber'", 'phone')
      .addSelect("u.profile_details ->> 'identityLastFour'", 'identityLastFour')
      .where('request.status = :status AND request.expiresAt > CURRENT_TIMESTAMP', { status: 'PENDING' })
      .orderBy('request.createdAt', 'ASC').addOrderBy('request.id', 'ASC')
      .limit(50)
      .getRawMany<{ id: string; createdAt: Date; expiresAt: Date; email: string; phone: string | null; identityLastFour: string | null }>();

    return rows.map(({ email, phone, identityLastFour, ...request }) => ({
      ...request, email: email.slice(0, 1) + '***@' + email.split('@')[1],
      phoneLastFour: phone?.slice(-4) ?? null, identityLastFour,
    }));
  }

  async review(id: string, adminId: string, decision: RecoveryDecision) {
    return this.withRequest({ id }, async (manager, request) => {
      if (request.status !== 'PENDING') throw invalidState('Yêu cầu này đã được xử lý.');
      await manager.getRepository(LoginRecoveryRequestEntity).update(request.id, {
        status: decision, reviewedAt: new Date(), reviewedBy: adminId,
      });
      return { status: decision };
    });
  }

  async adminDetail(id: string) {
    return this.db.transaction('REPEATABLE READ', async (manager) => {
      const request = await manager.getRepository(LoginRecoveryRequestEntity).findOneBy({ id });
      if (!request) throw invalidRequest();
      const user = await manager.getRepository(UserEntity).findOne({
        where: { id: request.userId },
        select: {
          id: true, email: true, displayName: true, createdAt: true, profileDetails: true,
          loginLockedAt: true, sessionVersion: true,
        },
      });
      if (!user) throw invalidRequest();
      const details = user.profileDetails;
      return {
        id: request.id, status: request.status, createdAt: request.createdAt, expiresAt: request.expiresAt,
        reviewedAt: request.reviewedAt, reviewedBy: request.reviewedBy,
        canReview: request.status === 'PENDING' && request.expiresAt.getTime() > Date.now()
          && !!user.loginLockedAt && user.sessionVersion === request.sessionVersion,
        user: {
          id: user.id, email: user.email, displayName: user.displayName, createdAt: user.createdAt,
          loginLockedAt: user.loginLockedAt,
          fullName: details?.fullName ?? null, phoneNumber: details?.phoneNumber ?? null,
          dateOfBirth: details?.dateOfBirth ?? null, identityLastFour: details?.identityLastFour ?? null,
        },
      };
    });
  }

  async sendOtp(value: unknown, channel: RecoveryChannel, purpose: RecoveryPurpose = 'unlock') {
    if (!demoRecoveryEnabled()) {
      throw new ServiceUnavailableException({ code: 'RECOVERY_UNAVAILABLE', message: 'Gửi OTP trong terminal chưa được bật cho môi trường này.' });
    }
    const requestToken = token(value, 'requestToken');
    const otp = String(randomInt(1_000_000)).padStart(6, '0');
    const result = await this.withRequest({ requestDigest: requestDigest(requestToken, purpose) }, async (manager, request) => {
      if (request.status !== 'APPROVED') throw invalidState('Cần ADMIN duyệt yêu cầu trước khi lấy mã OTP.');
      if (request.otpSends >= maxSends) throw invalidState('Đã hết lượt lấy mã. Nếu không còn mã hợp lệ, hãy tạo yêu cầu mới.');
      const now = Date.now();
      if (request.otpIssuedAt && now - request.otpIssuedAt.getTime() < resendDelay) {
        throw new HttpException({ code: 'RATE_LIMITED', message: 'Vui lòng chờ 30 giây giữa hai lần lấy mã.' }, 429);
      }

      const expiresAt = new Date(Math.min(now + otpDuration, request.expiresAt.getTime()));
      await manager.getRepository(LoginRecoveryRequestEntity).update(request.id, {
        otpDigest: otpDigest(requestToken, otp), otpIssuedAt: new Date(now), otpExpiresAt: expiresAt,
        otpAttempts: 0, otpSends: request.otpSends + 1,
      });
      return { id: request.id, expiresAt };
    }, purpose);

    this.logger.log('OTP demo ' + channel + ' | ' + purpose + ' | yêu cầu ' + result.id + ' | mã ' + otp);
    return { expiresAt: result.expiresAt };
  }

  async verifyOtp(value: unknown, code: unknown, purpose: RecoveryPurpose = 'unlock') {
    const requestToken = token(value, 'requestToken');
    if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) throw new TypeError('otp');
    const resetToken = newSecret();
    const result = await this.withRequest({ requestDigest: requestDigest(requestToken, purpose) }, async (manager, request) => {
      const now = Date.now();
      if (request.status !== 'APPROVED') throw invalidState('Yêu cầu hiện chưa thể xác minh OTP.');
      if ((request.otpExpiresAt?.getTime() ?? 0) <= now || request.otpAttempts >= maxAttempts || !request.otpDigest) {
        throw invalidState('Mã OTP đã hết hạn hoặc hết lượt thử. Vui lòng lấy mã mới.');
      }

      const requests = manager.getRepository(LoginRecoveryRequestEntity);
      if (!sameDigest(request.otpDigest, otpDigest(requestToken, code))) {
        await requests.update(request.id, { otpAttempts: request.otpAttempts + 1 });
        return null;
      }

      const expiresAt = new Date(Math.min(now + resetDuration, request.expiresAt.getTime()));
      await requests.update(request.id, {
        status: 'VERIFIED', otpDigest: null, otpExpiresAt: null, resetDigest: digest(resetToken), resetExpiresAt: expiresAt,
      });
      return { resetToken, expiresAt };
    }, purpose);

    // Commit the failed attempt before returning an error.
    if (!result) throw new BadRequestException({ code: 'INVALID_OTP', message: 'Mã OTP không đúng.' });
    return result;
  }

  async resetPassword(value: unknown, reset: unknown, password: unknown, purpose: RecoveryPurpose = 'unlock') {
    const requestToken = token(value, 'requestToken');
    const resetToken = token(reset, 'resetToken');
    const newPassword = readNewPassword(password);

    return this.withRequest({ requestDigest: requestDigest(requestToken, purpose) }, async (manager, request, user) => {
      if (request.status !== 'VERIFIED' || (request.resetExpiresAt?.getTime() ?? 0) <= Date.now()
          || !sameDigest(request.resetDigest, digest(resetToken))) throw invalidRequest();

      const users = manager.getRepository(UserEntity);
      const credentials = await users.createQueryBuilder('user').select('user.id').addSelect('user.passwordHash')
        .where({ id: user.id }).getOneOrFail();
      if (await argon2.verify(credentials.passwordHash, newPassword)) {
        throw new BadRequestException({ code: 'PASSWORD_UNCHANGED', message: 'Hãy chọn mật khẩu khác với mật khẩu cũ.' });
      }
      const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });

      await users.update(user.id, { passwordHash, loginLockedAt: null, sessionVersion: user.sessionVersion + 1 });
      await manager.getRepository(LoginRecoveryRequestEntity).update(request.id, {
        status: 'COMPLETED', resetDigest: null, resetExpiresAt: null,
      });
      return { updated: true };
    }, purpose);
  }

  private withRequest<T>(
    where: { id: string } | { requestDigest: string },
    run: (manager: EntityManager, request: LoginRecoveryRequestEntity, user: UserEntity) => Promise<T>,
    purpose: RecoveryPurpose = 'unlock',
  ): Promise<T> {
    return this.db.transaction(async (manager) => {
      const request = await manager.getRepository(LoginRecoveryRequestEntity).findOne({ where, lock: { mode: 'pessimistic_write' } });
      if (!request || request.expiresAt.getTime() <= Date.now()) throw invalidRequest();

      const user = await manager.getRepository(UserEntity).findOne({
        select: { id: true, role: true, loginLockedAt: true, sessionVersion: true },
        where: { id: request.userId }, lock: { mode: 'pessimistic_write' },
      });
      if (!user || (purpose === 'unlock' ? !user.loginLockedAt : !!user.loginLockedAt)
          || user.role !== 'CUSTOMER' || user.sessionVersion !== request.sessionVersion
          || request.expiresAt.getTime() <= Date.now()) throw invalidRequest();
      return run(manager, request, user);
    });
  }
}
