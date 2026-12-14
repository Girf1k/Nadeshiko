import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CardHealthSync1794300000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "CardHealthState" (
        user_id integer REFERENCES "User"(id) ON DELETE CASCADE,
        profile text NOT NULL,
        section text NOT NULL,
        version integer NOT NULL DEFAULT 1,
        payload jsonb NOT NULL,
        PRIMARY KEY(user_id, profile, section)
      );
      CREATE TABLE "CardHealthRescue" (
        user_id integer REFERENCES "User"(id) ON DELETE CASCADE,
        profile text NOT NULL,
        note_id bigint NOT NULL,
        rescued_at bigint NOT NULL,
        headword text NOT NULL,
        undo jsonb,
        reverted boolean NOT NULL DEFAULT false,
        PRIMARY KEY(user_id, profile, note_id, rescued_at)
      );
      CREATE INDEX card_health_expiring ON "CardHealthRescue"(rescued_at) WHERE undo IS NOT NULL
    `);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE "CardHealthRescue", "CardHealthState"');
  }
}
