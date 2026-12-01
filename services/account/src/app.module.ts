import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HealthController } from './health.controller';
import { AccountController, InternalAccountController } from './account.controller';
import { AccountService } from './account.service';
import { AuthGuard, MachineGuard } from './auth.guard';
import { OutboxPublisher } from './outbox.publisher';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '.env.local'] }), TypeOrmModule.forRoot({ type: 'postgres', url: process.env.DATABASE_URL || 'postgresql://account_service:change_me@localhost:5432/account_db', entities: [], synchronize: false })],
  controllers: [HealthController,AccountController,InternalAccountController],
  providers: [AccountService,AuthGuard,MachineGuard,OutboxPublisher],
})
export class AppModule {}
