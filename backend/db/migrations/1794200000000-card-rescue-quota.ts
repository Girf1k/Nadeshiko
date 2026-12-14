import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CardRescueQuota1794200000000 implements MigrationInterface {
  name = 'CardRescueQuota1794200000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "CardRescueQuota" (
        user_id integer PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE,
        week_start date NOT NULL,
        claims jsonb NOT NULL DEFAULT '{}'
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "CardRescueQuota"');
  }
}
