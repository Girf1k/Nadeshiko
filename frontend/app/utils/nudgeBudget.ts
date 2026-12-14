import { type IntentStorage, readStoredValue, writeStoredValue } from '~/utils/authAnalytics';
import { NUDGE_QUIET_KEY, NUDGE_QUIET_MS } from '~/utils/signupNudges';

/**
 * One budget for every bottom-left nudge: signup, the Spanish offer, and feature discovery.
 * A second panel in the same corner stacks, and a second ask in the same sitting is the thing
 * readers tune out.
 */

/** Set for the life of the tab. sessionStorage, so a new visit is a new chance. */
export const NUDGE_SESSION_KEY = 'nd-nudge-session';

/** Logged-in readers already have an account. One nudge a week is the cap across every kind. */
export const LOGGED_IN_NUDGE_QUIET_MS = 7 * 24 * 60 * 60 * 1000;

/** Anonymous readers keep the signup ladder's 48h quiet. Logged-in readers wait a week. */
export function nudgeQuietMs(loggedIn: boolean): number {
  return loggedIn ? LOGGED_IN_NUDGE_QUIET_MS : NUDGE_QUIET_MS;
}

export function sessionIntentStorage(): IntentStorage | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function isNudgeSessionSpent(session: IntentStorage | undefined): boolean {
  return readStoredValue(session, NUDGE_SESSION_KEY) === '1';
}

/**
 * Missing, malformed, or future-dated quiet timestamps must not silence every nudge forever.
 * The same tolerance `isNudgeDue` gives the signup ladder.
 */
export function isGlobalQuietOver(storage: IntentStorage | undefined, now: number, quietMs: number): boolean {
  const raw = readStoredValue(storage, NUDGE_QUIET_KEY);
  if (!raw) return true;

  const lastAskedAt = Number(raw);
  if (!Number.isFinite(lastAskedAt) || lastAskedAt > now) return true;

  return now - lastAskedAt >= quietMs;
}

export interface NudgeBudgetInput {
  now: number;
  loggedIn: boolean;
  /** `openNudgePanels`. A nudge that is already on screen owns the corner. */
  openPanels: number;
  storage: IntentStorage | undefined;
  session: IntentStorage | undefined;
}

/** Open panel, this tab, then the quiet window. Callers still apply their own ladder on top. */
export function canRaiseNudge(input: NudgeBudgetInput): boolean {
  if (input.openPanels > 0) return false;
  if (isNudgeSessionSpent(input.session)) return false;
  return isGlobalQuietOver(input.storage, input.now, nudgeQuietMs(input.loggedIn));
}

/** Spend the shared budget when a panel is raised, not when it is answered. */
export function recordGlobalNudge(
  storage: IntentStorage | undefined,
  session: IntentStorage | undefined,
  now: number,
): void {
  writeStoredValue(storage, NUDGE_QUIET_KEY, String(now));
  writeStoredValue(session, NUDGE_SESSION_KEY, '1');
}
