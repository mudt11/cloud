import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAccountStatusNotifications1796724000000 implements MigrationInterface {
  name = 'AddAccountStatusNotifications1796724000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE notifications
        ALTER COLUMN transfer_id DROP NOT NULL,
        ALTER COLUMN direction DROP NOT NULL,
        ALTER COLUMN amount DROP NOT NULL,
        ADD COLUMN account_id uuid,
        ADD COLUMN account_number_last_four varchar(4),
        ADD COLUMN account_status varchar(20),
        ADD COLUMN reason varchar(500),
        ADD CONSTRAINT chk_notifications_payload CHECK (
          (type = 'TRANSFER_SUCCEEDED'
            AND transfer_id IS NOT NULL AND direction IS NOT NULL AND amount IS NOT NULL
            AND account_id IS NULL AND account_number_last_four IS NULL
            AND account_status IS NULL AND reason IS NULL)
          OR
          (type = 'ACCOUNT_STATUS_CHANGED'
            AND transfer_id IS NULL AND direction IS NULL AND amount IS NULL
            AND account_id IS NOT NULL
            AND account_number_last_four IS NOT NULL AND account_number_last_four ~ '^[0-9]{4}$'
            AND account_status IS NOT NULL AND account_status IN ('ACTIVE', 'FROZEN')
            AND reason IS NOT NULL AND char_length(btrim(reason)) BETWEEN 5 AND 500)
        )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [{ has_status_notifications: hasStatusNotifications }] = await queryRunner.query(`
      SELECT EXISTS (
        SELECT 1 FROM notifications WHERE type = 'ACCOUNT_STATUS_CHANGED'
      ) AS has_status_notifications
    `);
    if (hasStatusNotifications) throw new Error('Account status notifications must be preserved before reverting this migration');

    await queryRunner.query(`
      ALTER TABLE notifications
        DROP CONSTRAINT chk_notifications_payload,
        DROP COLUMN account_id,
        DROP COLUMN account_number_last_four,
        DROP COLUMN account_status,
        DROP COLUMN reason,
        ALTER COLUMN transfer_id SET NOT NULL,
        ALTER COLUMN direction SET NOT NULL,
        ALTER COLUMN amount SET NOT NULL
    `);
  }
}
