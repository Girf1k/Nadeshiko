/**
 * Whether a reader may use the i+N comprehension filter.
 *
 * The server sets `unlimited` for an active Seed, Flower, or Nadeshiko membership, an admin, or an
 * account tier an admin assigned that includes the feature. A lapsed or declined membership stays locked.
 * The level is part of the signature so a future exception has one place to live; today every level
 * follows the same rule. Profile, imports, and per-title coverage stay outside this check.
 */
export interface SmartSearchFilterAccess {
  unlimited?: boolean;
}

export const SMART_SEARCH_FILTER_LEVELS = [0, 1, 2, 3] as const;

/** Signed-in readers who are not Seed (or admin) may run this many i+N searches per UTC day. */
export const FREE_DAILY_SMART_SEARCH_LIMIT = 10;

// Card Health uses the same membership entitlement, with a separate allowance per UTC day.
export const FREE_DAILY_CARD_RESCUES = 10;

// Each example sends the target and the sentence to the parser in one request.
export const CARD_HEALTH_EXAMPLE_BATCH_SIZE = 96;

// Headwords per request when Card Health asks which words have scenes: one cheap msearch of 4 hits per word.
export const CARD_HEALTH_RESCUE_WORD_BATCH_SIZE = 100;

export function isSmartSearchFilterAllowed(
  access: SmartSearchFilterAccess | null | undefined,
  _level?: number,
): boolean {
  return access?.unlimited === true;
}
