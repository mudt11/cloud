import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UserEntity } from './user.entity';
import { SessionGuard } from './session.guard';
import { HealthController } from './health.controller';
import { LoginRecoveryController } from './login-recovery.controller';
import { LoginRecoveryRequestEntity } from './login-recovery-request.entity';
import { LoginRecoveryService } from './login-recovery.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '.env.local'] }),
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: process.env.DATABASE_URL || 'postgresql://user_service:change_me@localhost:5432/user_db',
      entities: [UserEntity, LoginRecoveryRequestEntity],
      synchronize: false,
    }),
    TypeOrmModule.forFeature([UserEntity]),
  ],
  controllers: [AuthController, HealthController, LoginRecoveryController],
  providers: [AuthService, SessionGuard, LoginRecoveryService],
})
export class AppModule {}
