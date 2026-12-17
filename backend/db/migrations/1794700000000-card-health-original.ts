import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CardHealthOriginal1794700000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // The fields a note had before its first rescue, kept so the reader can always go back to them.
    await db.query(`
      CREATE TABLE "CardHealthOriginal" (
        user_id integer REFERENCES "User"(id) ON DELETE CASCADE,
        profile text NOT NULL,
        note_id bigint NOT NULL,
        captured_at bigint NOT NULL,
        fields jsonb NOT NULL,
        PRIMARY KEY(user_id, profile, note_id)
      )
    `);
    // Undo records younger than seven days still hold what the first rescue replaced.
    await db.query(`
      INSERT INTO "CardHealthOriginal"(user_id, profile, note_id, captured_at, fields)
      SELECT DISTINCT ON (user_id, profile, note_id) user_id, profile, note_id, rescued_at, undo->'previousFields'
      FROM "CardHealthRescue"
      WHERE jsonb_typeof(undo->'previousFields') = 'object'
      ORDER BY user_id, profile, note_id, rescued_at
    `);
  }

  async down(db: QueryRunner) {
    await db.query('DROP TABLE "CardHealthOriginal"');
  }
}
