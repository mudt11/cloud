import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly jwksUrl = new URL(process.env.JWT_JWKS_URL || 'http://localhost:3001/api/v1/auth/jwks');
  private readonly jwks = createRemoteJWKSet(this.jwksUrl, { cacheMaxAge: 300_000 });

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const authorization = req.headers.authorization;
    const invalid = () => new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hiệu lực' });
    const unavailable = () => new ServiceUnavailableException({ code: 'SERVICE_UNAVAILABLE', message: 'Không thể xác thực phiên với User Service' });
    if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) throw invalid();

    const { payload } = await jwtVerify(authorization.slice(7), this.jwks, {
      issuer: 'mini-bank-user', audience: 'mini-bank-api', algorithms: ['RS256'], clockTolerance: 30,
    }).catch((error) => {
      if (['JWKSTimeout', 'JWKSInvalid'].includes(error?.name)
          || error?.code === 'ECONNREFUSED' || error?.cause?.code === 'ECONNREFUSED'
          || error?.message?.includes('fetch failed')) throw unavailable();
      throw invalid();
    });
    if (!payload.sub || (payload.role !== 'CUSTOMER' && payload.role !== 'ADMIN')) throw invalid();

    const response = await fetch(new URL('./session/check', this.jwksUrl), {
      headers: { authorization }, signal: AbortSignal.timeout(2_000), redirect: 'error', cache: 'no-store',
    }).catch(() => { throw unavailable(); });
    if (response.status === 401) throw invalid();
    if (response.status !== 204) throw unavailable();

    req.user = { sub: payload.sub, role: payload.role, name: payload.name };
    return true;
  }
}

@Injectable()
export class MachineGuard implements CanActivate {
  canActivate(ctx:ExecutionContext){const req=ctx.switchToHttp().getRequest();const name=String(req.headers['x-service-name']||'');const actual=String(req.headers['x-service-key']||'');const expected=process.env.ACCOUNT_SERVICE_KEY||process.env.TRANSACTION_SERVICE_KEY||'';const a=Buffer.from(actual),b=Buffer.from(expected);const valid=Boolean(expected)&&a.length===b.length&&timingSafeEqual(a,b);if(name!=='transaction'||!valid)throw new UnauthorizedException({code:'UNAUTHENTICATED',message:'Thông tin dịch vụ không hợp lệ'});return true}
}

export const requireRole=(req:any,role:string)=>{if(req.user?.role!==role)throw new ForbiddenException({code:'FORBIDDEN',message:'Vai trò của bạn không có quyền thực hiện thao tác này'})};
