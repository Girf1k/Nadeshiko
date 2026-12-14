import type { MigrationInterface, QueryRunner } from 'typeorm';

export class RetireDashboard1794600000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // Kanji still needs StudioDaily. Stop vocabulary snapshots without deleting existing history.
    await db.query('DROP TRIGGER studio_vocabulary_daily ON "UserVocabulary"');
  }

  async down(db: QueryRunner) {
    await db.query(`CREATE TRIGGER studio_vocabulary_daily AFTER INSERT OR UPDATE OF known_count,learning_count
      ON "UserVocabulary" FOR EACH ROW EXECUTE FUNCTION studio_vocabulary_snapshot()`);
  }
}
