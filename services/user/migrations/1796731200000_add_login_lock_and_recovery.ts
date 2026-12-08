import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLoginLockAndRecovery1796731200000 implements MigrationInterface {
  name = 'AddLoginLockAndRecovery1796731200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users ADD COLUMN login_locked_at timestamptz,
        ADD COLUMN session_version integer NOT NULL DEFAULT 0 CHECK (session_version >= 0)
    `);
    await queryRunner.query(`
      CREATE TABLE login_recovery_requests (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id),
        session_version integer NOT NULL,
        request_digest varchar(64) NOT NULL UNIQUE,
        status varchar(12) NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','VERIFIED','COMPLETED')),
        created_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        reviewed_by uuid REFERENCES users(id),
        reviewed_at timestamptz,
        otp_digest varchar(64),
        otp_expires_at timestamptz,
        otp_issued_at timestamptz,
        otp_attempts integer NOT NULL DEFAULT 0,
        otp_sends integer NOT NULL DEFAULT 0,
        reset_digest varchar(64),
        reset_expires_at timestamptz
      )
    `);
    await queryRunner.query('CREATE INDEX login_recovery_requests_queue_idx ON login_recovery_requests (status, created_at, id)');
    await queryRunner.query('CREATE INDEX login_recovery_requests_user_idx ON login_recovery_requests (user_id, session_version)');
  }

  async down(): Promise<void> {
    throw new Error('Reverting login security could restore revoked sessions or discard recovery audit records');
  }
}
