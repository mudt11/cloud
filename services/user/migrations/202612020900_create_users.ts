import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUsers1796202000000 implements MigrationInterface {
  name = 'CreateUsers1796202000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await queryRunner.query(`CREATE TABLE users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email_normalized varchar(254) NOT NULL UNIQUE,
      password_hash text NOT NULL,
      display_name varchar(100) NOT NULL,
      role varchar(20) NOT NULL DEFAULT 'CUSTOMER' CHECK (role IN ('CUSTOMER','ADMIN')),
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
  }
  async down(queryRunner: QueryRunner): Promise<void> { await queryRunner.query('DROP TABLE users'); }
}
