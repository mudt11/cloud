import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { CreateUsers202612020900 } from '../../migrations/202612020900_create_users';
import { UserEntity } from '../user.entity';

export const AppDataSource = new DataSource({ type:'postgres', url:process.env.DATABASE_URL || 'postgresql://user_service:change_me@localhost:5432/user_db', entities:[UserEntity], migrations:[CreateUsers202612020900], synchronize:false });
