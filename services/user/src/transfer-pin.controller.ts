import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, Post, Req, UseGuards } from '@nestjs/common';
import { SessionGuard, type SessionRequest } from './session.guard';
import { TransferPinService } from './transfer-pin.service';

@Controller('users/me/transfer-pin')
@UseGuards(SessionGuard)
export class TransferPinController {
  private readonly counters = new Map<string, { until: number; count: number }>();
  constructor(private readonly pins: TransferPinService) {}

  @Get()
  status(@Req() req: SessionRequest) {
    return this.run(req, undefined, [], () => this.pins.status(req.user));
  }

  @Post('setup')
  @HttpCode(200)
  setup(@Req() req: SessionRequest, @Body() body: unknown) {
    return this.run(req, body, ['currentPassword', 'pin'], (input) => this.pins.setup(req.user, input.currentPassword, input.pin));
  }

  @Post('change')
  @HttpCode(200)
  change(@Req() req: SessionRequest, @Body() body: unknown) {
    return this.run(req, body, ['currentPassword', 'currentPin', 'newPin'], (input) =>
      this.pins.change(req.user, input.currentPassword, input.currentPin, input.newPin));
  }

  @Post('authorize')
  @HttpCode(200)
  authorize(@Req() req: SessionRequest, @Body() body: unknown) {
    return this.run(req, body, ['idempotencyKey', 'requestHash'], (input) =>
      this.pins.authorize(req.user, input.idempotencyKey, input.requestHash, input.pin), ['pin']);
  }

  @Post('reset/send-otp')
  @HttpCode(200)
  sendOtp(@Req() req: SessionRequest, @Body() body: unknown) {
    return this.run(req, body, ['currentPassword', 'channel'], (input) => this.pins.sendResetOtp(req.user, input.currentPassword, input.channel));
  }

  @Post('reset/verify-otp')
  @HttpCode(200)
  verifyOtp(@Req() req: SessionRequest, @Body() body: unknown) {
    return this.run(req, body, ['requestToken', 'otp'], (input) => this.pins.verifyResetOtp(req.user, input.requestToken, input.otp));
  }

  @Post('reset/complete')
  @HttpCode(200)
  reset(@Req() req: SessionRequest, @Body() body: unknown) {
    return this.run(req, body, ['requestToken', 'resetToken', 'newPin'], (input) =>
      this.pins.reset(req.user, input.requestToken, input.resetToken, input.newPin));
  }

  private async run<T>(
    req: SessionRequest, body: unknown, required: string[],
    execute: (input: Record<string, unknown>) => Promise<T>, optional: string[] = [],
  ) {
    const now = Date.now();
    for (const [key, value] of this.counters) if (value.until <= now) this.counters.delete(key);
    const key = req.user.sub;
    const counter = this.counters.get(key);
    if (!counter) this.counters.set(key, { until: now + 60_000, count: 1 });
    else if (++counter.count > 60) throw new HttpException({ code: 'RATE_LIMITED', message: 'Vui lòng thử lại sau một phút.' }, 429);
    try {
      if (Object.keys(req.query ?? {}).length) throw new TypeError('query');
      const input = (body ?? {}) as Record<string, unknown>;
      if (typeof input !== 'object' || Array.isArray(input) || required.some((key) => !Object.hasOwn(input, key))
          || Object.keys(input).some((key) => !required.includes(key) && !optional.includes(key))) throw new TypeError('body');
      return { data: await execute(input), requestId: req.requestId };
    } catch (error) {
      if (error instanceof TypeError) throw new BadRequestException({
        code: 'VALIDATION_ERROR', message: 'Dữ liệu PIN không hợp lệ.',
        details: [{ field: error.message, code: 'INVALID_VALUE', message: 'Kiểm tra lại giá trị trường.' }],
      });
      throw error;
    }
  }
}
