import { randomBytes } from 'node:crypto';
import { AuthSessionService } from './auth-session.service';
import { AuthSessionEntity } from './auth-session.entity';
import { UserEntity } from './user.entity';

function fixture(role: 'CUSTOMER' | 'ADMIN' = 'CUSTOMER') {
  const rows = new Map<string, AuthSessionEntity>();
  const user = {
    id: '11111111-1111-4111-8111-111111111111', passwordHash: 'verified-hash',
    sessionVersion: 0, loginLockedAt: null, role,
  } as UserEntity;
  const sessions: any = {
    insert: async (row: AuthSessionEntity) => { rows.set(row.id, structuredClone(row)); },
    findOneBy: async ({ id }: { id: string }) => structuredClone(rows.get(id) ?? null),
    update: async (id: string, changes: Partial<AuthSessionEntity>) => Object.assign(rows.get(id)!, changes),
    existsBy: async (where: any) => {
      const row = rows.get(where.id);
      return !!row && row.userId === where.userId && row.sessionVersion === where.sessionVersion
        && !row.revokedAt && row.idleExpiresAt > new Date() && row.absoluteExpiresAt > new Date();
    },
    createQueryBuilder: () => {
      let id: string;
      const query: any = {
        addSelect: () => query, setLock: () => query,
        where: (value: { id: string }) => { id = value.id; return query; },
        getOne: async () => structuredClone(rows.get(id) ?? null),
      };
      return query;
    },
  };
  const users: any = {
    findOne: async () => structuredClone(user),
    createQueryBuilder: () => {
      const query: any = {
        addSelect: () => query, where: () => query, setLock: () => query,
        getOne: async () => structuredClone(user),
      };
      return query;
    },
  };
  const manager = { getRepository: (entity: unknown) => entity === AuthSessionEntity ? sessions : users };
  let tail: Promise<unknown> = Promise.resolve();
  const db: any = {
    getRepository: () => sessions,
    transaction: (run: (value: typeof manager) => Promise<unknown>) => {
      const current = tail.then(() => run(manager));
      tail = current.catch(() => {});
      return current;
    },
  };
  return { rows, user, service: new AuthSessionService(db) };
}

beforeEach(() => {
  jest.replaceProperty(process, 'env', {
    ...process.env, USER_IDENTITY_HMAC_KEY: randomBytes(32).toString('hex'),
    AUTH_ACCESS_TOKEN_SECONDS: '900', AUTH_SESSION_IDLE_SECONDS: '900', AUTH_SESSION_MAX_SECONDS: '7200',
  });
});
afterEach(() => jest.restoreAllMocks());

describe('AuthSessionService', () => {
  it.each(['CUSTOMER', 'ADMIN'] as const)('creates a revocable session for %s and stores token digests', async (role) => {
    const { service, rows, user } = fixture(role);
    const started = await service.start(user);
    const row = rows.get(started.credentials.sessionId)!;
    expect(row.refreshDigest).not.toBe(started.credentials.refreshToken);
    expect(row.absoluteExpiresAt.getTime() - row.createdAt.getTime()).toBe(7_200_000);
    expect(await service.isActive(row.id, user.id, 0)).toBe(true);
    await service.revoke(started.credentials.refreshToken);
    expect(await service.isActive(row.id, user.id, 0)).toBe(false);
    await expect(service.refresh(started.credentials.refreshToken, 0)).rejects.toMatchObject({ status: 401 });
  });

  it('returns the same rotation for simultaneous retries and revokes replay after the grace window', async () => {
    const { service, rows, user } = fixture();
    const { credentials } = await service.start(user);
    const results = await Promise.all(Array.from({ length: 4 }, () => service.refresh(credentials.refreshToken, 0)));
    expect(new Set(results.map((result) => result.credentials.refreshToken)).size).toBe(1);
    const row = rows.get(credentials.sessionId)!;
    row.previousValidUntil = new Date(Date.now() - 1);
    await expect(service.refresh(credentials.refreshToken, 0)).rejects.toMatchObject({ status: 401 });
    expect(row.revokedAt).toBeInstanceOf(Date);
  });

  it('enforces idle, absolute, login-lock and password-version expiry', async () => {
    for (const condition of ['idle', 'absolute', 'locked', 'version']) {
      const { service, rows, user } = fixture();
      const { credentials } = await service.start(user);
      const row = rows.get(credentials.sessionId)!;
      if (condition === 'idle') row.idleExpiresAt = new Date(0);
      if (condition === 'absolute') row.absoluteExpiresAt = new Date(0);
      if (condition === 'locked') user.loginLockedAt = new Date();
      if (condition === 'version') user.sessionVersion++;
      await expect(service.refresh(credentials.refreshToken, 0)).rejects.toMatchObject({ status: 401 });
    }
  });

  it('uses the activity age so background refresh does not extend inactivity', async () => {
    const { service, rows, user } = fixture();
    const { credentials } = await service.start(user);
    const row = rows.get(credentials.sessionId)!;
    row.lastActivityAt = new Date(Date.now() - 60_000);
    row.idleExpiresAt = new Date(row.lastActivityAt.getTime() + 900_000);
    const deadline = row.idleExpiresAt.getTime();
    await service.refresh(credentials.refreshToken, 60_000);
    expect(Math.abs(row.idleExpiresAt.getTime() - deadline)).toBeLessThan(1000);
    expect(row.idleExpiresAt.getTime()).toBeLessThanOrEqual(row.absoluteExpiresAt.getTime());
  });

  it('rejects guessed tokens without revoking a valid session', async () => {
    const { service, rows, user } = fixture();
    const { credentials } = await service.start(user);
    await expect(service.refresh(credentials.sessionId + '.' + randomBytes(32).toString('base64url'), 0))
      .rejects.toMatchObject({ status: 401 });
    expect(rows.get(credentials.sessionId)!.revokedAt).toBeNull();
  });

  it('restores a browser session without extending either deadline', async () => {
    const { service, rows, user } = fixture();
    const { credentials } = await service.start(user);
    const row = rows.get(credentials.sessionId)!;
    row.lastActivityAt = new Date(Date.now() - 120_000);
    row.idleExpiresAt = new Date(row.lastActivityAt.getTime() + 900_000);
    const before = [row.lastActivityAt.getTime(), row.idleExpiresAt.getTime(), row.absoluteExpiresAt.getTime()];
    const restored = await service.refresh(credentials.refreshToken, 0, true);
    expect(restored.credentials.sessionId).toBe(credentials.sessionId);
    expect(restored.credentials.refreshToken).not.toBe(credentials.refreshToken);
    expect([row.lastActivityAt.getTime(), row.idleExpiresAt.getTime(), row.absoluteExpiresAt.getTime()]).toEqual(before);
    row.idleExpiresAt = new Date(0);
    await expect(service.refresh(restored.credentials.refreshToken, 0, true)).rejects.toMatchObject({ status: 401 });
  });
});
