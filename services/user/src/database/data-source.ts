import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { AddUserProfileFields1796601600000 } from '../../migrations/1796601600000_add_user_profile_fields';
import { AddUniqueUserIdentity1796688000000 } from '../../migrations/1796688000000_add_unique_user_identity';
import { AddLoginLockAndRecovery1796731200000 } from '../../migrations/1796731200000_add_login_lock_and_recovery';
import { CreateUsers1796202000000 } from '../../migrations/202612020900_create_users';
import { UserEntity } from '../user.entity';
import { LoginRecoveryRequestEntity } from '../login-recovery-request.entity';
import { AddTransferPin1796817600000 } from '../../migrations/1796817600000_add_transfer_pin';
import { AddAuthSessions1796904000000 } from '../../migrations/1796904000000_add_auth_sessions';
import { AuthSessionEntity } from '../auth-session.entity';

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL || 'postgresql://user_service:change_me@localhost:5432/user_db',
  entities: [UserEntity, LoginRecoveryRequestEntity, AuthSessionEntity],
  migrations: [CreateUsers1796202000000, AddUserProfileFields1796601600000, AddUniqueUserIdentity1796688000000, AddLoginLockAndRecovery1796731200000, AddTransferPin1796817600000, AddAuthSessions1796904000000],
  synchronize: false,
});
