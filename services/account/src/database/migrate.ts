import { Client } from 'pg';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const migrationNames = [
  '202612020900_create_account_core.sql',
  '202612080900_allow_account_status_events.sql',
];

const coreTables = ['accounts', 'posting_requests', 'ledger_entries', 'demo_fundings', 'account_audit', 'outbox'];
const coreConstraints = [
  'accounts_user_id_currency_key',
  'ledger_entries_operation_id_account_id_kind_key',
  'account_audit_account_id_fkey',
  'outbox_type_check',
];
const coreTriggers = [
  'ledger_entries_append_only',
  'posting_requests_immutable',
  'demo_fundings_immutable',
  'account_audit_append_only',
];

async function hasLegacyCoreSchema(client: Client) {
  const { rows: [schema] } = await client.query<{ tables: number; constraints: number; triggers: number }>(
    `SELECT
      (SELECT count(*)::int FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND table_name = ANY($1)) AS tables,
      (SELECT count(*)::int FROM pg_constraint
        WHERE connamespace = to_regnamespace(current_schema()) AND conname = ANY($2)) AS constraints,
      (SELECT count(*)::int FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relnamespace = to_regnamespace(current_schema()) AND NOT t.tgisinternal AND t.tgname = ANY($3)) AS triggers`,
    [coreTables, coreConstraints, coreTriggers],
  );
  if (!schema.tables) return false;
  if (schema.tables !== coreTables.length || schema.constraints !== coreConstraints.length || schema.triggers !== coreTriggers.length) {
    throw new Error('Existing Account tables do not match the core schema. Check the database before running migrations.');
  }
  return true;
}

async function main() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL || 'postgresql://account_service:change_me@localhost:5432/account_db',
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('minibank:account:migrations'))");
      await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
      const applied = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
      const appliedNames = new Set(applied.rows.map(({ name }) => name));
      const coreMigration = migrationNames[0];
      if (!appliedNames.has(coreMigration) && await hasLegacyCoreSchema(client)) {
        // Older local databases were created from the core SQL before migrations were recorded.
        await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [coreMigration]);
        appliedNames.add(coreMigration);
      }
      for (const name of migrationNames) {
        if (appliedNames.has(name)) continue;
        const sql = await readFile(resolve(__dirname, '../../migrations', name), 'utf8');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [name]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    await client.end();
  }
}
void main().catch(e=>{console.error('Account migration failed:',e.message);process.exitCode=1});
