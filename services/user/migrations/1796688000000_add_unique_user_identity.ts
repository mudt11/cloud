import { MigrationInterface, QueryRunner } from 'typeorm';

// Match existing Vietnamese phone numbers whether they were stored with 0 or +84.
const phoneKey = `NULLIF(regexp_replace(
  regexp_replace(profile_details->>'phoneNumber', '[[:space:].-]', '', 'g'),
  '^([+]84|0)', ''
), '')`;

export class AddUniqueUserIdentity1796688000000 implements MigrationInterface {
  name = 'AddUniqueUserIdentity1796688000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const [{ has_duplicates: hasDuplicates }] = await queryRunner.query(`
      SELECT EXISTS (
        SELECT 1 FROM users
        WHERE ${phoneKey} IS NOT NULL
        GROUP BY ${phoneKey}
        HAVING count(*) > 1
      ) AS has_duplicates
    `);
    if (hasDuplicates) throw new Error('Resolve duplicate phone numbers in users before applying this migration');

    await queryRunner.query('ALTER TABLE users ADD COLUMN identity_fingerprint varchar(64)');
    await queryRunner.query(`CREATE UNIQUE INDEX users_phone_number_uidx ON users ((${phoneKey}))`);
    await queryRunner.query('CREATE UNIQUE INDEX users_identity_fingerprint_uidx ON users (identity_fingerprint)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX users_phone_number_uidx');
    await queryRunner.query('DROP INDEX users_identity_fingerprint_uidx');
    await queryRunner.query('ALTER TABLE users DROP COLUMN identity_fingerprint');
  }
}
