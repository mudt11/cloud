import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createLocalJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { Request } from 'express';
import { AuthService } from './auth.service';

export type SessionRequest = Request & {
  user: { sub: string; role: 'CUSTOMER' | 'ADMIN'; sv: number; sid: string };
  requestId: string;
};

const userIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

@Injectable()
export class SessionGuard implements CanActivate {
  private keys?: ReturnType<typeof createLocalJWKSet>;

  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<SessionRequest>();
    const auth = req.headers.authorization;
    const unavailable = () => new ServiceUnavailableException({ code: 'SERVICE_UNAVAILABLE', message: 'Không thể kiểm tra phiên đăng nhập' });
    const unauthenticated = () => new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hiệu lực' });
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) throw unauthenticated();
    this.keys ??= createLocalJWKSet(this.authService.jwks());
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(auth.slice(7), this.keys, {
        algorithms: ['RS256'], issuer: 'mini-bank-user', audience: 'mini-bank-api', clockTolerance: 30,
        requiredClaims: ['exp', 'sub'],
      }));
    } catch {
      throw unauthenticated();
    }
    const { sub, role, sid } = payload;
    // Tokens issued before the login-lock migration belong to the initial session version.
    const sv = payload.sv === undefined ? 0 : payload.sv;
    if (!sub || !userIdPattern.test(sub) || typeof sid !== 'string' || !userIdPattern.test(sid)
        || (role !== 'CUSTOMER' && role !== 'ADMIN')
        || typeof sv !== 'number' || !Number.isInteger(sv) || sv < 0 || sv > 2_147_483_647) {
      throw unauthenticated();
    }

    const active = await this.authService.sessionIsActive(sub, role, sv, sid).catch(() => { throw unavailable(); });
    if (!active) throw unauthenticated();
    req.user = { sub, role, sv, sid };
    return true;
  }
}
