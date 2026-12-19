import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { Tier, UserRoleType } from '@app/models';
import {
  ADMIN_TIER_PREVIEW_COOKIE,
  attachAdminTierPreviewContext,
  bindAdminTierPreviewUser,
  getActiveTierPreview,
} from '@app/services/admin/tierPreview';
import { getAdminTierPreview, setAdminTierPreview } from '@app/controllers/adminTierPreviewController';
import { invalidateTierCache } from '@app/services/quota/effectiveQuota';
import { resolveUserSmartSearchAccess } from '@app/services/vocabulary/quota';
import { canUseCustomTheme } from '@app/services/themes/customTheme';
import { openRequestLimit, patronBenefits } from '@app/services/requests/allowance';

const TIERS = [
  {
    id: 'free',
    displayName: 'Free',
    monthlyQuotaLimit: 5000,
    monthlyRequestBoosts: 0,
    patreonTierId: null,
    features: [],
    sortOrder: 0,
  },
  {
    id: 'plus',
    displayName: 'Seed',
    monthlyQuotaLimit: 15000,
    monthlyRequestBoosts: 2,
    patreonTierId: '22710324',
    features: ['smart-search'],
    sortOrder: 1,
  },
] as unknown as Tier[];

function runWithCookie<T>(cookie: string | undefined, fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = { headers: { cookie } } as unknown as Request;
    attachAdminTierPreviewContext(req, {} as Response, () => {
      fn().then(resolve, reject);
    });
  });
}

function makeRes() {
  const state = { statusCode: 200, body: undefined as unknown, cookies: [] as unknown[], cleared: [] as string[] };
  const res = {
    status: vi.fn((code: number) => {
      state.statusCode = code;
      return res;
    }),
    json: vi.fn((body: unknown) => {
      state.body = body;
      return res;
    }),
    cookie: vi.fn((name: string, value: string, opts: unknown) => {
      state.cookies.push({ name, value, opts });
      return res;
    }),
    clearCookie: vi.fn((name: string) => {
      state.cleared.push(name);
      return res;
    }),
  };
  return { state, res: res as unknown as Response };
}

afterEach(() => {
  vi.restoreAllMocks();
  invalidateTierCache();
});

describe('admin tier preview', () => {
  it('ignores cookies until bound to a matching admin session', async () => {
    await runWithCookie(`${ADMIN_TIER_PREVIEW_COOKIE}=free`, async () => {
      expect(getActiveTierPreview({ id: 1, role: UserRoleType.ADMIN })).toBeNull();
      bindAdminTierPreviewUser(1);
      expect(getActiveTierPreview({ id: 1, role: UserRoleType.ADMIN })).toBe('free');
      expect(getActiveTierPreview({ id: 2, role: UserRoleType.ADMIN })).toBeNull();
      expect(getActiveTierPreview({ id: 1, role: UserRoleType.USER })).toBeNull();
    });
  });

  it('overrides entitlements for free and paid tiers without touching real admin role', async () => {
    vi.spyOn(Tier, 'find').mockResolvedValue(TIERS);
    const admin = { id: 7, role: UserRoleType.ADMIN, tierId: 'plus' };

    await runWithCookie(`${ADMIN_TIER_PREVIEW_COOKIE}=free`, async () => {
      bindAdminTierPreviewUser(admin.id);
      expect(await resolveUserSmartSearchAccess(admin)).toEqual({ unlimited: false });
      expect(await canUseCustomTheme(admin)).toBe(false);
      expect(await patronBenefits(admin)).toEqual({ isPatron: false, boosts: 0 });
      expect(openRequestLimit(admin, false)).not.toBeNull();
    });

    await runWithCookie(`${ADMIN_TIER_PREVIEW_COOKIE}=plus`, async () => {
      bindAdminTierPreviewUser(admin.id);
      expect(await resolveUserSmartSearchAccess(admin)).toEqual({ unlimited: true });
      expect(await canUseCustomTheme(admin)).toBe(true);
      expect(await patronBenefits(admin)).toEqual({ isPatron: true, boosts: 2 });
    });
  });

  it('lists tiers, sets, rejects unknown tiers, and clears the preview cookie', async () => {
    vi.spyOn(Tier, 'find').mockResolvedValue(TIERS);
    const listRes = makeRes();
    await getAdminTierPreview({ headers: { cookie: `${ADMIN_TIER_PREVIEW_COOKIE}=free` } } as Request, listRes.res);
    expect(listRes.state.body).toMatchObject({ activeTierId: 'free' });
    expect((listRes.state.body as { tiers: Array<{ id: string; isPatron: boolean }> }).tiers).toEqual([
      expect.objectContaining({ id: 'free', isPatron: false }),
      expect.objectContaining({ id: 'plus', isPatron: true }),
    ]);

    vi.spyOn(Tier, 'findOneBy').mockResolvedValueOnce(TIERS[1]!).mockResolvedValueOnce(null);
    const setRes = makeRes();
    await setAdminTierPreview({ body: { tierId: 'plus' } } as Request, setRes.res);
    expect(setRes.state.statusCode).toBe(200);
    expect(setRes.state.cookies[0]).toMatchObject({ name: ADMIN_TIER_PREVIEW_COOKIE, value: 'plus' });

    const missingRes = makeRes();
    await setAdminTierPreview({ body: { tierId: 'nope' } } as Request, missingRes.res);
    expect(missingRes.state.statusCode).toBe(404);

    const clearRes = makeRes();
    await setAdminTierPreview({ body: { tierId: null } } as Request, clearRes.res);
    expect(clearRes.state.cleared).toEqual([ADMIN_TIER_PREVIEW_COOKIE]);
    expect(clearRes.state.body).toEqual({ activeTierId: null });
  });
});
