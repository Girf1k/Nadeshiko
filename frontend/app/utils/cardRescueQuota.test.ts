import { afterEach, expect, test, vi } from 'vitest';
import { requestRescueQuota } from './cardRescueQuota';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('requestRescueQuota sends GET without operation and POST with operation', async () => {
  const quota = { unlimited: false, allowed: true, remaining: 3, limit: 10, resetAtUtc: '2026-12-20T00:00:00Z' };
  const fetchMock = vi.fn().mockResolvedValue(quota);
  vi.stubGlobal('$fetch', fetchMock);

  expect(await requestRescueQuota()).toEqual(quota);
  expect(fetchMock).toHaveBeenLastCalledWith(
    '/v1/user/vocabulary/card-health/quota',
    expect.objectContaining({ method: 'GET' }),
  );

  const op = { action: 'reserve' as const, id: '00000000-0000-4000-8000-000000000001' };
  expect(await requestRescueQuota(op)).toEqual(quota);
  expect(fetchMock).toHaveBeenLastCalledWith(
    '/v1/user/vocabulary/card-health/quota',
    expect.objectContaining({ method: 'POST', body: op }),
  );
});

test('requestRescueQuota rejects malformed responses', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({}));
  await expect(requestRescueQuota()).rejects.toThrow('Invalid Card Health quota response');
});
