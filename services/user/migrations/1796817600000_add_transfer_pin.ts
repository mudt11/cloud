import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTransferPin1796817600000 implements MigrationInterface {
  name = 'AddTransferPin1796817600000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE users
        ADD COLUMN transfer_pin_hash text,
        ADD COLUMN transfer_pin_failures integer NOT NULL DEFAULT 0 CHECK (transfer_pin_failures BETWEEN 0 AND 5),
        ADD COLUMN transfer_pin_locked_at timestamptz,
        ADD COLUMN transfer_pin_version integer NOT NULL DEFAULT 0
    `);
    await runner.query(`
      CREATE TABLE transfer_pin_authorizations (
        user_id uuid NOT NULL REFERENCES users(id),
        idempotency_key uuid NOT NULL,
        request_hash varchar(64) NOT NULL,
        pin_version integer NOT NULL,
        session_version integer NOT NULL,
        expires_at timestamptz NOT NULL,
        PRIMARY KEY (user_id, idempotency_key)
      )
    `);
    await runner.query(`
      CREATE TABLE transfer_pin_resets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id),
        session_version integer NOT NULL,
        pin_version integer NOT NULL,
        request_digest varchar(64) NOT NULL UNIQUE,
        otp_digest varchar(64),
        otp_expires_at timestamptz NOT NULL,
        attempts integer NOT NULL DEFAULT 0,
        reset_digest varchar(64),
        reset_expires_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        completed_at timestamptz
      )
    `);
    await runner.query('CREATE INDEX transfer_pin_resets_user_idx ON transfer_pin_resets (user_id, created_at)');
  }

  async down(): Promise<void> {
    throw new Error('Transfer PIN security records require explicit handling before rollback');
  }
}
