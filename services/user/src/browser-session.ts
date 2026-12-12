import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';

const cookieName = 'minibank_refresh';
const cookiePath = '/api/v1/auth/browser';
const tokenPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/;

export function requireBrowserRequest(req: Request) {
  const origin = req.get('origin');
  if (req.get('X-MiniBank-Session') !== 'browser'
      || req.get('sec-fetch-site') === 'cross-site'
      || (origin && origin !== (process.env.PUBLIC_ORIGIN || 'http://localhost:8080'))) {
    throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Nguồn yêu cầu phiên không hợp lệ.' });
  }
}

export function browserRefreshToken(req: Request): string {
  const values = (req.headers.cookie || '').split(';').map(value => value.trim())
    .filter(value => value.startsWith(cookieName + '='));
  const value = values.length === 1 ? values[0].slice(cookieName.length + 1) : '';
  if (!tokenPattern.test(value)) {
    throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Phiên đăng nhập không còn hiệu lực.' });
  }
  return value;
}

export function browserLoginData<T extends { refreshToken: string }>(req: Request, res: Response, data: T) {
  res.setHeader('Cache-Control', 'no-store');
  res.cookie(cookieName, data.refreshToken, {
    httpOnly: true, secure: req.secure, sameSite: 'strict', path: cookiePath,
  });
  const { refreshToken: _refreshToken, ...publicData } = data;
  return publicData;
}

export function clearBrowserSession(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  res.clearCookie(cookieName, { httpOnly: true, secure: req.secure, sameSite: 'strict', path: cookiePath });
}
