import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import * as argon2 from 'argon2';
import { DataSource, EntityManager } from 'typeorm';
import { identityKey } from './identity-validation';
import type { SessionRequest } from './session.guard';

type SessionUser = SessionRequest['user'];
interface PinUser {
  id: string;
  role: string;
  session_version: number;
  login_locked_at: Date | null;
  password_hash: string;
  transfer_pin_hash: string | null;
  transfer_pin_failures: number;
  transfer_pin_locked_at: Date | null;
  transfer_pin_version: number;
}
const secret = () => randomBytes(32).toString('base64url');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const failure = (code: string, message: string, status = 409) => new HttpException({ code, message }, status);

function readPin(value: unknown, field = 'pin'): string {
  if (typeof value !== 'string' || !/^[0-9]{6}$/.test(value)) throw new TypeError(field);
  return value;
}
function readToken(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new TypeError(field);
  return value;
}
function equal(a: string | null, b: string) {
  return !!a && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function otpHash(requestToken: string, otp: string) {
  return createHmac('sha256', identityKey()).update('transfer-pin:' + requestToken + ':' + otp).digest('hex');
}

@Injectable()
export class TransferPinService {
  private readonly logger = new Logger(TransferPinService.name);
  constructor(private readonly db: DataSource) {}

  status(session: SessionUser) {
    return this.withUser(session, async (_, user) => ({
      configured: !!user.transfer_pin_hash,
      locked: !!user.transfer_pin_locked_at,
      remainingAttempts: 5 - user.transfer_pin_failures,
    }));
  }

  async setup(session: SessionUser, password: unknown, value: unknown) {
    const pin = readPin(value);
    return this.withUser(session, async (manager, user) => {
      if (user.transfer_pin_hash) throw new ConflictException({ code: 'PIN_ALREADY_CONFIGURED', message: 'PIN đã được thiết lập.' });
      await this.checkPassword(user, password);
      await this.replacePin(manager, user, pin);
      return { updated: true };
    });
  }

  async change(session: SessionUser, password: unknown, oldValue: unknown, newValue: unknown) {
    const oldPin = readPin(oldValue, 'currentPin');
    const newPin = readPin(newValue, 'newPin');
    if (oldPin === newPin) throw new TypeError('newPin');
    return this.withUser(session, async (manager, user) => {
      await this.checkPassword(user, password);
      const error = await this.checkPin(manager, user, oldPin);
      if (error) return error;
      await this.replacePin(manager, user, newPin);
      return { updated: true };
    });
  }

  async authorize(session: SessionUser, key: unknown, requestHash: unknown, value: unknown) {
    if (typeof key !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(key)) throw new TypeError('idempotencyKey');
    if (typeof requestHash !== 'string' || !/^[0-9a-f]{64}$/.test(requestHash)) throw new TypeError('requestHash');
    const pin = value === undefined ? undefined : readPin(value);
    return this.withUser(session, async (manager, user) => {
      const unavailable = this.pinUnavailable(user);
      if (unavailable) return unavailable;
      const [grant] = await manager.query('SELECT * FROM transfer_pin_authorizations WHERE user_id=$1 AND idempotency_key=$2', [user.id, key]);
      if (grant && grant.request_hash !== requestHash) return failure('IDEMPOTENCY_CONFLICT', 'Mã yêu cầu đã được sử dụng cho giao dịch khác.');
      if (grant && grant.pin_version === user.transfer_pin_version && grant.session_version === user.session_version
          && new Date(grant.expires_at).getTime() > Date.now()) return { authorized: true };
      if (!pin) return failure('PIN_REQUIRED', 'Hãy nhập PIN để xác thực giao dịch.', 403);
      const error = await this.checkPin(manager, user, pin);
      if (error) return error;
      await manager.query(`
        INSERT INTO transfer_pin_authorizations(user_id,idempotency_key,request_hash,pin_version,session_version,expires_at)
        VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(user_id,idempotency_key) DO UPDATE SET
          pin_version=EXCLUDED.pin_version, session_version=EXCLUDED.session_version, expires_at=EXCLUDED.expires_at
      `, [user.id, key, requestHash, user.transfer_pin_version, user.session_version, new Date(Date.now() + 120_000)]);
      return { authorized: true };
    });
  }

  async sendResetOtp(session: SessionUser, password: unknown, channel: unknown) {
    if (channel !== 'EMAIL' && channel !== 'SMS') throw new TypeError('channel');
    if (process.env.USER_TRANSFER_PIN_DEMO_OTP !== 'true') {
      throw new ServiceUnavailableException({ code: 'PIN_RECOVERY_UNAVAILABLE', message: 'OTP khôi phục PIN demo chưa được bật.' });
    }
    const requestToken = secret();
    const otp = String(randomInt(1_000_000)).padStart(6, '0');
    const digest = otpHash(requestToken, otp);
    const result = await this.withUser(session, async (manager, user) => {
      await this.checkPassword(user, password);
      if (!user.transfer_pin_hash) return failure('PIN_NOT_CONFIGURED', 'Bạn chưa thiết lập PIN chuyển tiền.');
      const [recent] = await manager.query(`
        SELECT count(*)::int AS count, max(created_at) AS latest FROM transfer_pin_resets
        WHERE user_id=$1 AND created_at > now() - interval '1 hour'
      `, [user.id]);
      if (recent.count >= 3 || (recent.latest && Date.now() - new Date(recent.latest).getTime() < 30_000)) {
        return failure('RATE_LIMITED', 'Vui lòng chờ 30 giây giữa hai lần lấy mã. Mỗi giờ được lấy tối đa 3 mã.', 429);
      }
      const expiresAt = new Date(Date.now() + 300_000);
      const [row] = await manager.query(`
        INSERT INTO transfer_pin_resets(user_id,session_version,pin_version,request_digest,otp_digest,otp_expires_at)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING id
      `, [user.id, user.session_version, user.transfer_pin_version, hash(requestToken), digest, expiresAt]);
      return { id: row.id as string, requestToken, expiresAt };
    });
    this.logger.log('OTP khôi phục PIN demo ' + channel + ' | yêu cầu ' + result.id + ' | mã ' + otp);
    return result;
  }

  async verifyResetOtp(session: SessionUser, token: unknown, code: unknown) {
    const requestToken = readToken(token, 'requestToken');
    const otp = readPin(code, 'otp');
    const resetToken = secret();
    const digest = otpHash(requestToken, otp);
    return this.withUser(session, async (manager, user) => {
      const row = await this.resetRequest(manager, user, requestToken);
      if (!row || !row.otp_digest || new Date(row.otp_expires_at).getTime() <= Date.now() || row.attempts >= 5) {
        return failure('PIN_RESET_INVALID', 'Mã OTP đã hết hạn hoặc hết lượt thử. Vui lòng lấy mã mới.');
      }
      if (!equal(row.otp_digest, digest)) {
        await manager.query('UPDATE transfer_pin_resets SET attempts=attempts+1 WHERE id=$1', [row.id]);
        return failure('INVALID_OTP', 'Mã OTP không đúng.', 400);
      }
      const expiresAt = new Date(Date.now() + 600_000);
      await manager.query(`
        UPDATE transfer_pin_resets SET otp_digest=NULL, reset_digest=$2, reset_expires_at=$3 WHERE id=$1
      `, [row.id, hash(resetToken), expiresAt]);
      return { resetToken, expiresAt };
    });
  }

  async reset(session: SessionUser, token: unknown, reset: unknown, value: unknown) {
    const requestToken = readToken(token, 'requestToken');
    const resetToken = readToken(reset, 'resetToken');
    const pin = readPin(value, 'newPin');
    return this.withUser(session, async (manager, user) => {
      const row = await this.resetRequest(manager, user, requestToken);
      if (!row || !equal(row.reset_digest, hash(resetToken)) || !row.reset_expires_at
          || new Date(row.reset_expires_at).getTime() <= Date.now()) return failure('PIN_RESET_INVALID', 'Yêu cầu đặt lại PIN đã hết hiệu lực.');
      if (user.transfer_pin_hash && await argon2.verify(user.transfer_pin_hash, pin)) {
        return failure('PIN_UNCHANGED', 'Hãy chọn PIN khác với PIN cũ.', 400);
      }
      await this.replacePin(manager, user, pin);
      await manager.query('UPDATE transfer_pin_resets SET completed_at=now(), reset_digest=NULL WHERE id=$1', [row.id]);
      return { updated: true };
    });
  }

  private async resetRequest(manager: EntityManager, user: PinUser, requestToken: string) {
    const [row] = await manager.query(`
      SELECT * FROM transfer_pin_resets WHERE user_id=$1 AND request_digest=$2 AND session_version=$3
        AND pin_version=$4 AND completed_at IS NULL FOR UPDATE
    `, [user.id, hash(requestToken), user.session_version, user.transfer_pin_version]);
    return row;
  }

  private pinUnavailable(user: PinUser) {
    if (user.transfer_pin_locked_at) return failure('TRANSFER_PIN_LOCKED', 'Chuyển tiền đã bị khóa do sai PIN 5 lần. Hãy chọn Quên PIN để khôi phục.', 403);
    if (!user.transfer_pin_hash) return failure('PIN_NOT_CONFIGURED', 'Hãy thiết lập PIN trong Cài đặt → Bảo mật & xác thực.', 403);
    return null;
  }

  private async checkPin(manager: EntityManager, user: PinUser, pin: string) {
    const unavailable = this.pinUnavailable(user);
    if (unavailable) return unavailable;
    if (await argon2.verify(user.transfer_pin_hash!, pin)) {
      await manager.query('UPDATE users SET transfer_pin_failures=0 WHERE id=$1', [user.id]);
      return null;
    }
    const attempts = user.transfer_pin_failures + 1;
    await manager.query(`
      UPDATE users SET transfer_pin_failures=$2, transfer_pin_locked_at=CASE WHEN $2>=5 THEN now() ELSE NULL END WHERE id=$1
    `, [user.id, attempts]);
    return attempts >= 5
      ? failure('TRANSFER_PIN_LOCKED', 'Sai PIN 5 lần. Chức năng chuyển tiền đã bị khóa. Hãy chọn Quên PIN để khôi phục.', 403)
      : failure('INVALID_TRANSFER_PIN', 'PIN không đúng. Còn ' + (5 - attempts) + ' lượt thử.', 400);
  }

  private async checkPassword(user: PinUser, password: unknown) {
    if (typeof password !== 'string' || !password || [...password].length > 128) throw new TypeError('currentPassword');
    if (!await argon2.verify(user.password_hash, password)) {
      throw new BadRequestException({ code: 'INCORRECT_PASSWORD', message: 'Mật khẩu đăng nhập không đúng.' });
    }
  }

  private async replacePin(manager: EntityManager, user: PinUser, pin: string) {
    const pinHash = await argon2.hash(pin, { type: argon2.argon2id });
    await manager.query(`
      UPDATE users SET transfer_pin_hash=$2, transfer_pin_failures=0, transfer_pin_locked_at=NULL,
        transfer_pin_version=transfer_pin_version+1 WHERE id=$1
    `, [user.id, pinHash]);
  }

  private async withUser<T>(session: SessionUser, execute: (manager: EntityManager, user: PinUser) => Promise<T | HttpException>): Promise<T> {
    if (session.role !== 'CUSTOMER') throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Chức năng này dành cho khách hàng.' });
    const result = await this.db.transaction(async (manager) => {
      const [user] = await manager.query(`
        SELECT id,role,session_version,login_locked_at,password_hash,transfer_pin_hash,transfer_pin_failures,
          transfer_pin_locked_at,transfer_pin_version FROM users WHERE id=$1 FOR UPDATE
      `, [session.sub]) as PinUser[];
      if (!user || user.role !== 'CUSTOMER' || user.login_locked_at || user.session_version !== session.sv) {
        throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Phiên đăng nhập đã hết hiệu lực.' });
      }
      return execute(manager, user);
    });
    // Failed PIN/OTP attempts must be committed before sending the error response.
    if (result instanceof HttpException) throw result;
    return result;
  }
}
