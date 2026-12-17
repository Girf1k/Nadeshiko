import { request } from '../helpers/http';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createTestApp, setupTestSuite, type TestServer } from '../helpers/setup';
import { CategoryType, Media, SegmentStorage } from '@app/models';
import { smartSearchSemaphore } from '@app/services/search/segmentDocument/comprehensionFilter';

/** Whether the request looks like it came through our own frontend proxy. */
let fromInternalProxy = false;
vi.mock('@lib/internalProxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@lib/internalProxy')>()),
  isInternalProxyRequest: () => fromInternalProxy,
}));

const { episodeOverviews, episodeWords } = vi.hoisted(() => ({
  episodeOverviews: vi.fn(),
  episodeWords: vi.fn(),
}));
vi.mock('@app/services/media/episodePrep', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/services/media/episodePrep')>()),
  episodeOverviews,
  episodeWords,
}));

setupTestSuite();

const OVERVIEW = {
  episode: 1,
  segments: 312,
  durationMs: 1_400_849,
  speechMs: 1_100_000,
  words: 1_900,
  uniqueWords: 433,
  charsPerMinute: 317,
  averageSegmentChars: 13.2,
  estimates: { k1000: 67.8, k3000: 80.8, k5000: 85, k10000: 90.9 },
  difficulty: 'medium',
  thumbnailUrl: 'https://cdn.example/media/1535/1/b50c00cfe8.webp',
};

const WORDS = {
  episode: 1,
  segments: 312,
  durationMs: 1_400_849,
  words: [
    {
      id: 1587040,
      headword: '言う',
      reading: 'いう',
      furigana: [{ text: '言', ruby: 'い' }, { text: 'う' }],
      gloss: 'decir',
      frequency: 20,
      name: false,
      kana: false,
      count: 18,
      times: [29_771, 85_110],
      segments: ['vyrEAbeWXWx6'],
      firstEpisode: 1,
      seriesEpisodes: 12,
    },
  ],
  unlisted: [{ id: 5, count: 1 }],
};

let app: TestServer;
let media: Media;

beforeEach(async () => {
  fromInternalProxy = false;
  episodeOverviews.mockReset().mockResolvedValue([OVERVIEW]);
  episodeWords.mockReset().mockResolvedValue(WORDS);
  media = await Media.create({
    nameJa: 'テストアニメ',
    nameRomaji: 'Test Anime',
    nameEn: 'Test Anime EN',
    slug: 'episode-prep-test',
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: ['Action'],
    storage: SegmentStorage.R2,
    startDate: '2024-01-01',
    studio: 'Studio A',
    seasonName: 'WINTER',
    seasonYear: 2024,
    category: CategoryType.ANIME,
    segmentCount: 0,
    version: '1',
    storageBasePath: '/test',
    hashSalt: 'salt',
  }).save();
  app ??= createTestApp();
});

describe('GET /v1/media/{mediaPublicId}/episode-stats', () => {
  it('refuses anything but our own frontend server', async () => {
    const res = await request(app).get(`/v1/media/${media.publicId}/episode-stats`);
    expect(res.status).toBe(403);
    expect(episodeOverviews).not.toHaveBeenCalled();
  });

  it('answers with every episode', async () => {
    fromInternalProxy = true;
    const res = await request(app).get(`/v1/media/${media.publicId}/episode-stats`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ episodes: [OVERVIEW] });
    expect(episodeOverviews).toHaveBeenCalledWith(expect.anything(), media.id);
  });

  it('answers 404 for an unknown title', async () => {
    fromInternalProxy = true;
    const res = await request(app).get('/v1/media/AAAAAAAAAAAA/episode-stats');
    expect(res.status).toBe(404);
  });

  it('answers 503 when every search slot stays busy', async () => {
    fromInternalProxy = true;
    vi.spyOn(smartSearchSemaphore, 'run').mockResolvedValueOnce({ busy: true });
    const res = await request(app).get(`/v1/media/${media.publicId}/episode-stats`);
    expect(res.status).toBe(503);
  });
});

describe('GET /v1/media/{mediaPublicId}/episodes/{episodeNumber}/words', () => {
  it('refuses anything but our own frontend server', async () => {
    const res = await request(app).get(`/v1/media/${media.publicId}/episodes/1/words`);
    expect(res.status).toBe(403);
    expect(episodeWords).not.toHaveBeenCalled();
  });

  it('answers with the words in the asked language', async () => {
    fromInternalProxy = true;
    const res = await request(app).get(`/v1/media/${media.publicId}/episodes/1/words`).query({ locale: 'es' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(WORDS);
    expect(episodeWords).toHaveBeenCalledWith(expect.anything(), media.id, 1, 'es');
  });

  it('answers 404 for an episode with no segments', async () => {
    fromInternalProxy = true;
    episodeWords.mockResolvedValueOnce(null);
    const res = await request(app).get(`/v1/media/${media.publicId}/episodes/9/words`);
    expect(res.status).toBe(404);
  });
});
