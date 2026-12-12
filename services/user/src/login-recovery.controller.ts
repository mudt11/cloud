import {
  BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException,
  Param, ParseUUIDPipe, Patch, Post, Req, UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { LoginRecoveryService } from './login-recovery.service';
import { SessionGuard, type SessionRequest } from './session.guard';

type RecoveryRequest = Request & { requestId: string };

function invalidInput(field: string) {
  return new BadRequestException({
    code: 'VALIDATION_ERROR', message: 'Dữ liệu yêu cầu không hợp lệ',
    details: [{ field, code: 'INVALID_VALUE', message: 'Giá trị trường không hợp lệ' }],
  });
}

@Controller('auth')
export class LoginRecoveryController {
  private readonly limits = new Map<string, { expiresAt: number; count: number }>();
  private nextPruneAt = 0;

  constructor(private readonly recovery: LoginRecoveryService) {}

  @Post('password-recovery/requests')
  startPassword(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'password-start', 10, input, ['email', 'phoneNumber', 'identityNumber'], body =>
      this.recovery.start({ email: body.email, phoneNumber: body.phoneNumber, identityNumber: body.identityNumber }, 'password'));
  }

  @Post('password-recovery/status')
  @HttpCode(200)
  passwordStatus(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'password-status', 60, input, ['requestToken'], ({ requestToken }) =>
      this.recovery.status(requestToken, 'password'));
  }

  @Post('password-recovery/send-otp')
  @HttpCode(200)
  sendPasswordOtp(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'password-send', 12, input, ['requestToken', 'channel'], ({ requestToken, channel }) => {
      if (channel !== 'EMAIL' && channel !== 'SMS') throw new TypeError('channel');
      return this.recovery.sendOtp(requestToken, channel, 'password');
    });
  }

  @Post('password-recovery/verify-otp')
  @HttpCode(200)
  verifyPasswordOtp(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'password-verify', 30, input, ['requestToken', 'otp'], ({ requestToken, otp }) =>
      this.recovery.verifyOtp(requestToken, otp, 'password'));
  }

  @Post('password-recovery/reset-password')
  @HttpCode(200)
  resetForgottenPassword(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'password-reset', 12, input, ['requestToken', 'resetToken', 'newPassword'], ({ requestToken, resetToken, newPassword }) =>
      this.recovery.resetPassword(requestToken, resetToken, newPassword, 'password'));
  }

  @Post('recovery/requests')
  start(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'start', 10, input, ['email', 'phoneNumber', 'identityNumber'], (body) =>
      this.recovery.start({ email: body.email, phoneNumber: body.phoneNumber, identityNumber: body.identityNumber }));
  }

  @Post('recovery/status')
  @HttpCode(200)
  status(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'status', 60, input, ['requestToken'], ({ requestToken }) => this.recovery.status(requestToken));
  }

  @Post('recovery/send-otp')
  @HttpCode(200)
  sendOtp(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'send', 12, input, ['requestToken', 'channel'], ({ requestToken, channel }) => {
      if (channel !== 'EMAIL' && channel !== 'SMS') throw new TypeError('channel');
      return this.recovery.sendOtp(requestToken, channel);
    });
  }

  @Post('recovery/verify-otp')
  @HttpCode(200)
  verifyOtp(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'verify', 30, input, ['requestToken', 'otp'], ({ requestToken, otp }) =>
      this.recovery.verifyOtp(requestToken, otp));
  }

  @Post('recovery/reset-password')
  @HttpCode(200)
  resetPassword(@Body() input: unknown, @Req() req: RecoveryRequest) {
    return this.run(req, 'reset', 12, input, ['requestToken', 'resetToken', 'newPassword'], ({ requestToken, resetToken, newPassword }) =>
      this.recovery.resetPassword(requestToken, resetToken, newPassword));
  }

  @Get('admin/recovery-requests')
  @UseGuards(SessionGuard)
  async listPending(@Req() req: SessionRequest) {
    this.requireAdmin(req);
    return { data: await this.recovery.listPending(), requestId: req.requestId };
  }

  @Patch('admin/recovery-requests/:id')
  @UseGuards(SessionGuard)
  review(@Param('id', new ParseUUIDPipe()) id: string, @Body() input: unknown, @Req() req: SessionRequest) {
    this.requireAdmin(req);
    return this.run(req, 'admin:' + req.user.sub, 60, input, ['decision'], ({ decision }) => {
      if (decision !== 'APPROVED' && decision !== 'REJECTED') throw new TypeError('decision');
      return this.recovery.review(id, req.user.sub, decision);
    });
  }

  @Get('admin/recovery-requests/:id')
  @UseGuards(SessionGuard)
  async detail(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: SessionRequest) {
    this.requireAdmin(req);
    return { data: await this.recovery.adminDetail(id), requestId: req.requestId };
  }

  private requireAdmin(req: SessionRequest) {
    if (req.user.role !== 'ADMIN') throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Chức năng này dành cho quản trị viên' });
  }

  private async run<T>(
    req: RecoveryRequest, action: string, max: number, input: unknown, fields: string[],
    execute: (body: Record<string, unknown>) => Promise<T>,
  ) {
    const key = action + ':' + req.ip;
    const now = Date.now();
    if (now >= this.nextPruneAt) {
      for (const [address, limit] of this.limits) {
        if (limit.expiresAt <= now) this.limits.delete(address);
      }
      this.nextPruneAt = now + 60_000;
    }
    const limit = this.limits.get(key);
    if (!limit || limit.expiresAt <= now) this.limits.set(key, { expiresAt: now + 60_000, count: 1 });
    else if (limit.count >= max) throw new HttpException({ code: 'RATE_LIMITED', message: 'Vui lòng chờ một phút rồi thử lại.' }, 429);
    else limit.count++;

    if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalidInput('body');
    const body = input as Record<string, unknown>;
    if (Object.keys(body).length !== fields.length || fields.some((field) => !Object.hasOwn(body, field))) throw invalidInput('body');
    try {
      return { data: await execute(body), requestId: req.requestId };
    } catch (error) {
      if (error instanceof TypeError && fields.includes(error.message)) throw invalidInput(error.message);
      throw error;
    }
  }
}
