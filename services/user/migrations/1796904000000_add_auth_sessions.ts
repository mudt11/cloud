import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAuthSessions1796904000000 implements MigrationInterface {
  name = 'AddAuthSessions1796904000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE auth_sessions (
        id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users(id),
        session_version integer NOT NULL,
        refresh_digest varchar(64) NOT NULL,
        previous_refresh_digest varchar(64),
        previous_valid_until timestamptz,
        created_at timestamptz NOT NULL,
        last_activity_at timestamptz NOT NULL,
        idle_expires_at timestamptz NOT NULL,
        absolute_expires_at timestamptz NOT NULL,
        revoked_at timestamptz
      )
    `);
    await runner.query('CREATE INDEX auth_sessions_user_idx ON auth_sessions(user_id, session_version)');
  }

  async down(): Promise<void> {
    throw new Error('Session revocation records require explicit handling before rollback');
  }
}
