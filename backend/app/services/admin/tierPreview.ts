import { AsyncLocalStorage } from 'node:async_hooks';
import type { CookieOptions, RequestHandler } from 'express';
import type { Tier } from '@app/models/Tier';
import { UserRoleType } from '@app/models/User';
import { readCookie } from '@app/services/auth/loginCode';
import { config } from '@config/config';
import { APP_ENVIRONMENT, getAppEnvironment } from '@config/environment';

export const ADMIN_TIER_PREVIEW_COOKIE = 'nadeshiko_admin_tier_preview';
const PREVIEW_TTL_MS = 12 * 60 * 60 * 1000;
const TIER_ID_PATTERN = /^[a-z0-9_-]{1,64}$/i;
const SMART_SEARCH_FEATURE = 'smart-search';

interface AdminTierPreviewState {
  /** Requested tier id from the cookie; inert until `adminUserId` is bound to a verified browser admin. */
  tierId: string;
  adminUserId: number | null;
}

const storage = new AsyncLocalStorage<AdminTierPreviewState>();

export function adminTierPreviewCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: getAppEnvironment(config.ENVIRONMENT) !== APP_ENVIRONMENT.LOCAL,
    maxAge: PREVIEW_TTL_MS,
    path: '/',
  };
}

export function readTierPreviewCookie(cookieHeader: string | undefined): string | null {
  const raw = readCookie(cookieHeader, ADMIN_TIER_PREVIEW_COOKIE)?.trim();
  if (!raw || !TIER_ID_PATTERN.test(raw)) return null;
  return raw;
}

/**
 * Seeds a per-request preview slot when the admin preview cookie is present. Has zero effect until
 * {@link bindAdminTierPreviewUser} confirms the caller is a real browser admin, so forged cookies are ignored.
 */
export const attachAdminTierPreviewContext: RequestHandler = (req, _res, next) => {
  const tierId = readTierPreviewCookie(req.headers.cookie);
  if (!tierId) {
    next();
    return;
  }
  storage.run({ tierId, adminUserId: null }, () => next());
};

/** Marks the active request's preview slot as authorized for this admin account only. */
export function bindAdminTierPreviewUser(adminUserId: number): void {
  const state = storage.getStore();
  if (state && state.adminUserId === null) {
    state.adminUserId = adminUserId;
  }
}

/** Returns the simulated tier id when reading entitlements for the previewing admin themselves, else null. */
export function getActiveTierPreview(user: { id: number; role?: string | null }): string | null {
  if (user.role !== UserRoleType.ADMIN) return null;
  const state = storage.getStore();
  if (!state || state.adminUserId !== user.id) return null;
  return state.tierId;
}

/** Whether a simulated tier counts as Plus/patron for patron-gated perks (themes, dicts, grammar, boosts). */
export function isPreviewTierPatron(tier: Pick<Tier, 'patreonTierId' | 'features'> | null | undefined): boolean {
  if (!tier) return false;
  return Boolean(tier.patreonTierId || tier.features?.includes(SMART_SEARCH_FEATURE));
}
