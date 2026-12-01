import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createPublicKey } from 'node:crypto';
import { jwtVerify } from 'jose';

@Injectable()
export class SessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const auth = req.headers.authorization;
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Cần Bearer token' });
    try {
      const keyText = process.env.JWT_PRIVATE_KEY;
      if (!keyText) throw new Error('key unavailable');
      const { payload } = await jwtVerify(auth.slice(7), createPublicKey(keyText.replace(/\\n/g, '\n')), { algorithms: ['RS256'], issuer: 'mini-bank-user', audience: 'mini-bank-api', clockTolerance: 30 });
      if (!payload.sub || !['CUSTOMER', 'ADMIN'].includes(String(payload.role))) throw new Error('claims');
      req.user = payload;
      return true;
    } catch { throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Access token không hợp lệ hoặc đã hết hạn' }); }
  }
}
