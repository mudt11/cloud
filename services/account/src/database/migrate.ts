import { Client } from 'pg';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

async function main(){const c=new Client({connectionString:process.env.DATABASE_URL||'postgresql://account_service:change_me@localhost:5432/account_db'});await c.connect();try{await c.query('CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');const name='202612020900_create_account_core.sql',done=await c.query('SELECT 1 FROM schema_migrations WHERE name=$1',[name]);if(!done.rowCount){const sql=await readFile(resolve(__dirname,'../../migrations',name),'utf8');await c.query('BEGIN');try{await c.query(sql);await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}}}finally{await c.end()}}
void main().catch(e=>{console.error('Account migration failed:',e.message);process.exitCode=1});
