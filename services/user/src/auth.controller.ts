import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, NotFoundException, Patch, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { SessionGuard } from './session.guard';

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
  @Get('users/me') @UseGuards(SessionGuard) async profile(@Req() req: Request) { this.limit(`user:${(req as any).user.sub}`,120);this.noQuery(req);const user = await this.auth.profile((req as any).user.sub); if (!user) throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy người dùng' }); return { data: user, requestId: (req as any).requestId }; }
  @Patch('users/me') @UseGuards(SessionGuard) async rename(@Body() body: unknown, @Req() req: Request) { this.limit(`user:${(req as any).user.sub}`,120);this.noQuery(req);try { const user = await this.auth.rename((req as any).user.sub, body); if (!user) throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy người dùng' }); return { data: user, requestId: (req as any).requestId }; } catch (e) { if (e instanceof TypeError) this.invalid(e); throw e; } }
}
