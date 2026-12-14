import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds a packed `note_ids` array column to `UserVocabularySource` (aligned by index with `word_ids`)
 * so Anki imports keep the representative Anki `noteId` per matched word for 1-click Leech Rescue updates.
 */
export class VocabularySourceNoteIds1794100000000 implements MigrationInterface {
  name = 'VocabularySourceNoteIds1794100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "UserVocabularySource"
        ADD COLUMN IF NOT EXISTS "note_ids" bigint[] NOT NULL DEFAULT '{}'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "UserVocabularySource"
        DROP COLUMN IF EXISTS "note_ids"
    `);
  }
}
