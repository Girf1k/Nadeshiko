import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNadeshikoClient, NadeshikoError } from '@brigadasos/nadeshiko-sdk';
import { trackActivity, type UserActivityBody } from './userActivity';
import { reportError, reportEvent } from './reportError';

vi.mock('./reportError', () => ({ reportError: vi.fn(), reportEvent: vi.fn() }));

const CASES: ReadonlyArray<{
  body: UserActivityBody;
  transportEvent: string;
  errorTag: string;
}> = [
  {
    body: {
      activityType: 'SEARCH',
      searchQuery: '猫',
      mediaPublicId: 'abcdefghijkl',
      mediaName: 'Example',
    },
    transportEvent: 'search_activity_failed',
    errorTag: 'search:track-activity-failed',
  },
  {
    body: {
      activityType: 'SEGMENT_PLAY',
      segmentPublicId: 'seg123456789',
      mediaPublicId: 'abcdefghijkl',
      mediaName: 'Example',
      japaneseText: '猫がいる',
    },
    transportEvent: 'play_activity_failed',
    errorTag: 'player:track-play-activity-failed',
  },
  {
    body: {
      activityType: 'ANKI_EXPORT',
      segmentPublicId: 'seg123456789',
      mediaPublicId: 'abcdefghijkl',
      mediaName: 'Example',
      japaneseText: '猫がいる',
    },
    transportEvent: 'anki_export_activity_failed',
    errorTag: 'anki:track-export-activity-failed',
  },
  {
    body: {
      activityType: 'SHARE',
      segmentPublicId: 'seg123456789',
      mediaPublicId: 'abcdefghijkl',
      mediaName: 'Example',
      japaneseText: '猫がいる',
    },
    transportEvent: 'share_activity_failed',
    errorTag: 'media:track-share-activity-failed',
  },
];

const fetchMock = vi.fn<typeof fetch>();

function client() {
  return createNadeshikoClient({ baseURL: 'https://nadeshiko.test', sessionToken: () => undefined });
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe.each(CASES)('trackActivity ($body.activityType)', ({ body, transportEvent, errorTag }) => {
  it('sends the payload with keepalive so it can finish after page unload', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await trackActivity(client(), body);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = fetchMock.mock.calls[0]![0];
    expect(request).toBeInstanceOf(Request);
    if (!(request instanceof Request)) throw new Error('Expected the SDK to send a Request');
    expect(request.url).toBe('https://nadeshiko.test/v1/user/activity');
    expect(request.method).toBe('POST');
    expect(request.keepalive).toBe(true);
    expect(await request.json()).toEqual(body);
    expect(reportError).not.toHaveBeenCalled();
    expect(reportEvent).not.toHaveBeenCalled();
  });

  it.each([new TypeError('Failed to fetch'), new DOMException('The operation was aborted.', 'AbortError')])(
    'counts transport failures without reporting an exception: %s',
    async (error) => {
      fetchMock.mockRejectedValue(error);

      await expect(trackActivity(client(), body)).resolves.toBeUndefined();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(reportError).not.toHaveBeenCalled();
      expect(reportEvent).toHaveBeenCalledWith(transportEvent, { reason: 'transport' });
    },
  );

  it.each([400, 401, 403, 429, 500, 502, 504])('keeps HTTP %i failures visible as exceptions', async (status) => {
    fetchMock.mockResolvedValue(new Response('Upstream failure', { status }));

    await expect(trackActivity(client(), body)).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(errorTag, expect.objectContaining({ status }));
    expect(vi.mocked(reportError).mock.calls[0]![1]).toBeInstanceOf(NadeshikoError);
    expect(reportEvent).not.toHaveBeenCalled();
  });
});

/**
 * Guards against calling `sdk.trackUserActivity(...)` directly in frontend app code.
 *
 * The flat SDK method does not expose `keepalive: true`, so unload/navigation aborts
 * drop events and report status-0 transport errors as PostHog exceptions. Route every
 * activity write through `trackActivity` from `~/utils/userActivity`.
 */
const frontendRoot = fileURLToPath(new URL('../..', import.meta.url));
const appRoot = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED_FILES = new Set(['app/utils/userActivity.ts']);
const DIRECT_TRACK_ACTIVITY = /\btrackUserActivity\b/;

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (/\.(ts|vue)$/.test(entry) && !entry.endsWith('.test.ts')) yield full;
  }
}

function findDirectTrackUserActivityCalls(rootDir: string = appRoot): string[] {
  const offenders: string[] = [];

  for (const file of walk(rootDir)) {
    const rel = relative(frontendRoot, file).replaceAll('\\', '/');
    if (ALLOWED_FILES.has(rel)) continue;

    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, index) => {
        const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
        if (DIRECT_TRACK_ACTIVITY.test(code)) {
          offenders.push(`${rel}:${index + 1}  ${line.trim()}`);
        }
      });
  }

  return offenders;
}

describe('direct trackUserActivity guard', () => {
  it('routes every frontend activity write through trackActivity from ~/utils/userActivity', () => {
    expect(
      findDirectTrackUserActivityCalls(),
      'Use `trackActivity` from `~/utils/userActivity` instead of calling `trackUserActivity` directly (keeps requests alive across navigation and avoids status-0 exception noise).',
    ).toEqual([]);
  });

  it('recognises raw SDK calls and direct SDK imports', () => {
    expect(DIRECT_TRACK_ACTIVITY.test('sdk.trackUserActivity({ activityType: "SHARE" })')).toBe(true);
    expect(DIRECT_TRACK_ACTIVITY.test("import { trackUserActivity } from '@brigadasos/nadeshiko-sdk';")).toBe(true);
    expect(DIRECT_TRACK_ACTIVITY.test('void trackActivity(sdk, { activityType: "SHARE" });')).toBe(false);
  });
});
