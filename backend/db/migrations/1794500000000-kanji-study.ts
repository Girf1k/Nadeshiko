import type { MigrationInterface, QueryRunner } from 'typeorm';
export class KanjiStudy1794500000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`CREATE TABLE "KanjiStudy"(
 user_id integer REFERENCES "User"(id) ON DELETE CASCADE,
 profile text NOT NULL,
 version integer NOT NULL DEFAULT 0,
 archive jsonb,
 appearance jsonb,
 synced_at timestamptz,
 PRIMARY KEY(user_id,profile))`);
  }
  async down(db: QueryRunner) {
    await db.query('DROP TABLE "KanjiStudy"');
  }
}
