import type { Request, Response } from 'express';
import { Tier } from '@app/models';
import {
  ADMIN_TIER_PREVIEW_COOKIE,
  adminTierPreviewCookieOptions,
  isPreviewTierPatron,
  readTierPreviewCookie,
} from '@app/services/admin/tierPreview';

/**
 * Lists available tiers and the admin's currently active browser-scoped tier preview.
 * Admin routes still run with real `ADMIN` privileges so the operator can always switch or exit.
 */
export async function getAdminTierPreview(req: Request, res: Response): Promise<void> {
  const tiers = await Tier.find({ order: { sortOrder: 'ASC', id: 'ASC' } });
  const requested = readTierPreviewCookie(req.headers.cookie);
  const activeTierId = requested && tiers.some((tier) => tier.id === requested) ? requested : null;

  res.json({
    activeTierId,
    tiers: tiers.map((tier) => ({
      id: tier.id,
      displayName: tier.displayName,
      monthlyQuotaLimit: tier.monthlyQuotaLimit,
      monthlyRequestBoosts: tier.monthlyRequestBoosts,
      features: tier.features ?? [],
      isPatron: isPreviewTierPatron(tier),
    })),
  });
}

/** Sets or clears the admin's browser-scoped tier preview cookie (no DB or account mutation). */
export async function setAdminTierPreview(req: Request, res: Response): Promise<void> {
  const raw = (req.body as { tierId?: unknown } | undefined)?.tierId;
  const cookieOpts = adminTierPreviewCookieOptions();

  if (raw === null || raw === '') {
    res.clearCookie(ADMIN_TIER_PREVIEW_COOKIE, {
      httpOnly: cookieOpts.httpOnly,
      sameSite: cookieOpts.sameSite,
      secure: cookieOpts.secure,
      path: cookieOpts.path,
    });
    res.json({ activeTierId: null });
    return;
  }

  if (typeof raw !== 'string') {
    res.status(400).json({ code: 'INVALID_REQUEST', detail: 'tierId must be a string or null.' });
    return;
  }

  const tierId = raw.trim();
  const tier = tierId ? await Tier.findOneBy({ id: tierId }) : null;
  if (!tier) {
    res.status(404).json({ code: 'NOT_FOUND', detail: 'Tier not found.' });
    return;
  }

  res.cookie(ADMIN_TIER_PREVIEW_COOKIE, tier.id, cookieOpts);
  res.json({ activeTierId: tier.id });
}
