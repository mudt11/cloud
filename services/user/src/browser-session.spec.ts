import { randomBytes } from 'node:crypto';
import { AuthController } from './auth.controller';
import { browserLoginData, browserRefreshToken, requireBrowserRequest } from './browser-session';

const token = '11111111-1111-4111-8111-111111111111.' + randomBytes(32).toString('base64url');
function request(headers: Record<string, string> = {}, secure = true) {
  const all = { 'x-minibank-session': 'browser', origin: 'https://bank.example', ...headers };
  return { secure, ip: '127.0.0.1', query: {}, headers: all, get: (key: string) => all[key.toLowerCase() as keyof typeof all] } as any;
}
function response() { return { cookie: jest.fn(), clearCookie: jest.fn(), setHeader: jest.fn() } as any; }
beforeEach(() => { jest.replaceProperty(process, 'env', { ...process.env, PUBLIC_ORIGIN: 'https://bank.example' }); });
afterEach(() => jest.restoreAllMocks());

it('keeps browser refresh credentials in a path-scoped HttpOnly cookie, outside JSON', () => {
  const res = response();
  expect(browserLoginData(request(), res, { accessToken: 'access', refreshToken: token })).toEqual({ accessToken: 'access' });
  expect(res.cookie).toHaveBeenCalledWith('minibank_refresh', token,
    { httpOnly: true, secure: true, sameSite: 'strict', path: '/api/v1/auth/browser' });
  expect(browserRefreshToken(request({ cookie: 'other=x; minibank_refresh=' + token }))).toBe(token);
});

it('supports HTTP local development without weakening cookie flags on HTTPS', () => {
  const res = response();
  browserLoginData(request({}, false), res, { refreshToken: token });
  expect(res.cookie.mock.calls[0][2]).toMatchObject({ secure: false, httpOnly: true, sameSite: 'strict' });
});

it('rejects cross-origin, form and ambiguous-cookie requests', () => {
  expect(() => requireBrowserRequest(request({ origin: 'https://evil.example' }))).toThrow();
  expect(() => requireBrowserRequest(request({ 'x-minibank-session': '' }))).toThrow();
  expect(() => requireBrowserRequest(request({ 'sec-fetch-site': 'cross-site' }))).toThrow();
  expect(() => browserRefreshToken(request({ cookie: 'minibank_refresh=' + token + '; minibank_refresh=' + token }))).toThrow();
  expect(() => browserRefreshToken(request())).toThrow();
});

it('restores using only the cookie and revokes that session on explicit browser logout', async () => {
  const auth = { restoreLogin: jest.fn(async () => ({ accessToken: 'access', refreshToken: token })), logout: jest.fn(async () => ({ loggedOut: true })) };
  const controller = new AuthController(auth as any);
  const req = request({ cookie: 'minibank_refresh=' + token });
  const res = response();
  expect((await controller.browserRestore({}, req, res)).data).toEqual({ accessToken: 'access' });
  expect(auth.restoreLogin).toHaveBeenCalledWith(token);
  await controller.browserLogout({ sessionId: token.split('.')[0] }, req, res);
  expect(auth.logout).toHaveBeenCalledWith({ refreshToken: token });
  expect(res.clearCookie).toHaveBeenCalledWith('minibank_refresh', expect.objectContaining({ path: '/api/v1/auth/browser' }));
  await expect(controller.browserRestore({ refreshToken: token }, req, res)).rejects.toMatchObject({ status: 400 });
});

it('does not revoke or clear a newer cookie when an older tab logs out late', async () => {
  const auth = { logout: jest.fn() };
  const controller = new AuthController(auth as any);
  const res = response();
  await controller.browserLogout({ sessionId: '22222222-2222-4222-8222-222222222222' },
    request({ cookie: 'minibank_refresh=' + token }), res);
  expect(auth.logout).not.toHaveBeenCalled();
  expect(res.clearCookie).not.toHaveBeenCalled();
});
