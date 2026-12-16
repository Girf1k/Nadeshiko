import { PgBoss, Job } from 'pg-boss';
import { PatreonConnection } from '@app/models';
import {
  campaignMemberToSyncInput,
  syncAutoLinkedFromCampaignMember,
  syncPatreonMember,
} from '@app/services/patreon/autoLink';
import {
  type CampaignMembersSnapshot,
  fetchCampaignMembers,
  isPatreonCreatorConfigured,
} from '@app/services/patreon/campaign';
import { getPatreonConnection, isPatreonConfigured } from '@app/services/patreon/connection';
import { logger } from '@config/log';
import { PATREON_MEMBERSHIP_REFRESH_QUEUE } from './queueNames';
import { instrumentedHandler } from './workerInstrumentation';

/**
 * Re-checks every linked Patreon membership once a day.
 *
 * Membership is otherwise refreshed only when the reader opens Settings, and a reader who only uses the API never
 * does: without this, cancelling would leave them on the higher quota indefinitely. A failure here leaves the stored
 * check time where it was, so the quota's staleness bound takes over if one connection keeps failing (a revoked
 * grant, say) instead of the last answer standing forever.
 */
export async function registerPatreonMembershipRefreshWorker(boss: PgBoss): Promise<void> {
  await boss.work(
    PATREON_MEMBERSHIP_REFRESH_QUEUE,
    instrumentedHandler(PATREON_MEMBERSHIP_REFRESH_QUEUE, async (_jobs: Job[]) => {
      await refreshPatreonMemberships();
    }),
  );

  logger.info('Patreon membership refresh worker registered');
}

export async function refreshPatreonMemberships(): Promise<{ checked: number; failed: number }> {
  // Without credentials every connection would fail and log; one line saying why is enough.
  if (!isPatreonConfigured() && !isPatreonCreatorConfigured()) {
    logger.info('Patreon is not configured; skipping the membership refresh');
    return { checked: 0, failed: 0 };
  }

  const connections = await PatreonConnection.find({ order: { id: 'ASC' } });
  let failed = 0;

  const autoLinked = connections.filter((c) => c.linkSource === 'email_auto' && !c.accessTokenCiphertext);
  const oauthLinked = connections.filter((c) => !(c.linkSource === 'email_auto' && !c.accessTokenCiphertext));

  // One campaign fetch serves both the auto-linked refresh and the new-member link below.
  let snapshot: CampaignMembersSnapshot | null = null;
  if (isPatreonCreatorConfigured()) {
    snapshot = await fetchCampaignMembers(true);
    if (snapshot.status !== 'ok') {
      logger.warn(
        { status: snapshot.status, error: snapshot.errorMessage },
        'Patreon campaign fetch failed; skipping auto-linked refresh and new-member linking',
      );
    }
  }

  if (autoLinked.length > 0) {
    if (!snapshot) {
      failed += autoLinked.length;
      logger.warn(
        { count: autoLinked.length },
        'Patreon creator token is not configured; skipping auto-linked membership refresh',
      );
    } else if (snapshot.status !== 'ok') {
      failed += autoLinked.length;
    } else {
      const memberByPatreonUserId = new Map(
        snapshot.members
          .filter((m): m is typeof m & { patreonUserId: string } => Boolean(m.patreonUserId))
          .map((m) => [m.patreonUserId, m]),
      );
      for (const connection of autoLinked) {
        try {
          await syncAutoLinkedFromCampaignMember(connection, memberByPatreonUserId.get(connection.patreonUserId));
        } catch (err) {
          failed += 1;
          logger.warn(
            { err, userId: connection.userId },
            'Patreon auto-linked membership refresh failed for one connection',
          );
        }
      }
    }
  }

  // A missed webhook would otherwise leave a new patron unlinked until they link by hand: link active members whose
  // email matches a verified account, with the same rules as the webhook.
  if (snapshot?.status === 'ok') {
    const linkedPatreonUserIds = new Set(connections.map((c) => c.patreonUserId));
    const unlinked = snapshot.members.filter(
      (m): m is typeof m & { patreonUserId: string } =>
        m.patronStatus === 'active_patron' &&
        Boolean(m.patreonUserId) &&
        Boolean(m.email) &&
        !linkedPatreonUserIds.has(m.patreonUserId as string),
    );
    let newlyLinked = 0;
    for (const member of unlinked) {
      try {
        const result = await syncPatreonMember(campaignMemberToSyncInput(member), 'campaign_refresh');
        if (result.action === 'auto_linked') newlyLinked += 1;
      } catch (err) {
        logger.warn({ err, patreonUserId: member.patreonUserId }, 'Patreon new-member auto-link failed');
      }
    }
    if (newlyLinked > 0) logger.info({ count: newlyLinked }, 'Auto-linked new Patreon members by verified email');
  }

  // One at a time: the list is small, and Patreon rate-limits per client. A failure is logged and skipped rather than
  // thrown, so one revoked grant does not stop everyone after it, and a retry does not re-check the ones that worked.
  for (const { userId } of oauthLinked) {
    try {
      await getPatreonConnection(userId, true);
    } catch (err) {
      failed += 1;
      logger.warn({ err, userId }, 'Patreon membership refresh failed for one connection');
    }
  }

  const checked = connections.length - failed;
  logger.info({ checked, failed, total: connections.length }, 'Patreon membership refresh complete');
  return { checked, failed };
}
