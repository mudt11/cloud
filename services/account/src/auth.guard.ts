import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

@Injectable()
export class AuthGuard implements CanActivate {
  private jwks = createRemoteJWKSet(new URL(process.env.JWT_JWKS_URL || 'http://localhost:3001/api/v1/auth/jwks'), { cacheMaxAge: 300_000 });
  async canActivate(ctx:ExecutionContext){const req=ctx.switchToHttp().getRequest();const h=req.headers.authorization;if(typeof h!=='string'||!h.startsWith('Bearer '))throw new UnauthorizedException({code:'UNAUTHENTICATED',message:'Cần Bearer token'});try{const {payload}=await jwtVerify(h.slice(7),this.jwks,{issuer:'mini-bank-user',audience:'mini-bank-api',algorithms:['RS256'],clockTolerance:30});if(!payload.sub||!['CUSTOMER','ADMIN'].includes(String(payload.role)))throw new Error('claims');req.user={sub:payload.sub,role:payload.role,name:payload.name};return true}catch(e:any){if(e?.name==='JWKSTimeout'||e?.name==='JWKSInvalid'||e?.code==='ECONNREFUSED'||e?.cause?.code==='ECONNREFUSED'||e?.message?.includes('fetch failed'))throw new ServiceUnavailableException({code:'SERVICE_UNAVAILABLE',message:'Không thể nạp khóa xác thực từ User Service'});throw new UnauthorizedException({code:'UNAUTHENTICATED',message:'Access token không hợp lệ hoặc đã hết hạn'})}}
}

@Injectable()
export class MachineGuard implements CanActivate {
  canActivate(ctx:ExecutionContext){const req=ctx.switchToHttp().getRequest();const name=String(req.headers['x-service-name']||'');const actual=String(req.headers['x-service-key']||'');const expected=process.env.ACCOUNT_SERVICE_KEY||process.env.TRANSACTION_SERVICE_KEY||'';const a=Buffer.from(actual),b=Buffer.from(expected);const valid=Boolean(expected)&&a.length===b.length&&timingSafeEqual(a,b);if(name!=='transaction'||!valid)throw new UnauthorizedException({code:'UNAUTHENTICATED',message:'Thông tin dịch vụ không hợp lệ'});return true}
}

export const requireRole=(req:any,role:string)=>{if(req.user?.role!==role)throw new ForbiddenException({code:'FORBIDDEN',message:'Vai trò của bạn không có quyền thực hiện thao tác này'})};
