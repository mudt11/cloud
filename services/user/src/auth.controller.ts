import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, NotFoundException, Patch, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { SessionGuard, type SessionRequest } from './session.guard';
import { browserLoginData, browserRefreshToken, clearBrowserSession, requireBrowserRequest } from './browser-session';

@Controller()
export class AuthController {
  private static readonly counters = new Map<string,{start:number,count:number}>();
  constructor(private readonly auth: AuthService) {}
  private limit(key:string,max:number){const now=Date.now(),entry=AuthController.counters.get(key);if(!entry||now-entry.start>=60_000){AuthController.counters.set(key,{start:now,count:1});return}if(entry.count>=max)throw new HttpException({code:'RATE_LIMITED',message:'Vượt quá giới hạn tần suất yêu cầu'},429);entry.count++}
  private noQuery(req:Request){const key=Object.keys(req.query)[0];if(key)throw new BadRequestException({code:'VALIDATION_ERROR',message:'Endpoint không nhận query',details:[{field:`query.${key}`,code:'UNKNOWN_FIELD',message:'Query không được hỗ trợ'}]})}
  private invalid(e: TypeError): never { throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Dữ liệu yêu cầu không hợp lệ', details: [{ field: e.message, code: 'INVALID_VALUE', message: 'Giá trị trường không hợp lệ' }] }); }
  @Post('auth/register') async register(@Body() body: unknown, @Req() req: Request) { this.noQuery(req);this.limit(`register:${req.ip}`,10);try { return { data: await this.auth.register(body), requestId: (req as any).requestId }; } catch (e) { if (e instanceof TypeError) this.invalid(e); throw e; } }
  @Post('auth/login') @HttpCode(200) async login(@Body() body: unknown, @Req() req: Request) { this.noQuery(req);const b=body as any, email=typeof b?.email==='string'?b.email.trim().toLowerCase():'invalid',key=`login-user:${req.ip}:${email}`,failed=AuthController.counters.get(key);this.limit(`login-ip:${req.ip}`,30);if(failed&&Date.now()-failed.start<60_000&&failed.count>=5)throw new HttpException({code:'RATE_LIMITED',message:'Vượt quá giới hạn tần suất yêu cầu'},429);try { const data=await this.auth.login(body);AuthController.counters.delete(key);return { data, requestId: (req as any).requestId }; } catch (e) { if(e instanceof UnauthorizedException){if(failed&&Date.now()-failed.start<60_000)failed.count++;else AuthController.counters.set(key,{start:Date.now(),count:1})}if (e instanceof TypeError) this.invalid(e); throw e; } }
  @Get('auth/jwks') jwks(@Req() req:Request,@Res({ passthrough: true }) res: Response) { this.noQuery(req);res.setHeader('Cache-Control', 'public, max-age=300'); return this.auth.jwks(); }

  @Get('auth/session/check')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  checkSession() {}

  @Post('auth/browser/login')
  @HttpCode(200)
  async browserLogin(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    requireBrowserRequest(req);
    const result = await this.login(body, req);
    try {
      await this.auth.logout({ refreshToken: browserRefreshToken(req) });
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
    }
    return { ...result, data: browserLoginData(req, res, result.data) };
  }

  @Post('auth/browser/restore')
  @HttpCode(200)
  async browserRestore(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    requireBrowserRequest(req);
    this.noQuery(req);
    this.limit('restore:' + req.ip, 120);
    this.browserBody(body, []);
    const data = await this.auth.restoreLogin(browserRefreshToken(req));
    return { data: browserLoginData(req, res, data), requestId: (req as SessionRequest).requestId };
  }

  @Post('auth/browser/refresh')
  @HttpCode(200)
  async browserRefresh(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    requireBrowserRequest(req);
    const input = this.browserBody(body, ['activityAgeMs']);
    const result = await this.refresh({ refreshToken: browserRefreshToken(req), activityAgeMs: input.activityAgeMs }, req);
    return { ...result, data: browserLoginData(req, res, result.data) };
  }

  @Post('auth/browser/logout')
  @HttpCode(200)
  async browserLogout(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    requireBrowserRequest(req);
    this.noQuery(req);
    this.limit('logout:' + req.ip, 120);
    const input = this.browserBody(body, ['sessionId']);
    if (typeof input.sessionId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(input.sessionId)) {
      this.invalid(new TypeError('sessionId'));
    }
    try {
      const refreshToken = browserRefreshToken(req);
      // A delayed logout from an old tab must not revoke/clear a newer login's cookie.
      if (!refreshToken.startsWith(input.sessionId + '.')) {
        return { data: { loggedOut: true }, requestId: (req as SessionRequest).requestId };
      }
      await this.auth.logout({ refreshToken });
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
    }
    clearBrowserSession(req, res);
    return { data: { loggedOut: true }, requestId: (req as SessionRequest).requestId };
  }

  private browserBody(body: unknown, fields: string[]) {
    if (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length !== fields.length || fields.some(field => !Object.hasOwn(body, field))) {
      this.invalid(new TypeError('body'));
    }
    return body as Record<string, unknown>;
  }

  @Post('auth/refresh')
  @HttpCode(200)
  async refresh(@Body() body: unknown, @Req() req: Request) {
    this.noQuery(req);
    this.limit('refresh:' + req.ip, 120);
    try {
      return { data: await this.auth.refreshLogin(body), requestId: (req as SessionRequest).requestId };
    } catch (error) {
      if (error instanceof TypeError) this.invalid(error);
      throw error;
    }
  }

  @Post('auth/logout')
  @HttpCode(200)
  async logout(@Body() body: unknown, @Req() req: Request) {
    this.noQuery(req);
    this.limit('logout:' + req.ip, 120);
    try {
      return { data: await this.auth.logout(body), requestId: (req as SessionRequest).requestId };
    } catch (error) {
      if (error instanceof TypeError) this.invalid(error);
      throw error;
    }
  }

  @Post('auth/admin/login-status')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async adminLoginStatuses(@Body() body: unknown, @Req() req: SessionRequest) {
    if (req.user.role !== 'ADMIN') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Chức năng này dành cho quản trị viên' });
    }
    this.noQuery(req);
    this.limit('admin-status:' + req.user.sub, 120);
    try {
      return { data: await this.auth.adminLoginStatuses(body), requestId: req.requestId };
    } catch (error) {
      if (error instanceof TypeError) this.invalid(error);
      throw error;
    }
  }

  @Post('users/me/login-lock')
  @HttpCode(200)
  @UseGuards(SessionGuard)
  async lockLogin(@Req() req: SessionRequest) {
    this.noQuery(req);
    if (req.user.role !== 'CUSTOMER') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Chức năng này dành cho khách hàng' });
    }
    return { data: await this.auth.lockLogin(req.user.sub, req.user.sv), requestId: req.requestId };
  }
  @Get('users/me') @UseGuards(SessionGuard) async profile(@Req() req: Request) { this.limit(`user:${(req as any).user.sub}`,120);this.noQuery(req);const user = await this.auth.profile((req as any).user.sub); if (!user) throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy người dùng' }); return { data: user, requestId: (req as any).requestId }; }
  @Patch('users/me') @UseGuards(SessionGuard) async rename(@Body() body: unknown, @Req() req: Request) { this.limit(`user:${(req as any).user.sub}`,120);this.noQuery(req);try { const user = await this.auth.rename((req as any).user.sub, body); if (!user) throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy người dùng' }); return { data: user, requestId: (req as any).requestId }; } catch (e) { if (e instanceof TypeError) this.invalid(e); throw e; } }

  @Patch('users/me/account-information')
  @UseGuards(SessionGuard)
  async updateAccountInformation(@Body() body: unknown, @Req() req: SessionRequest) {
    return this.updateProfile(req, () => this.auth.updateAccountInformation(req.user.sub, body));
  }

  @Patch('users/me/personalization')
  @UseGuards(SessionGuard)
  async updatePersonalization(@Body() body: unknown, @Req() req: SessionRequest) {
    return this.updateProfile(req, () => this.auth.updatePersonalization(req.user.sub, body));
  }

  @Patch('users/me/password')
  @UseGuards(SessionGuard)
  async changePassword(@Body() body: unknown, @Req() req: SessionRequest) {
    this.noQuery(req);
    this.limit(`password-change:${req.user.sub}`, 5);
    try {
      const updated = await this.auth.changePassword(req.user.sub, body);
      if (!updated) throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy người dùng' });
      return { data: { updated }, requestId: req.requestId };
    } catch (error) {
      if (error instanceof TypeError) this.invalid(error);
      throw error;
    }
  }

  private async updateProfile(req: SessionRequest, update: () => ReturnType<AuthService['profile']>) {
    this.limit(`user:${req.user.sub}`, 120);
    this.noQuery(req);
    try {
      const user = await update();
      if (!user) throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy người dùng' });
      return { data: user, requestId: req.requestId };
    } catch (error) {
      if (error instanceof TypeError) this.invalid(error);
      throw error;
    }
  }
}
