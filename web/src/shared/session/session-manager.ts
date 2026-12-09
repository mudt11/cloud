import type { LoginData, User } from '../api/contracts';

export const sessionEvents = new EventTarget();

export interface Session {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  expiresAt: number;
  idleTimeoutSeconds: number;
  absoluteExpiresAt: number;
  user: User;
}
interface SessionState {
  session: Session | null;
  expired: boolean;
}
const emptyState: SessionState = { session: null, expired: false };
let state = emptyState;
const subscribers = new Set<() => void>();
const issuedTokens = new Set<string>();
let generation = 0;
let lastActivityAt = 0;
let reportedActivityAt = 0;
let lastRefreshAt = 0;
let renewAt = 0;
let nextAttemptAt = 0;
let inFlight: Promise<string> | undefined;

export class SessionExpiredError extends Error {
  constructor() {
    super('Phiên đã hết hạn. Vui lòng đăng nhập lại.');
    this.name = 'SessionExpiredError';
  }
}

function publish(next: SessionState) {
  state = next;
  for (const subscriber of subscribers) subscriber();
}
export const getSessionState = () => state;
export const getServerSessionState = () => emptyState;
export function subscribeSession(subscriber: () => void) {
  subscribers.add(subscriber);
  return () => { subscribers.delete(subscriber); };
}

function validate(data: LoginData) {
  if (!data || typeof data.accessToken !== 'string' || !data.accessToken
      || typeof data.refreshToken !== 'string' || !data.refreshToken
      || typeof data.sessionId !== 'string' || !data.sessionId
      || !Number.isFinite(data.expiresIn) || data.expiresIn <= 0
      || !Number.isFinite(data.idleTimeoutSeconds) || data.idleTimeoutSeconds <= 0
      || !Number.isFinite(Date.parse(data.absoluteExpiresAt))
      || !Number.isFinite(Date.parse(data.idleExpiresAt)) || !data.user?.id) {
    throw new Error('Dữ liệu phiên đăng nhập chưa hợp lệ.');
  }
}

function sessionFrom(data: LoginData): Session {
  const now = Date.now();
  renewAt = now + data.expiresIn * 1000 - Math.min(60_000, data.expiresIn * 1000 / 3);
  return {
    accessToken: data.accessToken, refreshToken: data.refreshToken, sessionId: data.sessionId,
    expiresAt: now + data.expiresIn * 1000, idleTimeoutSeconds: data.idleTimeoutSeconds,
    absoluteExpiresAt: Date.parse(data.absoluteExpiresAt), user: data.user,
  };
}

export function startSession(data: LoginData) {
  validate(data);
  const previous = state.session;
  generation++;
  issuedTokens.clear();
  issuedTokens.add(data.accessToken);
  inFlight = undefined;
  lastActivityAt = reportedActivityAt = lastRefreshAt = Date.now();
  nextAttemptAt = 0;
  publish({ session: sessionFrom(data), expired: false });
  if (previous && previous.sessionId !== data.sessionId) void revokeToken(previous.refreshToken);
}

async function revokeToken(refreshToken: string) {
  try {
    await fetch('/api/v1/auth/logout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }), keepalive: true,
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // Server-side idle and absolute deadlines still apply when the network is unavailable.
  }
}

export function endSession(expired = false) {
  const current = state.session;
  generation++;
  issuedTokens.clear();
  inFlight = undefined;
  publish({ session: null, expired });
  if (current) void revokeToken(current.refreshToken);
}

function expiredNow() {
  const current = state.session;
  return !current || Date.now() >= Math.min(
    lastActivityAt + current.idleTimeoutSeconds * 1000, current.absoluteExpiresAt,
  );
}

export function recordSessionActivity() {
  if (!state.session) return;
  if (expiredNow()) {
    endSession(true);
    return;
  }
  lastActivityAt = Date.now();
}

export function expireAccessToken(token: string) {
  if (state.session?.accessToken === token) endSession(true);
}

export function updateSessionUser(user: User) {
  const current = state.session;
  if (current?.user.id === user.id) publish({ ...state, session: { ...current, user } });
}

async function refreshSession(): Promise<string> {
  if (inFlight) return inFlight;
  const current = state.session;
  if (!current || expiredNow()) {
    if (current) endSession(true);
    throw new SessionExpiredError();
  }
  const originalGeneration = generation;
  const activityAtRequest = lastActivityAt;
  const requestedAt = Date.now();
  const request = (async () => {
    const response = await fetch('/api/v1/auth/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refreshToken: current.refreshToken, activityAgeMs: Math.max(0, requestedAt - activityAtRequest),
      }),
      signal: AbortSignal.timeout(8_000), cache: 'no-store', redirect: 'error',
    });
    if (response.status === 401) {
      if (generation === originalGeneration) endSession(true);
      throw new SessionExpiredError();
    }
    if (!response.ok) throw new Error('Chưa gia hạn được phiên. Vui lòng kiểm tra kết nối.');
    const payload = await response.json() as { data: LoginData };
    validate(payload.data);
    if (generation !== originalGeneration || state.session?.sessionId !== current.sessionId) {
      void revokeToken(payload.data.refreshToken);
      throw new SessionExpiredError();
    }
    if (payload.data.sessionId !== current.sessionId || payload.data.user.id !== current.user.id) {
      endSession(true);
      throw new SessionExpiredError();
    }
    // A late response cannot overwrite a profile update or revive an idle session.
    if (expiredNow()) {
      endSession(true);
      void revokeToken(payload.data.refreshToken);
      throw new SessionExpiredError();
    }
    const next = sessionFrom(payload.data);
    next.user = state.session.user;
    issuedTokens.add(next.accessToken);
    reportedActivityAt = activityAtRequest;
    lastRefreshAt = requestedAt;
    nextAttemptAt = 0;
    publish({ session: next, expired: false });
    return next.accessToken;
  })();
  inFlight = request;
  try {
    return await request;
  } catch (error) {
    if (generation === originalGeneration) nextAttemptAt = Date.now() + 5_000;
    throw error;
  } finally {
    if (inFlight === request) inFlight = undefined;
  }
}

export async function maintainSession() {
  const current = state.session;
  if (!current) return;
  if (expiredNow()) {
    endSession(true);
    return;
  }
  if (Date.now() < nextAttemptAt) return;
  const activityPending = lastActivityAt > reportedActivityAt && Date.now() - lastRefreshAt >= 30_000;
  if (activityPending || Date.now() >= renewAt) await refreshSession();
}

export async function currentAccessToken(requested: string): Promise<string> {
  if (!state.session || !issuedTokens.has(requested)) return requested;
  if (expiredNow()) {
    endSession(true);
    throw new SessionExpiredError();
  }
  if (inFlight) return inFlight;
  if (Date.now() >= renewAt) {
    if (Date.now() < nextAttemptAt) {
      if (Date.now() < state.session.expiresAt) return state.session.accessToken;
      throw new Error('Chưa gia hạn được phiên. Vui lòng thử lại sau vài giây.');
    }
    return refreshSession();
  }
  return state.session.accessToken;
}

export function replacementAccessToken(used: string) {
  const current = state.session;
  return current && issuedTokens.has(used) && current.accessToken !== used ? current.accessToken : undefined;
}
