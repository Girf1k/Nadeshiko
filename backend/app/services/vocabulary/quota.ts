import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { getActiveTierPreview } from '@app/services/admin/tierPreview';
import { loadAssignedAndPatreonTiers } from '@app/services/quota/effectiveQuota';
import type { ComprehensionLevel } from '@app/services/search/segmentDocument/comprehensionFilter';
import {
  FREE_DAILY_SMART_SEARCH_LIMIT,
  isSmartSearchFilterAllowed,
} from '@brigadasos/nadeshiko-shared/smartSearchAccess';

export { FREE_DAILY_SMART_SEARCH_LIMIT };
export const SMART_SEARCH_FEATURE = 'smart-search';

export interface SmartSearchAccess {
  unlimited: boolean;
}

/**
 * Pure allow rule: the `smart-search` feature (Seed, Flower, Nadeshiko, or an admin-assigned tier that has it)
 * or an admin. Callers that have a user must use {@link resolveUserSmartSearchAccess}, which loads the feature
 * from the linked membership as well as the assigned tier.
 */
export function resolveSmartSearchAccess(
  user: { role?: string | null },
  tierFeatures: readonly string[] | null | undefined,
): SmartSearchAccess {
  const hasTierFeature = Boolean(tierFeatures?.includes(SMART_SEARCH_FEATURE));
  const isAdmin = user.role === 'ADMIN';
  return { unlimited: hasTierFeature || isAdmin };
}

/**
 * i+N for a linked active Patreon membership on any paid tier, an admin, or an account tier an admin assigned
 * that includes `smart-search`. A lapsed, declined, or stale membership does not count. Linking Patreon does
 * not change the tier stored on the account, so this reads the membership the same way API quota does.
 */
export async function resolveUserSmartSearchAccess(
  user: Parameters<typeof loadAssignedAndPatreonTiers>[0] & { role?: string | null },
): Promise<SmartSearchAccess> {
  const previewing = getActiveTierPreview(user) !== null;
  const { assignedTier, patreonTier } = await loadAssignedAndPatreonTiers(user);
  const features = [...(assignedTier?.features ?? []), ...(patreonTier?.features ?? [])];
  return resolveSmartSearchAccess(previewing ? { role: 'USER' } : user, features);
}

/**
 * The i+0..i+3 search filter follows {@link resolveUserSmartSearchAccess}.
 * Profile, imports, and per-title word coverage stay free for all logged-in readers.
 */
export function isComprehensionLevelAllowed(access: SmartSearchAccess, level: ComprehensionLevel): boolean {
  return isSmartSearchFilterAllowed(access, level);
}

/**
 * Deterministic idempotency key for a Smart Search query so paging, reloads and retries never double-count.
 * The vocabulary revision is not part of it: marking a word known while reading results is not a new search.
 */
export function buildSmartSearchHash(input: {
  userId: number;
  queryKey: string;
  level: ComprehensionLevel;
  mode: 'exact' | 'at_most';
  filtersKey: string;
}): string {
  return createHash('sha256')
    .update(`${input.userId}|${input.level}|${input.mode}|${input.queryKey}|${input.filtersKey}`)
    .digest('hex')
    .slice(0, 24);
}

export interface QuotaCheckResult {
  allowed: boolean;
  alreadyCounted: boolean;
  used: number;
  remaining: number;
  limit: number;
  resetAtUtc: string;
}

function nextUtcMidnightIso(now: Date = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0));
  return next.toISOString();
}

function utcDateString(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Read-only pre-check before hitting ES so already-exhausted accounts do not run ES queries. */
export async function checkSmartSearchQuota(
  dataSource: DataSource,
  userId: number,
  searchHash: string,
  limit: number = FREE_DAILY_SMART_SEARCH_LIMIT,
  now: Date = new Date(),
): Promise<QuotaCheckResult> {
  const usageDate = utcDateString(now);
  const resetAtUtc = nextUtcMidnightIso(now);
  const rows: Array<{ count: number; has_hash: boolean }> = await dataSource.query(
    `SELECT count, ($3 = ANY(search_hashes)) AS has_hash
       FROM "SmartSearchQuotaUsage"
      WHERE user_id = $1 AND usage_date = $2::date`,
    [userId, usageDate, searchHash],
  );
  const row = rows[0] ?? { count: 0, has_hash: false };
  const allowed = row.has_hash || row.count < limit;
  return {
    allowed,
    alreadyCounted: row.has_hash,
    used: row.count,
    remaining: Math.max(0, limit - row.count),
    limit,
    resetAtUtc,
  };
}

/**
 * Atomically checks and consumes 1 free daily Smart Search unit (idempotent on `searchHash`).
 * Concurrent requests for the same user cannot exceed `limit`.
 */
export async function consumeSmartSearchQuota(
  dataSource: DataSource,
  userId: number,
  searchHash: string,
  limit: number = FREE_DAILY_SMART_SEARCH_LIMIT,
  now: Date = new Date(),
): Promise<QuotaCheckResult> {
  const usageDate = utcDateString(now);
  const resetAtUtc = nextUtcMidnightIso(now);

  // Single atomic upsert: appends searchHash only if not already present AND count < limit.
  const rows: Array<{ count: number; has_hash: boolean }> = await dataSource.query(
    `INSERT INTO "SmartSearchQuotaUsage" (user_id, usage_date, search_hashes, count, updated_at)
     VALUES ($1, $2::date, ARRAY[$3::text], 1, now())
     ON CONFLICT (user_id, usage_date) DO UPDATE SET
       search_hashes = CASE
         WHEN $3 = ANY("SmartSearchQuotaUsage".search_hashes) THEN "SmartSearchQuotaUsage".search_hashes
         WHEN "SmartSearchQuotaUsage".count < $4 THEN array_append("SmartSearchQuotaUsage".search_hashes, $3)
         ELSE "SmartSearchQuotaUsage".search_hashes
       END,
       count = CASE
         WHEN $3 = ANY("SmartSearchQuotaUsage".search_hashes) THEN "SmartSearchQuotaUsage".count
         WHEN "SmartSearchQuotaUsage".count < $4 THEN "SmartSearchQuotaUsage".count + 1
         ELSE "SmartSearchQuotaUsage".count
       END,
       updated_at = now()
     RETURNING count, ($3 = ANY(search_hashes)) AS has_hash`,
    [userId, usageDate, searchHash, limit],
  );

  const row = rows[0] ?? { count: 0, has_hash: false };
  return {
    allowed: row.has_hash,
    alreadyCounted: row.has_hash && row.count <= limit,
    used: row.count,
    remaining: Math.max(0, limit - row.count),
    limit,
    resetAtUtc,
  };
}
