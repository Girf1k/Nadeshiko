import type { MigrationInterface, QueryRunner } from 'typeorm';

export class StudioDaily1794400000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`
      CREATE TABLE "StudioDaily" (
        user_id integer REFERENCES "User"(id) ON DELETE CASCADE,
        profile text NOT NULL DEFAULT '',
        kind text NOT NULL,
        day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
        metrics jsonb NOT NULL,
        PRIMARY KEY(user_id,profile,kind,day)
      );
      CREATE FUNCTION studio_vocabulary_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO "StudioDaily"(user_id,kind,metrics)
        VALUES(NEW.user_id,'words',jsonb_build_object('known',NEW.known_count,'learning',NEW.learning_count))
        ON CONFLICT(user_id,profile,kind,day) DO UPDATE SET metrics=excluded.metrics
        WHERE "StudioDaily".metrics IS DISTINCT FROM excluded.metrics;
        RETURN NEW;
      END $$;
      CREATE TRIGGER studio_vocabulary_daily AFTER INSERT OR UPDATE OF known_count,learning_count
        ON "UserVocabulary" FOR EACH ROW EXECUTE FUNCTION studio_vocabulary_snapshot();
      INSERT INTO "StudioDaily"(user_id,kind,metrics)
        SELECT user_id,'words',jsonb_build_object('known',known_count,'learning',learning_count) FROM "UserVocabulary";
    `);
  }

  async down(db: QueryRunner) {
    await db.query(`
      DROP TRIGGER studio_vocabulary_daily ON "UserVocabulary";
      DROP FUNCTION studio_vocabulary_snapshot();
      DROP TABLE "StudioDaily";
    `);
  }
}
