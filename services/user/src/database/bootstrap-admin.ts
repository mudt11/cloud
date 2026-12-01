import 'reflect-metadata';
import * as argon2 from 'argon2';
import { AppDataSource } from './data-source';
import { UserEntity } from '../user.entity';

async function main(){const email=(process.env.ADMIN_EMAIL||'').trim().toLowerCase(),password=process.env.ADMIN_PASSWORD||'',displayName=(process.env.ADMIN_DISPLAY_NAME||'Administrator').normalize('NFC').trim();if(!email||[...password].length<12)throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) are required');await AppDataSource.initialize();try{const repo=AppDataSource.getRepository(UserEntity);const existing=await repo.findOneBy({email});if(existing){if(existing.role!=='ADMIN')throw new Error('Configured admin email belongs to a non-admin user');console.log('ADMIN already exists');return}await repo.save(repo.create({email,displayName,role:'ADMIN',passwordHash:await argon2.hash(password,{type:argon2.argon2id})}));console.log('ADMIN created')}finally{await AppDataSource.destroy()}}
void main().catch(e=>{console.error(e.message);process.exitCode=1});
