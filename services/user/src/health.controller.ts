import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthService } from './auth.service';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DataSource, private readonly auth:AuthService) {}
  @Get('live') live() { return { service: 'user', status: 'LIVE', version: process.env.APP_VERSION || 'dev', checkedAt: new Date().toISOString() }; }
  @Get('ready') async ready() {
    try { await this.db.query("SELECT 1 FROM users LIMIT 0"); if(!this.auth.isSigningKeyReady())throw new Error('JWT key missing'); return { service: 'user', status: 'READY', checkedAt: new Date().toISOString() }; }
    catch { throw new HttpException({ service: 'user', status: 'NOT_READY' }, HttpStatus.SERVICE_UNAVAILABLE); }
  }
}
