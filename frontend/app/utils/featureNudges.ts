import { FREE_DAILY_SMART_SEARCH_LIMIT } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { type IntentStorage, readStoredValue, writeStoredValue } from '~/utils/authAnalytics';

/**
 * Discovery nudges for Card Health and Smart Search, and the memory of whether the reader
 * has already met those features. The shared corner budget lives in `nudgeBudget`.
 *
 * An explicit answer ends the campaign: "Not now" and the call to action both mean don't ask
 * again. A show that was never answered (the tab was closed) may repeat once, at least 14 days
 * later, and never a third time.
 */

export const FEATURE_NUDGE_MAX_SHOWS = 2;
export const FEATURE_NUDGE_GAP_MS = 14 * 24 * 60 * 60 * 1000;
export const CARD_HEALTH_NUDGE_MIN_EXPORTS = 3;
/** Long enough for the "card added" toast to be read before the corner panel appears. */
export const NUDGE_AFTER_SUCCESS_MS = 1500;

export const CARD_HEALTH_VISITED_KEY = 'nd-ch-visited';
export const CARD_HEALTH_EXPORTS_KEY = 'nd-ch-nudge-exports';
export const CARD_HEALTH_NUDGE_KEY = 'nd-ch-nudge';
export const SMART_SEARCH_NUDGE_KEY = 'nd-ss-nudge';
export const SMART_SEARCH_USED_KEY = 'nd-ss-used';

const PLUS_PANEL_DISMISS_PREFIX = 'nd-plus-panel-';
const PLUS_PANEL_REPORTED_PREFIX = 'nd-plus-reported-';

export type PlusPanelFeature = 'card_health' | 'smart_search';

export interface FeatureNudgeRecord {
  at: number;
  shows: number;
  /** CTA or dismiss. Either one ends the campaign. */
  stopped: boolean;
}

export interface CardHealthNudgeInput {
  loggedIn: boolean;
  mobile: boolean;
  exportCount: number;
  visited: boolean;
  record: FeatureNudgeRecord | null;
  now: number;
  budgetOpen: boolean;
}

export interface SmartSearchNudgeInput {
  loggedIn: boolean;
  /** Words the import actually matched. An empty import has nothing to search with. */
  matched: number;
  /** A completed i+N search, or a quota the server already counted as used. */
  alreadyUsed: boolean;
  /** Patrons and admins have no daily cap, so the "free searches" line would be wrong. */
  noDailyCap: boolean;
  record: FeatureNudgeRecord | null;
  now: number;
  budgetOpen: boolean;
}

export interface SmartSearchQuota {
  used?: number;
  remaining?: number;
  limit?: number;
}

function counterOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

export function readFeatureNudge(storage: IntentStorage | undefined, key: string): FeatureNudgeRecord | null {
  const raw = readStoredValue(storage, key);
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const record = parsed as Partial<FeatureNudgeRecord>;
  if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return null;

  return {
    at: record.at,
    shows: counterOr(record.shows, 1),
    stopped: record.stopped === true,
  };
}

/** A show that was never answered can repeat once. A click, either button, cannot. */
export function canShowFeatureNudge(record: FeatureNudgeRecord | null, now: number): boolean {
  if (!record) return true;
  if (record.stopped) return false;
  if (record.shows >= FEATURE_NUDGE_MAX_SHOWS) return false;
  // A future timestamp is clock skew, not a reason to stay silent forever.
  if (record.at > now) return true;
  if (record.shows > 0 && now - record.at < FEATURE_NUDGE_GAP_MS) return false;
  return true;
}

/** Returns the 1-based show count for analytics. */
export function recordFeatureNudgeShown(storage: IntentStorage | undefined, key: string, now: number): number {
  const previous = readFeatureNudge(storage, key);
  const record: FeatureNudgeRecord = {
    at: now,
    shows: (previous?.shows ?? 0) + 1,
    stopped: previous?.stopped === true,
  };
  writeStoredValue(storage, key, JSON.stringify(record));
  return record.shows;
}

export function stopFeatureNudge(storage: IntentStorage | undefined, key: string, now: number): void {
  const previous = readFeatureNudge(storage, key);
  const record: FeatureNudgeRecord = {
    at: previous?.at ?? now,
    shows: previous?.shows ?? 1,
    stopped: true,
  };
  writeStoredValue(storage, key, JSON.stringify(record));
}

export function readExportCount(storage: IntentStorage | undefined): number {
  return counterOr(Number(readStoredValue(storage, CARD_HEALTH_EXPORTS_KEY)), 0);
}

/** Counts a successful export even when this one is not allowed to raise the panel. */
export function incrementExportCount(storage: IntentStorage | undefined): number {
  const next = readExportCount(storage) + 1;
  writeStoredValue(storage, CARD_HEALTH_EXPORTS_KEY, String(next));
  return next;
}

export function hasVisitedCardHealth(storage: IntentStorage | undefined): boolean {
  return readStoredValue(storage, CARD_HEALTH_VISITED_KEY) === '1';
}

export function markCardHealthVisited(storage: IntentStorage | undefined): void {
  writeStoredValue(storage, CARD_HEALTH_VISITED_KEY, '1');
}

export function hasUsedSmartSearch(storage: IntentStorage | undefined): boolean {
  return readStoredValue(storage, SMART_SEARCH_USED_KEY) === '1';
}

export function markSmartSearchUsed(storage: IntentStorage | undefined): void {
  writeStoredValue(storage, SMART_SEARCH_USED_KEY, '1');
}

/**
 * The daily allowance on the account when we know it, otherwise the shared free-tier constant.
 * The nudge copy must not carry its own "10".
 */
export function smartSearchDailyLimit(quota: SmartSearchQuota | null | undefined): number {
  const limit = quota?.limit;
  if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) return Math.floor(limit);
  return FREE_DAILY_SMART_SEARCH_LIMIT;
}

/** True once this browser, or the server's counter, has already seen an i+N search. */
export function smartSearchAlreadyUsed(
  storage: IntentStorage | undefined,
  quota: SmartSearchQuota | null | undefined,
): boolean {
  if (hasUsedSmartSearch(storage)) return true;
  if (typeof quota?.used === 'number' && quota.used > 0) return true;
  if (quota?.remaining === 0) return true;
  return false;
}

export function shouldOfferCardHealthNudge(input: CardHealthNudgeInput): boolean {
  if (!input.loggedIn || input.mobile || input.visited || !input.budgetOpen) return false;
  if (input.exportCount < CARD_HEALTH_NUDGE_MIN_EXPORTS) return false;
  return canShowFeatureNudge(input.record, input.now);
}

export function shouldOfferSmartSearchNudge(input: SmartSearchNudgeInput): boolean {
  if (!input.loggedIn || input.matched <= 0 || !input.budgetOpen) return false;
  if (input.alreadyUsed || input.noDailyCap) return false;
  return canShowFeatureNudge(input.record, input.now);
}

/** Hide an inline Plus panel until the quota period it was dismissed for has reset. */
export function isPlusPanelDismissed(
  storage: IntentStorage | undefined,
  feature: PlusPanelFeature,
  period: string,
): boolean {
  if (!period) return false;
  return readStoredValue(storage, PLUS_PANEL_DISMISS_PREFIX + feature) === period;
}

export function dismissPlusPanel(storage: IntentStorage | undefined, feature: PlusPanelFeature, period: string): void {
  if (!period) return;
  writeStoredValue(storage, PLUS_PANEL_DISMISS_PREFIX + feature, period);
}

/** One "quota exhausted" event per period per tab, not one per time the drawer reopens. */
export function hasReportedPlusPanel(
  session: IntentStorage | undefined,
  feature: PlusPanelFeature,
  period: string,
): boolean {
  if (!period) return false;
  return readStoredValue(session, PLUS_PANEL_REPORTED_PREFIX + feature) === period;
}

export function markPlusPanelReported(
  session: IntentStorage | undefined,
  feature: PlusPanelFeature,
  period: string,
): void {
  if (!period) return;
  writeStoredValue(session, PLUS_PANEL_REPORTED_PREFIX + feature, period);
}

/** Cards rescued in the current weekly window. Unknown when the quota payload is incomplete. */
export function rescuedThisWeek(quota: { remaining: number | null; limit: number } | null): number | null {
  if (!quota || typeof quota.remaining !== 'number' || typeof quota.limit !== 'number') return null;
  const used = quota.limit - quota.remaining;
  return used >= 0 ? used : null;
}
