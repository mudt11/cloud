import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { DataSource, IsNull, MoreThan } from 'typeorm';
import { AuthSessionEntity } from './auth-session.entity';
import { identityKey } from './identity-validation';
import { UserEntity } from './user.entity';

function seconds(name: string, fallback: number): number {
  const value = process.env[name] ?? String(fallback);
  if (!/^[1-9][0-9]*$/.test(value) || Number(value) > 86_400) throw new Error(name + ' must be an integer from 1 to 86400');
  return Number(value);
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const same = (a: string | null, b: string) => !!a && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const invalid = () => new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Phiên đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.' });
const tokenPattern = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.[A-Za-z0-9_-]{43}$/;

export interface SessionCredentials {
  sessionId: string;
  refreshToken: string;
  idleTimeoutSeconds: number;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

@Injectable()
export class AuthSessionService {
  readonly accessTokenSeconds = seconds('AUTH_ACCESS_TOKEN_SECONDS', 900);
  readonly idleSeconds = seconds('AUTH_SESSION_IDLE_SECONDS', 900);
  readonly maxSeconds = seconds('AUTH_SESSION_MAX_SECONDS', 7200);

  constructor(private readonly db: DataSource) {}

  async start(verifiedUser: UserEntity): Promise<{ user: UserEntity; credentials: SessionCredentials }> {
    return this.db.transaction(async (manager) => {
      const user = await manager.getRepository(UserEntity).createQueryBuilder('u')
        .addSelect('u.passwordHash').where({ id: verifiedUser.id }).setLock('pessimistic_write').getOne();
      if (!user || user.loginLockedAt || user.passwordHash !== verifiedUser.passwordHash
          || user.sessionVersion !== verifiedUser.sessionVersion) throw invalid();
      const id = randomUUID();
      const refreshToken = id + '.' + randomBytes(32).toString('base64url');
      const now = new Date();
      const absoluteExpiresAt = new Date(now.getTime() + this.maxSeconds * 1000);
      const idleExpiresAt = new Date(Math.min(absoluteExpiresAt.getTime(), now.getTime() + this.idleSeconds * 1000));
      await manager.getRepository(AuthSessionEntity).insert({
        id, userId: user.id, sessionVersion: user.sessionVersion,
        refreshDigest: digest(refreshToken), previousRefreshDigest: null, previousValidUntil: null,
        createdAt: now, lastActivityAt: now, idleExpiresAt, absoluteExpiresAt, revokedAt: null,
      });
      return { user, credentials: this.credentials(id, refreshToken, idleExpiresAt, absoluteExpiresAt) };
    });
  }

  async refresh(value: unknown, activityAge: unknown, restoring = false) {
    if (typeof value !== 'string' || !tokenPattern.test(value)) throw invalid();
    if (typeof activityAge !== 'number' || !Number.isSafeInteger(activityAge) || activityAge < 0 || activityAge > 86_400_000) {
      throw new TypeError('activityAgeMs');
    }
    const id = tokenPattern.exec(value)![1];
    const suppliedDigest = digest(value);
    const result = await this.db.transaction(async (manager) => {
      const sessions = manager.getRepository(AuthSessionEntity);
      const reference = await sessions.findOneBy({ id });
      if (!reference) return null;
      // Consistent user -> session locking avoids racing a password change or login lock.
      const user = await manager.getRepository(UserEntity).findOne({ where: { id: reference.userId }, lock: { mode: 'pessimistic_write' } });
      const session = await sessions.createQueryBuilder('s').addSelect(['s.refreshDigest', 's.previousRefreshDigest'])
        .where({ id }).setLock('pessimistic_write').getOne();
      const now = Date.now();
      if (!session || !user || user.loginLockedAt || session.revokedAt
          || session.sessionVersion !== user.sessionVersion
          || session.idleExpiresAt.getTime() <= now || session.absoluteExpiresAt.getTime() <= now) return null;
      const current = same(session.refreshDigest, suppliedDigest);
      const previous = same(session.previousRefreshDigest, suppliedDigest);
      if (!current && !previous) return null;
      if (previous && (session.previousValidUntil?.getTime() ?? 0) <= now) {
        await sessions.update(id, { revokedAt: new Date(now) });
        return null;
      }
      // A short retry window handles a lost response without storing refresh tokens in cleartext.
      const refreshToken = id + '.' + createHmac('sha256', identityKey())
        .update('auth-session-rotation\0' + value).digest('base64url');
      if (previous && !same(session.refreshDigest, digest(refreshToken))) return null;
      // Reload/bootstrap must not manufacture activity or extend the idle deadline.
      const lastActivityAt = restoring ? session.lastActivityAt
        : new Date(Math.max(session.lastActivityAt.getTime(), now - activityAge));
      const idleExpiresAt = restoring ? session.idleExpiresAt
        : new Date(Math.min(session.absoluteExpiresAt.getTime(), lastActivityAt.getTime() + this.idleSeconds * 1000));
      await sessions.update(id, {
        lastActivityAt, idleExpiresAt,
        ...(current && {
          refreshDigest: digest(refreshToken), previousRefreshDigest: suppliedDigest,
          previousValidUntil: new Date(now + 30_000),
        }),
      });
      return { user, credentials: this.credentials(id, refreshToken, idleExpiresAt, session.absoluteExpiresAt) };
    });
    if (!result) throw invalid();
    return result;
  }

  async revoke(value: unknown) {
    if (typeof value !== 'string' || !tokenPattern.test(value)) throw new TypeError('refreshToken');
    const id = tokenPattern.exec(value)![1];
    const supplied = digest(value);
    await this.db.transaction(async (manager) => {
      const sessions = manager.getRepository(AuthSessionEntity);
      const session = await sessions.createQueryBuilder('s').addSelect(['s.refreshDigest', 's.previousRefreshDigest'])
        .where({ id }).setLock('pessimistic_write').getOne();
      if (session && (same(session.refreshDigest, supplied) || same(session.previousRefreshDigest, supplied))) {
        await sessions.update(id, { revokedAt: new Date() });
      }
    });
    return { loggedOut: true };
  }

  async isActive(id: string, userId: string, version: number) {
    const now = new Date();
    return this.db.getRepository(AuthSessionEntity).existsBy({
      id, userId, sessionVersion: version, revokedAt: IsNull(),
      idleExpiresAt: MoreThan(now), absoluteExpiresAt: MoreThan(now),
    });
  }

  private credentials(sessionId: string, refreshToken: string, idleExpiresAt: Date, absoluteExpiresAt: Date): SessionCredentials {
    return { sessionId, refreshToken, idleTimeoutSeconds: this.idleSeconds, idleExpiresAt, absoluteExpiresAt };
  }
}
