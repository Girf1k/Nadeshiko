import { describe, it, expect } from 'vitest';
import { toMediaBaseDTO } from '@app/controllers/mappers/sharedMapper';
import { SegmentStorage } from '@app/models/Segment';

function buildMedia(overrides: Record<string, unknown> = {}) {
  return {
    id: 3,
    externalIds: [{ source: 'ANILIST', externalId: '123' }],
    nameJa: 'name-ja',
    nameRomaji: 'name-ro',
    nameEn: 'name-en',
    airingFormat: 'TV',
    airingStatus: 'FINISHED',
    genres: ['Comedy'],
    storage: SegmentStorage.R2,
    startDate: new Date('2024-02-03T00:00:00.000Z'),
    endDate: null,
    category: 'ANIME',
    segmentCount: 7,
    episodeCount: 3,
    studio: 'Studio',
    seasonName: 'SPRING',
    seasonYear: 2024,
    storageBasePath: 'media/base',
    ...overrides,
  };
}

describe('shared.mapper', () => {
  it('maps base media with normalized dates and external ids', () => {
    const dto = toMediaBaseDTO(buildMedia() as any);
    expect(dto.externalIds).toEqual({
      anilist: '123',
      imdb: null,
      tmdb: null,
      tvdb: null,
      youtube: null,
      asin: null,
      mal: null,
    });
    expect(dto.startDate).toBe('2024-02-03');
    expect(dto.endDate).toBeNull();
    // Read from the trigger-maintained column, not a loaded relation.
    expect(dto.episodeCount).toBe(3);
    expect(dto.coverUrl).toContain('/media/base/cover.webp');
    expect(dto.bannerUrl).toContain('/media/base/banner.webp');
  });

  it('uses updatedAt for lastmod and falls back to createdAt when unedited', () => {
    const createdAt = new Date('2025-05-01T10:00:00.000Z');
    const updatedAt = new Date('2026-06-15T12:30:00.000Z');

    expect(toMediaBaseDTO(buildMedia({ createdAt, updatedAt }) as any).updatedAt).toBe('2026-06-15T12:30:00.000Z');
    expect(toMediaBaseDTO(buildMedia({ createdAt, updatedAt: null }) as any).updatedAt).toBe(
      '2025-05-01T10:00:00.000Z',
    );
    expect(toMediaBaseDTO(buildMedia({ createdAt: undefined, updatedAt: undefined }) as any).updatedAt).toBeNull();
  });
});
