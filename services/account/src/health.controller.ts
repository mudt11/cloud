import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DataSource) {}
  @Get('live') live() { return { service: 'account', status: 'LIVE', version: process.env.APP_VERSION || 'dev', checkedAt: new Date().toISOString() }; }
  @Get('ready') async ready() {
    try { await this.db.query("SELECT 1 FROM accounts LIMIT 0"); return { service: 'account', status: 'READY', checkedAt: new Date().toISOString() }; }
    catch { throw new HttpException({ service: 'account', status: 'NOT_READY' }, HttpStatus.SERVICE_UNAVAILABLE); }
  }
}
