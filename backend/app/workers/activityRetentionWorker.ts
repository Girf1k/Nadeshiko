import { AppDataSource } from '@config/database';
import { PgBoss, Job } from 'pg-boss';
import { UserActivity } from '@app/models/UserActivity';
import { LessThan } from 'typeorm';
import { logger } from '@config/log';
import { pruneNotifications } from '@app/services/notifications/notify';
import { pruneEmailSends } from '@app/services/email/sendLog';
import { ACTIVITY_RETENTION_QUEUE } from './queueNames';
import { instrumentedHandler } from './workerInstrumentation';

export async function registerActivityRetentionWorker(boss: PgBoss): Promise<void> {
  await boss.work(
    ACTIVITY_RETENTION_QUEUE,
    instrumentedHandler(ACTIVITY_RETENTION_QUEUE, async (_jobs: Job[]) => {
      await handleRetentionCleanup();
    }),
  );

  logger.info('Activity retention worker registered');
}

async function handleRetentionCleanup(): Promise<void> {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 90);

  try {
    const result = await UserActivity.delete({
      createdAt: LessThan(cutoffDate),
    });

    const count = result.affected || 0;
    logger.info({ count }, 'Activity retention cleanup complete');

    // The notification centre's retention (task 52) rides the same nightly delete window.
    const notifications = await pruneNotifications();
    logger.info({ count: notifications }, 'Notification retention cleanup complete');

    await AppDataSource.query(`DELETE FROM "StudioDaily" WHERE day < (now() AT TIME ZONE 'UTC')::date - 365`);
    await AppDataSource.query('UPDATE "CardHealthRescue" SET undo = NULL WHERE undo IS NOT NULL AND rescued_at <= $1', [
      Date.now() - 7 * 86400000,
    ]);

    const emailSends = await pruneEmailSends();
    logger.info({ count: emailSends }, 'Email send log retention cleanup complete');
  } catch (error) {
    logger.error({ err: error }, 'Error during activity retention cleanup');
    throw error;
  }
}
