import { PatreonConnection, User } from '@app/models';
import { capturePatreonAutoLinked } from '@app/services/analytics/posthog';
import { invalidatePatreonQuotaCache } from '@app/services/quota/effectiveQuota';
import { config } from '@config/config';
import { logger } from '@config/log';
import { type CampaignMemberRecord, fetchCampaignMembers, isPatreonCreatorConfigured } from './campaign';
import { warnOnUnmatchedTiers } from './connection';

type AutoLinkVia = 'webhook' | 'campaign_refresh';

export interface PatreonMemberSyncInput {
  patreonUserId: string;
  memberId: string | null;
  campaignId: string | null;
  fullName: string | null;
  email: string | null;
  patronStatus: string | null;
  entitledAmountCents: number;
  entitledTierIds: string[];
}

export type PatreonSyncResult =
  | { action: 'updated'; userId: number }
  | { action: 'auto_linked'; userId: number }
  | { action: 'ignored_campaign' }
  | { action: 'unmatched' }
  | { action: 'conflict_existing_link'; userId: number };

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code =
    (err as { code?: unknown; driverError?: { code?: unknown } }).code ??
    (err as { driverError?: { code?: unknown } }).driverError?.code;
  return code === '23505';
}

function applyMembershipFields(connection: PatreonConnection, input: PatreonMemberSyncInput, now: Date): void {
  connection.memberId = input.memberId;
  connection.campaignId = input.campaignId ?? (config.PATREON_CAMPAIGN_ID || connection.campaignId || null);
  if (input.fullName && input.fullName !== '—') {
    connection.fullName = input.fullName;
  }
  connection.patronStatus = input.patronStatus;
  connection.entitledAmountCents = input.entitledAmountCents;
  connection.entitledTierIds = input.entitledTierIds;
  connection.membershipCheckedAt = now;
}

/**
 * Applies a Patreon member update (from a webhook or campaign sync) to an existing `PatreonConnection`,
 * or auto-links an active patron to a verified Nadeshiko account with the same email.
 */
export async function syncPatreonMember(
  input: PatreonMemberSyncInput,
  via: AutoLinkVia = 'webhook',
): Promise<PatreonSyncResult> {
  if (config.PATREON_CAMPAIGN_ID && input.campaignId && input.campaignId !== config.PATREON_CAMPAIGN_ID) {
    return { action: 'ignored_campaign' };
  }

  const now = new Date();
  const existing = await PatreonConnection.findOneBy({ patreonUserId: input.patreonUserId });
  if (existing) {
    applyMembershipFields(existing, input, now);
    const saved = await existing.save();
    invalidatePatreonQuotaCache(saved.userId);
    await warnOnUnmatchedTiers(saved);
    return { action: 'updated', userId: saved.userId };
  }

  // Only auto-create links for active patrons whose email matches a verified, active Nadeshiko account.
  const normalizedEmail = input.email?.trim().toLowerCase() ?? '';
  if (input.patronStatus !== 'active_patron' || !normalizedEmail) {
    return { action: 'unmatched' };
  }

  const user = await User.createQueryBuilder('u')
    .select(['u.id', 'u.email', 'u.isVerified', 'u.isActive'])
    .where('LOWER(u.email) = :email', { email: normalizedEmail })
    .andWhere('u.is_verified = true')
    .andWhere('u.is_active = true')
    .getOne();

  if (!user) {
    return { action: 'unmatched' };
  }

  const existingForUser = await PatreonConnection.findOneBy({ userId: user.id });
  if (existingForUser) {
    logger.warn(
      {
        userId: user.id,
        existingPatreonUserId: existingForUser.patreonUserId,
        incomingPatreonUserId: input.patreonUserId,
      },
      'Skipped Patreon auto-link because user already has a different Patreon connection',
    );
    return { action: 'conflict_existing_link', userId: user.id };
  }

  const connection = PatreonConnection.create({
    userId: user.id,
    patreonUserId: input.patreonUserId,
    linkSource: 'email_auto',
    accessTokenCiphertext: null,
    refreshTokenCiphertext: null,
    accessTokenExpiresAt: null,
    fullName: input.fullName && input.fullName !== '—' ? input.fullName : null,
    campaignId: input.campaignId ?? (config.PATREON_CAMPAIGN_ID || null),
    memberId: input.memberId,
    patronStatus: input.patronStatus,
    entitledAmountCents: input.entitledAmountCents,
    entitledTierIds: input.entitledTierIds,
    membershipCheckedAt: now,
  });

  try {
    const saved = await connection.save();
    invalidatePatreonQuotaCache(saved.userId);
    await warnOnUnmatchedTiers(saved);
    logger.info(
      { userId: saved.userId, patreonUserId: saved.patreonUserId },
      'Auto-linked Patreon account by verified email',
    );
    capturePatreonAutoLinked({
      userId: saved.userId,
      via,
      patronStatus: saved.patronStatus ?? null,
      entitledAmountCents: saved.entitledAmountCents,
    });
    return { action: 'auto_linked', userId: saved.userId };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Concurrent delivery raced to insert the same Patreon identity; converge by updating the winner.
    const raced = await PatreonConnection.findOneBy({ patreonUserId: input.patreonUserId });
    if (raced) {
      applyMembershipFields(raced, input, now);
      const saved = await raced.save();
      invalidatePatreonQuotaCache(saved.userId);
      await warnOnUnmatchedTiers(saved);
      return { action: 'updated', userId: saved.userId };
    }
    return { action: 'conflict_existing_link', userId: user.id };
  }
}

/** Turns a campaign member record into the input `syncPatreonMember` takes. */
export function campaignMemberToSyncInput(
  member: CampaignMemberRecord & { patreonUserId: string },
): PatreonMemberSyncInput {
  return {
    patreonUserId: member.patreonUserId,
    memberId: member.memberId,
    campaignId: config.PATREON_CAMPAIGN_ID || null,
    fullName: member.fullName,
    email: member.email,
    patronStatus: member.patronStatus,
    entitledAmountCents: member.entitledAmountCents,
    entitledTierIds: member.entitledTierIds,
  };
}

/**
 * Updates an existing auto-linked connection from a pre-fetched campaign member record (used by batch refresh).
 */
export async function syncAutoLinkedFromCampaignMember(
  connection: PatreonConnection,
  member: CampaignMemberRecord | undefined,
): Promise<PatreonConnection> {
  const now = new Date();
  connection.memberId = member?.memberId ?? null;
  connection.campaignId = config.PATREON_CAMPAIGN_ID || connection.campaignId || null;
  if (member?.fullName && member.fullName !== '—') {
    connection.fullName = member.fullName;
  }
  connection.patronStatus = member?.patronStatus ?? null;
  connection.entitledAmountCents = member?.entitledAmountCents ?? 0;
  connection.entitledTierIds = member?.entitledTierIds ?? [];
  connection.membershipCheckedAt = now;

  const saved = await connection.save();
  invalidatePatreonQuotaCache(saved.userId);
  await warnOnUnmatchedTiers(saved);
  return saved;
}

/**
 * Checks whether a newly verified/registered Nadeshiko user matches an active Patreon campaign member by email.
 * Safe to call from auth hooks: returns null and never throws on Patreon API failures.
 */
export async function tryAutoLinkPatreonByEmail(userId: number, email: string): Promise<PatreonConnection | null> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !isPatreonCreatorConfigured()) return null;

  const existingForUser = await PatreonConnection.findOneBy({ userId });
  if (existingForUser) return null;

  const snapshot = await fetchCampaignMembers(false);
  if (snapshot.status !== 'ok') return null;

  const match = snapshot.members.find(
    (member) =>
      member.patronStatus === 'active_patron' &&
      Boolean(member.patreonUserId) &&
      member.email?.trim().toLowerCase() === normalizedEmail,
  );
  if (!match?.patreonUserId) return null;

  const existingIdentity = await PatreonConnection.findOneBy({ patreonUserId: match.patreonUserId });
  if (existingIdentity) return null;

  const connection = PatreonConnection.create({
    userId,
    patreonUserId: match.patreonUserId,
    linkSource: 'email_auto',
    accessTokenCiphertext: null,
    refreshTokenCiphertext: null,
    accessTokenExpiresAt: null,
    fullName: match.fullName && match.fullName !== '—' ? match.fullName : null,
    campaignId: config.PATREON_CAMPAIGN_ID || null,
    memberId: match.memberId,
    patronStatus: match.patronStatus,
    entitledAmountCents: match.entitledAmountCents,
    entitledTierIds: match.entitledTierIds,
    membershipCheckedAt: new Date(),
  });

  try {
    const saved = await connection.save();
    invalidatePatreonQuotaCache(saved.userId);
    await warnOnUnmatchedTiers(saved);
    logger.info(
      { userId: saved.userId, patreonUserId: saved.patreonUserId },
      'Auto-linked Patreon account on user email verification',
    );
    capturePatreonAutoLinked({
      userId: saved.userId,
      via: 'email_verification',
      patronStatus: saved.patronStatus ?? null,
      entitledAmountCents: saved.entitledAmountCents,
    });
    return saved;
  } catch (err) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}
