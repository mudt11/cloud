import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserProfileFields1796601600000 implements MigrationInterface {
  name = 'AddUserProfileFields1796601600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE users
      ADD COLUMN preferred_name varchar(60),
      ADD COLUMN avatar_data_url text,
      ADD COLUMN profile_details jsonb`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE users
      DROP COLUMN profile_details,
      DROP COLUMN avatar_data_url,
      DROP COLUMN preferred_name`);
  }
}
