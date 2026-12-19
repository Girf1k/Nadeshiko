<script setup lang="ts">
import {
  mdiGrid,
  mdiMagnify,
  mdiChevronDown,
  mdiClose,
  mdiFormatListBulletedSquare,
  mdiArrowRight,
  mdiFormatListNumbered,
  mdiPencilOutline,
  mdiEyeOff,
  mdiPlus,
  mdiBookCheckOutline,
  mdiSortDescending,
  mdiOpenInNew,
  mdiPlaylistCheck,
} from '@mdi/js';
import { useTimeoutFn } from '@vueuse/core';
import type { Category, Media } from '@brigadasos/nadeshiko-sdk';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { userStore } from '@/stores/auth';
import { type MediaComprehensionStats, useVocabulary } from '~/composables/useVocabulary';
import { handleApiError } from '~/utils/apiError';
import { DEFAULT_OG_IMAGE_PATH } from '~/utils/metaTags';
import { reportError } from '~/utils/reportError';
import { mediaBrowsePath, mediaEpisodesPath } from '~/utils/routes';

const { t } = useI18n();
const { formatNumber } = useFormat();

useSeoMeta({
  title: () => t('seo.media.title'),
  ogTitle: () => t('seo.media.title'),
  description: () => t('seo.media.description'),
  ogDescription: () => t('seo.media.description'),
  ogImage: `${useRequestURL().origin}${DEFAULT_OG_IMAGE_PATH}`,
  twitterCard: 'summary_large_image',
  twitterTitle: () => t('seo.media.title'),
  twitterDescription: () => t('seo.media.description'),
});

const sdk = useNadeshikoSdk();
const router = useRouter();
const route = useRoute();
const localePath = useLocalePath();

useSchemaOrg([
  defineWebPage({ '@type': 'CollectionPage' }),
  defineBreadcrumb({
    itemListElement: [
      { name: t('navbar.buttons.home'), item: localePath('/') },
      { name: t('seo.media.title'), item: localePath('/media') },
    ],
  }),
]);

const { scrollToTop } = useQuerySync();
const { mediaName, language } = useMediaName();
const { hiddenMediaIds } = useHiddenMedia();
const { isCategoryHidden, hasHiddenCategories } = useHiddenCategories();
const user = userStore();

const mediaToEdit = ref<Media | null>(null);

const openEditModal = (mediaInfo: Media) => {
  mediaToEdit.value = mediaInfo;
};

const onEditSuccess = (updatedMedia: Media | null) => {
  if (!updatedMedia) return;
  const index = media.value.findIndex((m) => m.publicId === updatedMedia.publicId);
  const current = media.value[index];
  if (current) {
    media.value[index] = { ...current, ...updatedMedia };
  }
};

const onDeleteSuccess = (mediaPublicId: string) => {
  media.value = media.value.filter((m) => m.publicId !== mediaPublicId);
};

const secondaryMediaNames = (mediaInfo: Media) => {
  const namesByLanguage: Record<string, string> = {
    ENGLISH: mediaInfo?.nameEn || '',
    JAPANESE: mediaInfo?.nameJa || '',
    ROMAJI: mediaInfo?.nameRomaji || '',
  };

  const order = ['ENGLISH', 'JAPANESE', 'ROMAJI'];
  const secondary = order
    .filter((lang) => lang !== language.value)
    .map((lang) => namesByLanguage[lang])
    .filter(Boolean);

  return secondary.join(' - ');
};

const allowedFilterTypes = new Set<string>(['ANIME', 'JDRAMA', 'YOUTUBE', 'AUDIOBOOK']);
const pageSize = 28;

const normalizeView = (value: unknown) => (value === 'grid' ? 'grid' : 'list');
const normalizeQuery = (value: unknown) => (typeof value === 'string' ? value : '');
const normalizeCategory = (value: unknown): Category | '' => {
  const category = typeof value === 'string' ? value : '';
  return allowedFilterTypes.has(category) ? (category as Category) : '';
};

const currentView = computed(() => normalizeView(route.query.view));
const searchQuery = computed(() => normalizeQuery(route.query.query));
const filterCategory = computed(() => normalizeCategory(route.query.category));

// Changing search/category drops the opaque cursor and starts again at page one.
const pageCursor = computed(() => (typeof route.query.cursor === 'string' ? route.query.cursor : undefined));

const filterKeys = ['category', 'genre', 'year', 'season', 'format'] as const;
type FilterKey = (typeof filterKeys)[number];
type MediaBrowseParams = Partial<Record<FilterKey | 'view' | 'query', string>>;

const filters = computed(() => ({
  category: filterCategory.value,
  genre: normalizeQuery(route.query.genre),
  year: /^[1-9]\d{0,3}$/.test(normalizeQuery(route.query.year)) ? String(route.query.year) : '',
  season: normalizeQuery(route.query.season),
  format: normalizeQuery(route.query.format),
}));

const apiFilters = computed(() => ({
  category: filters.value.category || undefined,
  genre: filters.value.genre || undefined,
  year: Number(filters.value.year) || undefined,
  season: filters.value.season || undefined,
  format: filters.value.format || undefined,
}));

const buildQueryParams = (params: MediaBrowseParams = {}) => {
  const nextView = normalizeView(params.view ?? currentView.value);
  const nextQuery = normalizeQuery(params.query ?? searchQuery.value);
  const nextCategory = normalizeCategory(params.category ?? filterCategory.value);

  return {
    view: nextView,
    query: nextQuery || undefined,
    category: nextCategory || undefined,
    genre: (params.genre ?? filters.value.genre) || undefined,
    year: (params.year ?? filters.value.year) || undefined,
    season: (params.season ?? filters.value.season) || undefined,
    format: (params.format ?? filters.value.format) || undefined,
  };
};

// Crawlers do not scroll; a real next-page link also supports readers without JS.
// Use the initial response's opaque cursor, not appended pagination state or a guessed
// backend cursor format. Hide the link after scrolling appends a page.
// canonical.ts preserves cursor and category (and drops view), so omit view here to keep crawl URLs canonical.
const nextPageLink = computed(() => {
  const cursor = initialResponse.value?.cursor;
  if (!cursor) return null;
  const { view: _view, ...canonicalQuery } = buildQueryParams();
  return localePath({ path: '/media', query: { ...canonicalQuery, cursor } });
});

const categoryLinks = computed(() => [
  { key: '' as const, label: t('searchContainer.categoryAll'), to: localePath('/media') },
  { key: 'ANIME' as const, label: t('searchContainer.categoryAnime'), to: localePath({ path: '/media', query: { category: 'ANIME' } }) },
  { key: 'JDRAMA' as const, label: t('searchContainer.categoryLiveaction'), to: localePath({ path: '/media', query: { category: 'JDRAMA' } }) },
  { key: 'YOUTUBE' as const, label: t('searchContainer.categoryYoutube'), to: localePath({ path: '/media', query: { category: 'YOUTUBE' } }) },
  { key: 'AUDIOBOOK' as const, label: t('searchContainer.categoryAudiobook'), to: localePath({ path: '/media', query: { category: 'AUDIOBOOK' } }) },
]);

const updateUrl = async (params: MediaBrowseParams = {}) => {
  const nextQuery = buildQueryParams(params);
  await router.push({ query: nextQuery });
};

const media = ref<Media[]>([]);
const { hasMore, loadingMore, loadMore: fetchNextPage, seed: seedPagination } = useCursorPagination();

const {
  overview: vocabOverview,
  loading: vocabLoading,
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  mediaComprehension,
  paywallPrompt,
  loadOverview: loadVocabOverview,
  loadMediaComprehension,
  setComprehensionFilter,
} = useVocabulary();

const requestFetch =
  typeof useRequestFetch === 'function' ? useRequestFetch() : typeof $fetch === 'function' ? $fetch : null;

const {
  data: initialResponse,
  pending,
  error,
  refresh,
} = await useAsyncData(
  () => `search-media-${JSON.stringify([searchQuery.value, apiFilters.value, pageCursor.value])}`,
  async () => {
    const raw = await sdk.listMedia({
      query: searchQuery.value || undefined,
      take: pageSize,
      ...apiFilters.value,
      cursor: pageCursor.value,
    });
    const list = raw?.media ?? [];

    // Fetch personal comprehension during SSR as well so logged-in readers get 0 ms first paint with zero layout shift.
    let ssrOverview: typeof vocabOverview.value = null;
    let ssrMediaComp: Record<string, (typeof mediaComprehension.value)[string]> | null = null;
    if (requestFetch && user.isLoggedIn && list.length > 0) {
      try {
        const ov = vocabOverview.value ?? (await requestFetch<typeof vocabOverview.value>('/v1/user/vocabulary'));
        if (ov) {
          ssrOverview = ov;
          const hasProf =
            ov.enabled &&
            (ov.counts.known > 0 ||
              ov.counts.learning > 0 ||
              ov.counts.ignored > 0 ||
              ov.frequencyBootstrapRank !== null);
          if (hasProf) {
            const compRes = await requestFetch<{ media: Record<string, (typeof mediaComprehension.value)[string]> }>(
              '/v1/search/comprehension/media',
              {
                method: 'POST',
                body: { mediaPublicIds: list.map((m) => m.publicId) },
              },
            );
            ssrMediaComp = compRes?.media ?? null;
          }
        }
      } catch {
        // Non-blocking: client mount will retry if needed.
      }
    }

    return {
      options: raw?.filters,
      media: list,
      hasMore: raw?.pagination?.hasMore ?? false,
      cursor: raw?.pagination?.cursor ?? null,
      ssrOverview,
      ssrMediaComp,
    };
  },
  {
    server: true,
    lazy: false,
    default: () => ({
      options: undefined,
      media: [] as Media[],
      hasMore: false,
      cursor: null as string | null,
      ssrOverview: null as typeof vocabOverview.value,
      ssrMediaComp: null as Record<string, (typeof mediaComprehension.value)[string]> | null,
    }),
  },
);

const syncFromResponse = () => {
  media.value = initialResponse.value?.media ?? [];
  seedPagination(initialResponse.value);
  if (initialResponse.value?.ssrOverview) {
    vocabOverview.value = initialResponse.value.ssrOverview;
  }
  if (initialResponse.value?.ssrMediaComp) {
    mediaComprehension.value = {
      ...mediaComprehension.value,
      ...initialResponse.value.ssrMediaComp,
    };
  }
};

syncFromResponse();

if (import.meta.client) {
  const posthog = usePostHog();
  posthog?.capture('media_browsed', {
    category: filterCategory.value,
    search_query: searchQuery.value,
  });
}

watch(initialResponse, () => {
  syncFromResponse();
});

const showHidden = ref(false);
const sortByCoverage = ref(false);

// My list: the catalog titles on the reader's AniList / MAL list, fetched whole (the catalog itself is paginated).
const { isConnected: trackerConnected, load: loadTracker } = useTrackerSync();
const myListOnly = ref(false);
const myListMedia = ref<Media[] | null>(null);
const myListLoading = ref(false);

async function toggleMyList() {
  myListOnly.value = !myListOnly.value;
  usePostHog()?.capture('media_my_list_toggled', { on: myListOnly.value });
  if (!myListOnly.value || myListMedia.value !== null) return;
  myListLoading.value = true;
  try {
    const res = await $fetch<{ media: Media[] }>('/v1/user/connections/tracker/media');
    myListMedia.value = res.media;
  } catch (fetchError) {
    myListOnly.value = false;
    handleApiError('media:my-list-failed', fetchError);
  } finally {
    myListLoading.value = false;
  }
}

/** My list narrowed like the catalog: by the category picked and the name typed. */
const myListFiltered = computed(() => {
  const term = searchQuery.value.trim().toLowerCase();
  return (myListMedia.value ?? []).filter((m) => {
    if (filterCategory.value && m.category !== filterCategory.value) return false;
    const { genre, year, season, format } = apiFilters.value;
    if (genre && !m.genres?.includes(genre)) return false;
    if (year && m.seasonYear !== year) return false;
    if (season && m.seasonName !== season) return false;
    if (format && m.airingFormat !== format) return false;
    if (!term) return true;
    return [m.nameEn, m.nameJa, m.nameRomaji].some((name) => name?.toLowerCase().includes(term));
  });
});
const expandedDescriptions = ref<Record<string, boolean>>({});

function toggleDescription(publicId: string) {
  expandedDescriptions.value = {
    ...expandedDescriptions.value,
    [publicId]: !expandedDescriptions.value[publicId],
  };
}

function isMediaStatsLoading(publicId: string): boolean {
  if (!user.isLoggedIn) return false;
  if (mediaComprehension.value[publicId]) return false;
  return vocabLoading.value || (vocabEnabled.value && vocabHasProfile.value);
}

function categoryLabel(category: string | undefined): string {
  switch (category) {
    case 'ANIME':
      return t('searchContainer.categoryAnime');
    case 'JDRAMA':
      return t('searchContainer.categoryLiveaction');
    case 'YOUTUBE':
      return t('searchContainer.categoryYoutube');
    case 'AUDIOBOOK':
      return t('searchContainer.categoryAudiobook');
    default:
      return t('searchContainer.categoryAnime');
  }
}

function mediaReleaseLabel(mediaInfo: Media): string | null {
  if (mediaInfo.seasonYear) return String(mediaInfo.seasonYear);
  if (mediaInfo.startDate) return mediaInfo.startDate.slice(0, 4);
  return null;
}

/** Audiobook and YouTube covers are square, so the list card frames them square instead of as a poster. */
function hasSquareCover(mediaInfo: Media): boolean {
  return mediaInfo.category === 'AUDIOBOOK' || mediaInfo.category === 'YOUTUBE';
}

interface DifficultyTier {
  key: string;
  /** 1 (beginner) to 5 (expert): how many of the meter's steps are lit. */
  step: number;
  colorClass: string;
  barClass: string;
}

function difficultyTier(avgDifficulty: number | null | undefined): DifficultyTier | null {
  if (avgDifficulty === null || avgDifficulty === undefined) return null;
  if (avgDifficulty < 1400) return { key: 'beginner', step: 1, colorClass: 'text-emerald-400', barClass: 'bg-emerald-400' };
  if (avgDifficulty < 1850) return { key: 'easy', step: 2, colorClass: 'text-teal-400', barClass: 'bg-teal-400' };
  if (avgDifficulty < 2300) return { key: 'intermediate', step: 3, colorClass: 'text-amber-400', barClass: 'bg-amber-400' };
  if (avgDifficulty < 2750) return { key: 'hard', step: 4, colorClass: 'text-orange-400', barClass: 'bg-orange-400' };
  return { key: 'expert', step: 5, colorClass: 'text-rose-400', barClass: 'bg-rose-400' };
}

/** A title's difficulty, from the catalog row or the reader's coverage response. */
function cardDifficulty(mediaInfo: Media): DifficultyTier | null {
  return difficultyTier(mediaInfo.avgDifficulty ?? mediaComprehension.value[mediaInfo.publicId]?.avgDifficulty);
}

/** How many figures the card's strip shows: sentences always, the rest only when the title has them. */
function figureCount(mediaInfo: Media): number {
  return (
    1 +
    (cardStat(mediaInfo, 'wordCount') ? 1 : 0) +
    (cardStat(mediaInfo, 'characterCount') ? 1 : 0) +
    (cardDifficulty(mediaInfo) ? 1 : 0)
  );
}

function figureGridClass(mediaInfo: Media): string {
  return ['grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-2 sm:grid-cols-4'][figureCount(mediaInfo) - 1] ?? 'grid-cols-3';
}

/** The line before every figure but the first; four figures wrap to 2×2 on phones, so there only from `sm`. */
function figureDividerClass(mediaInfo: Media): string {
  return figureCount(mediaInfo) === 4 ? 'sm:border-l sm:border-hairline' : 'border-l border-hairline';
}

/** Characters per episode, chapter or video, rounded to the hundred; null for single-part titles. */
function charactersPerPart(mediaInfo: Media): number | null {
  const characters = cardStat(mediaInfo, 'characterCount');
  const parts = mediaInfo.episodeCount ?? 0;
  if (!characters || parts < 2) return null;
  return Math.round(characters / parts / 100) * 100;
}

function perPartKey(mediaInfo: Media): string {
  if (mediaInfo.category === 'AUDIOBOOK') return 'mediaBrowse.stats.perChapter';
  if (mediaInfo.category === 'YOUTUBE') return 'mediaBrowse.stats.perVideo';
  return 'mediaBrowse.stats.perEpisode';
}

/** No coverage to show yet, and the reader can get it: signed out, or signed in without a vocabulary. */
function showsCoverageSetup(mediaInfo: Media): boolean {
  if (mediaComprehension.value[mediaInfo.publicId]?.totalRated) return false;
  if (!user.isLoggedIn) return true;
  return vocabEnabled.value && !vocabHasProfile.value && !vocabLoading.value;
}

function openCoverageSetup() {
  usePostHog()?.capture('media_card_coverage_setup_clicked', { signed_in: user.isLoggedIn });
  if (!user.isLoggedIn) {
    useLoginModal().openLoginModal('smart_search');
    return;
  }
  void router.push(localePath('/tools/vocabulary'));
}

async function openMediaComprehension(mediaInfo: Media, targetLevel: 0 | 1 | 2) {
  trackMediaSelected(mediaInfo, `list-i${targetLevel}`);
  if (!user.isLoggedIn) {
    useLoginModal().openLoginModal('smart_search');
  } else if (
    isSmartSearchFilterAllowed(vocabOverview.value?.access, targetLevel) ||
    vocabOverview.value?.quota?.remaining !== 0
  ) {
    paywallPrompt.value = null;
    setComprehensionFilter(targetLevel, 'exact');
  } else {
    usePostHog()?.capture('smart_search_upgrade_clicked', { level: targetLevel, source: `media-list-i${targetLevel}` });
    paywallPrompt.value = { reason: 'upgrade', level: targetLevel };
  }
  await router.push(localePath(mediaBrowsePath(mediaInfo)));
}

function remainingSentenceCount(comp: { totalRated: number; i0Count: number; i1Count: number; i2Count?: number }): number {
  return Math.max(0, comp.totalRated - comp.i0Count - comp.i1Count - (comp.i2Count ?? 0));
}

function remainingSentencePct(comp: { knownSentencePct: number; i1SentencePct: number; i2SentencePct?: number }): number {
  return Math.max(0, 100 - comp.knownSentencePct - comp.i1SentencePct - (comp.i2SentencePct ?? 0));
}

type CardStatKey = 'wordCount' | 'uniqueWordCount' | 'characterCount' | 'avgSentenceLength';

/** A title's text figure from the catalog row, or from the reader's coverage response when the row lacks it. */
function cardStat(mediaInfo: Media, key: CardStatKey): number | null {
  return mediaInfo[key] ?? mediaComprehension.value[mediaInfo.publicId]?.[key] ?? null;
}

interface BreakdownBand {
  key: string;
  level: 0 | 1 | 2 | null;
  count: number;
  pct: number;
  label: string;
  tooltip: string;
  barClass: string;
  dotClass: string;
  countClass: string;
}

/** The four sentence bands of a title's coverage, in the bar's order; i+3 and beyond is not a filter. */
function breakdownBands(comp: MediaComprehensionStats): BreakdownBand[] {
  return [
    {
      key: 'i0',
      level: 0,
      count: comp.i0Count,
      pct: comp.knownSentencePct,
      label: t('mediaBrowse.stats.i0Sentences'),
      tooltip: t('mediaBrowse.stats.i0Tooltip'),
      barClass: 'bg-emerald-500/70',
      dotClass: 'bg-emerald-400',
      countClass: 'text-emerald-300',
    },
    {
      key: 'i1',
      level: 1,
      count: comp.i1Count,
      pct: comp.i1SentencePct,
      label: t('mediaBrowse.stats.i1Sentences'),
      tooltip: t('mediaBrowse.stats.i1Tooltip'),
      barClass: 'bg-sky-500/70',
      dotClass: 'bg-sky-400',
      countClass: 'text-sky-300',
    },
    ...(comp.i2Count !== undefined
      ? [
          {
            key: 'i2',
            level: 2 as const,
            count: comp.i2Count,
            pct: comp.i2SentencePct ?? 0,
            label: t('mediaBrowse.stats.i2Sentences'),
            tooltip: t('mediaBrowse.stats.i2Tooltip'),
            barClass: 'bg-amber-500/70',
            dotClass: 'bg-amber-400',
            countClass: 'text-amber-300',
          },
        ]
      : []),
    {
      key: 'i3plus',
      level: null,
      count: remainingSentenceCount(comp),
      pct: remainingSentencePct(comp),
      label: t('mediaBrowse.stats.i3PlusSentences'),
      tooltip: t('mediaBrowse.stats.i3PlusSentences'),
      barClass: 'bg-neutral-500/35',
      dotClass: 'bg-neutral-400/70',
      countClass: 'text-ink',
    },
  ];
}

function hasFooterLinks(mediaInfo: Media): boolean {
  const ext = mediaInfo.externalIds;
  return Boolean(
    user.isAdmin ||
      ext?.anilist ||
      ext?.mal ||
      ext?.tmdb ||
      ext?.imdb ||
      ext?.youtube ||
      ext?.asin,
  );
}

const filteredMedia = computed(() => {
  let list = myListOnly.value ? myListFiltered.value : media.value;

  if (!showHidden.value) {
    const hidden = new Set(hiddenMediaIds.value);
    // An explicitly requested category overrides category hiding, as on search.
    const dropsCategories = hasHiddenCategories.value && !filterCategory.value;
    if (hidden.size > 0 || dropsCategories) {
      list = list.filter(
        (m) => !hidden.has(m.publicId) && !(dropsCategories && m.category && isCategoryHidden(m.category)),
      );
    }
  }

  if (sortByCoverage.value && vocabEnabled.value && vocabHasProfile.value) {
    const comp = mediaComprehension.value;
    return [...list].sort((a, b) => {
      const sa = comp[a.publicId];
      const sb = comp[b.publicId];
      const pctA = sa && sa.totalRated > 0 ? sa.knownWordPct : -1;
      const pctB = sb && sb.totalRated > 0 ? sb.knownWordPct : -1;
      if (pctB !== pctA) return pctB - pctA;
      return (sb?.i1Count ?? 0) - (sa?.i1Count ?? 0);
    });
  }

  return list;
});

const hasHiddenMedia = computed(() => hiddenMediaIds.value.length > 0);
const hasHiddenContent = computed(() => hasHiddenMedia.value || hasHiddenCategories.value);

const loading = computed(() => pending.value);
const query = ref(searchQuery.value);

watch(searchQuery, (value) => {
  if (value !== query.value) {
    query.value = value;
  }
});

// Cancel pending URL pushes on unmount so they cannot navigate the reader back here.
const { start: scheduleUrlUpdate, stop: cancelUrlUpdate } = useTimeoutFn(
  (value: string) => {
    updateUrl({ query: value.trim() });
  },
  300,
  { immediate: false },
);

watch(query, (value) => {
  cancelUrlUpdate();
  if (value === searchQuery.value) {
    return;
  }

  scheduleUrlUpdate(value);
});

watch(error, (fetchError) => {
  if (fetchError) {
    reportError('media:list-fetch-failed', fetchError);
  }
});

const setGridView = () => {
  updateUrl({ view: 'grid' });
};

const setListView = () => {
  updateUrl({ view: 'list' });
};

const loadMore = async () => {
  const outcome = await fetchNextPage(async (cursor) => {
    try {
      const raw = await sdk.listMedia({
        cursor: cursor ?? undefined,
        query: searchQuery.value || undefined,
        take: pageSize,
        ...apiFilters.value,
      });
      return {
        media: raw?.media ?? [],
        hasMore: raw?.pagination?.hasMore ?? false,
        cursor: raw?.pagination?.cursor ?? null,
      };
    } catch (error) {
      // Report failed pagination rather than making it look like the end of the catalogue.
      handleApiError('media:load-more-failed', error, { toastKey: 'mediaBrowse.loadMoreError' });
      return null;
    }
  });

  if (outcome.status !== 'ok') return;
  media.value = [...media.value, ...outcome.page.media];
};

const filterOptions = computed(() => {
  const options = initialResponse.value?.options;
  return {
    category: [...allowedFilterTypes],
    genre: options?.genres ?? [],
    year: options?.years.map(String) ?? [],
    season: ['WINTER', 'SPRING', 'SUMMER', 'FALL'].filter((s) => options?.seasons.includes(s)),
    format: options?.formats ?? [],
  };
});
const activeFilters = computed(() => filterKeys.filter((key) => filters.value[key]));

function optionLabel(key: FilterKey, value: string) {
  if (key === 'category') return categoryLabel(value);
  if ((key === 'season' && ['WINTER', 'SPRING', 'SUMMER', 'FALL'].includes(value)) ||
      (key === 'format' && value === 'MOVIE')) return t(`mediaBrowse.filters.${value}`);
  return value.replaceAll('_', ' ');
}

function changeFilter(key: FilterKey, value: string) {
  cancelUrlUpdate();
  const params: MediaBrowseParams = { [key]: value, query: query.value.trim() };
  // Switching categories can invalidate a format or season specific to the previous catalog.
  if (key === 'category' && value) {
    Object.assign(params, { genre: '', year: '', season: '', format: '' });
  }
  updateUrl(params);
}

function clearFilters() {
  cancelUrlUpdate();
  if (!searchQuery.value) query.value = '';
  updateUrl({ category: '', genre: '', year: '', season: '', format: '', query: '' });
}

const trackMediaSelected = (mediaInfo: Media, viewMode: string) => {
  const posthog = usePostHog();
  posthog?.capture('media_selected', {
    media_id: mediaInfo.publicId,
    media_name: mediaName(mediaInfo),
    view_mode: viewMode,
  });
};

const onSentinelVisible = () => {
  if (hasMore.value && !loadingMore.value && !loading.value) {
    loadMore();
  }
};

watch([searchQuery, ...filterKeys.map((key) => () => filters.value[key])], () => {
  scrollToTop();
});

onMounted(async () => {
  if (user.isLoggedIn) void loadTracker();
  await loadVocabOverview();
  if (vocabEnabled.value && vocabHasProfile.value && filteredMedia.value.length > 0) {
    void loadMediaComprehension(filteredMedia.value.map((m) => m.publicId));
  }
});

watch(
  () => [filteredMedia.value.map((m) => m.publicId).join(','), vocabEnabled.value, vocabHasProfile.value] as const,
  ([, enabled, hasProf]) => {
    if (import.meta.client && enabled && hasProf && filteredMedia.value.length > 0) {
      void loadMediaComprehension(filteredMedia.value.map((m) => m.publicId));
    }
  },
);
</script>

<template>
  <div class="nd-page-narrow min-h-screen px-4 pb-6 pt-5 md:px-0 sm:pt-7">
      <div class="inline-flex justify-between items-center w-full mb-3">
        <h1 class="text-[2.5rem] font-extrabold dark:text-white pl-4 leading-tight relative before:content-[''] before:absolute before:left-0 before:top-1 before:bottom-1 before:w-1 before:bg-button-accent-main before:rounded-sm">
          {{ $t('animeList.fullListTitle') }}
        </h1>
      </div>
      <div class="catalog-filters mb-5 mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
        <label class="min-w-0">
          <span class="mb-2 block text-sm font-semibold text-ink">{{ t('mediaBrowse.filters.search') }}</span>
          <span class="relative flex items-center">
            <UiBaseIcon :path="mdiMagnify" class="pointer-events-none absolute left-3 text-ink-muted" size="19" />
            <input v-model="query" type="search" data-testid="media-search-input"
              class="catalog-field pl-9 pr-2 md:pl-10 md:pr-3" :placeholder="t('mediaBrowse.filters.placeholder')" />
          </span>
        </label>
        <label v-for="key in filterKeys" :key="key" class="min-w-0">
          <span class="mb-2 block text-sm font-semibold text-ink">{{ t(`mediaBrowse.filters.${key}`) }}</span>
          <span class="relative flex items-center">
            <select :value="filters[key]" :data-testid="`media-${key}-dropdown`"
              :disabled="!filterOptions[key].length && !filters[key]"
              class="catalog-field appearance-none truncate pl-3 pr-9 disabled:opacity-50"
              :class="{ selected: filters[key] }"
              @change="changeFilter(key, ($event.target as HTMLSelectElement).value)">
              <option value="">{{ key === 'category' ? t('searchContainer.categoryAll') : t('mediaBrowse.filters.any') }}</option>
              <option v-if="filters[key] && !filterOptions[key].includes(filters[key])" :value="filters[key]" selected>
                {{ optionLabel(key, filters[key]) }}
              </option>
              <option v-for="value in filterOptions[key]" :key="value" :value="value" :selected="filters[key] === value">{{ optionLabel(key, value) }}</option>
            </select>
            <UiBaseIcon :path="mdiChevronDown" class="pointer-events-none absolute right-2 text-ink-muted" size="19" />
          </span>
        </label>
      </div>
      <div class="mb-5 flex flex-wrap items-center gap-2">
        <button v-for="key in activeFilters" :key="key" type="button" @click="changeFilter(key, '')"
          class="inline-flex max-w-full items-center gap-1 rounded-md bg-brand/15 px-2.5 py-1 text-sm font-semibold text-brand hover:bg-brand/25">
          <span class="truncate">{{ optionLabel(key, filters[key]) }}</span>
          <UiBaseIcon :path="mdiClose" size="15" w="w-4" h="h-4" />
        </button>
        <button v-if="activeFilters.length || searchQuery" type="button" class="px-2 text-sm text-ink-muted hover:text-ink"
          @click="clearFilters">{{ t('mediaBrowse.filters.clear') }}</button>
        <button v-if="hasHiddenContent" type="button" class="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink"
          :aria-pressed="showHidden" @click="showHidden = !showHidden">
          <UiBaseIcon :path="mdiEyeOff" size="16" />
          {{ showHidden ? t('mediaBrowse.hideHiddenMedia') : t('mediaBrowse.showHiddenMedia') }}
        </button>
        <button
          v-if="vocabEnabled && vocabHasProfile"
          type="button"
          data-testid="media-sort-coverage-button"
          class="ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors"
          :class="
            sortByCoverage
              ? 'border-brand/70 bg-brand/10 text-brand'
              : 'border-hairline bg-button-primary-main text-ink-muted hover:bg-button-primary-hover hover:text-ink'
          "
          :aria-pressed="sortByCoverage"
          @click="sortByCoverage = !sortByCoverage"
        >
          <UiBaseIcon :path="mdiSortDescending" w="w-4" h="h-4" size="16" />
          <span>{{ t('mediaBrowse.sortByCoverage') }}</span>
        </button>
        <button
          v-if="trackerConnected"
          type="button"
          data-testid="media-my-list-button"
          class="ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors"
          :class="
            myListOnly
              ? 'border-brand/70 bg-brand/10 text-brand'
              : 'border-hairline bg-button-primary-main text-ink-muted hover:bg-button-primary-hover hover:text-ink'
          "
          :aria-pressed="myListOnly"
          :aria-busy="myListLoading"
          @click="toggleMyList"
        >
          <UiBaseIcon :path="mdiPlaylistCheck" w="w-4" h="h-4" size="16" />
          <span>{{ t('mediaBrowse.myList') }}</span>
        </button>
        <div class="ml-auto flex gap-1 rounded-lg bg-surface-lift p-1">
          <button v-for="view in (['grid', 'list'] as const)" :key="view" type="button"
            :data-testid="`${view}-view-button`" :aria-label="t(`mediaBrowse.filters.${view}`)"
            :aria-pressed="currentView === view" class="flex size-8 items-center justify-center rounded-md"
            :class="currentView === view ? 'bg-brand/15 text-brand' : 'text-ink-muted hover:text-ink'"
            @click="view === 'grid' ? setGridView() : setListView()">
            <UiBaseIcon :path="view === 'grid' ? mdiGrid : mdiFormatListBulletedSquare" size="20" />
          </button>
        </div>
      </div>
      <div
        v-if="vocabEnabled && !vocabHasProfile && currentView === 'grid'"
        data-testid="media-coverage-hook"
        class="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-hairline bg-button-primary-main px-4 py-3 text-sm"
      >
        <div class="flex items-center gap-2.5 text-ink">
          <UiBaseIcon :path="mdiBookCheckOutline" w="w-4" h="h-4" size="18" class="shrink-0 text-ink-muted" />
          <span>{{ t('mediaBrowse.coverageHookTitle') }}</span>
        </div>
        <NuxtLink
          :to="localePath(user.isLoggedIn ? '/tools/vocabulary' : '/mining/vocabulary')"
          class="nd-btn-accent inline-flex h-8 shrink-0 items-center px-3 text-xs font-semibold"
        >
          {{ t('mediaBrowse.coverageHookCta') }}
        </NuxtLink>
      </div>
      <div v-if="error && media.length === 0 && !loading" class="py-12 text-center text-sm" data-testid="media-load-error">
        <p class="text-red-400">{{ t('mediaBrowse.loadError') }}</p>
        <button
          type="button"
          class="mt-3 py-1.5 px-3 text-xs font-bold rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors"
          @click="refresh()"
        >
          {{ t('searchContainer.retryButton') }}
        </button>
      </div>
      <div
        v-else-if="!loading && !myListLoading && filteredMedia.length === 0"
        data-testid="media-empty"
        class="mt-4 flex flex-col items-center gap-3 rounded-xl border border-dashed border-hairline bg-surface/50 px-6 py-14 text-center"
      >
        <p class="text-base font-semibold text-ink">
          {{ searchQuery ? t('mediaBrowse.emptySearch', { query: searchQuery }) : t('mediaBrowse.empty') }}
        </p>
        <p class="max-w-md text-sm text-ink-muted">{{ t('mediaBrowse.requestHint') }}</p>
        <NuxtLink
          data-testid="media-empty-request-cta"
          :to="localePath(searchQuery ? { path: '/requests', query: { q: searchQuery } } : '/requests')"
          class="nd-btn-accent mt-1 inline-flex h-10 items-center gap-1.5 px-4"
        >
          <UiBaseIcon :path="mdiPlus" w="w-4" h="h-4" size="18" />
          <span>{{ t('mediaBrowse.requestCta') }}</span>
        </NuxtLink>
      </div>
      <div
        v-else-if="currentView === 'grid'"
        data-testid="media-grid"
        class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-4 lg:gap-5"
      >
        <div v-if="loading && filteredMedia.length === 0" v-for="i in pageSize" :key="i" class="flex flex-col items-center animate-pulse">
          <div class="relative w-full overflow-hidden rounded-lg bg-[rgb(var(--c-white)_/_0.06)] aspect-[2/3]"></div>
          <div class="mt-2 w-full h-4  rounded"></div>
        </div>

        <div
          v-if="!loading || filteredMedia.length > 0"
          v-for="(mediaInfo, index) in filteredMedia"
          :key="mediaInfo.publicId"
          data-testid="media-card-container"
          class="flex flex-col items-center"
        >
          <div
            class="relative w-full overflow-hidden rounded-lg shadow-lg transition-all bg-[rgb(var(--c-white)_/_0.06)] aspect-[2/3]"
          >
            <NuxtLink
              data-testid="media-card"
              class="absolute inset-0"
              :to="localePath(mediaBrowsePath(mediaInfo))"
              @click="trackMediaSelected(mediaInfo, 'grid')"
            >
              <MediaCover
                :media="mediaInfo"
                :alt="mediaName(mediaInfo) || mediaInfo.nameEn || mediaInfo.nameRomaji || mediaInfo.nameJa || 'Media cover image'"
              />
            </NuxtLink>
            <span v-if="mediaReleaseLabel(mediaInfo)" class="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/80 px-2 py-1 text-xs font-semibold text-white">
              {{ [optionLabel('format', mediaInfo.airingFormat || ''), mediaReleaseLabel(mediaInfo)].filter(Boolean).join(' · ') }}
            </span>
            <button type="button"
              v-if="user.isAdmin"
              class="absolute top-2 right-2 w-7 h-7 flex items-center justify-center rounded bg-neutral-900/70 text-white hover:bg-neutral-900/90 transition-colors"
              @click.stop="openEditModal(mediaInfo)"
            >
              <UiBaseIcon :path="mdiPencilOutline" w="w-4" h="h-4" size="16" />
            </button>
          </div>
          <NuxtLink :to="localePath(mediaBrowsePath(mediaInfo))" class="mt-2 text-center justify-center flex flex-col items-center">
            <h3 lang="ja" data-testid="media-card-title" class="text-sm text-center font-semibold line-clamp-2 dark:text-gray-100">
              {{ mediaName(mediaInfo) }}
            </h3>
          </NuxtLink>
          <div class="text-center mt-1 mb-5 justify-center flex flex-col items-center">
            <h3 class="text-sm text-center font-medium dark:text-gray-300">
              {{ formatNumber(mediaInfo.segmentCount) }} {{ $t('animeList.sentenceCount') }}
            </h3>
            <h3 class="text-sm text-center font-medium dark:text-gray-300">
              <NuxtLink
                v-if="mediaEpisodesPath(mediaInfo)"
                data-testid="media-card-episodes-link"
                :to="localePath(mediaEpisodesPath(mediaInfo) ?? '')"
                class="underline decoration-dotted underline-offset-2 hover:text-white"
              ><MediaCountLabel :media="mediaInfo" /></NuxtLink>
              <MediaCountLabel v-else :media="mediaInfo" />
            </h3>
            <div
              v-if="mediaComprehension[mediaInfo.publicId]?.totalRated"
              class="mt-1 flex flex-col items-center gap-1 w-full max-w-[140px]"
            >
              <p class="text-xs text-ink-muted tabular-nums">
                <span
                  class="font-medium"
                  :class="mediaComprehension[mediaInfo.publicId]!.knownWordPct >= 80 ? 'text-emerald-400' : 'text-ink'"
                >
                  {{ mediaComprehension[mediaInfo.publicId]!.knownWordPct }}%
                </span>
                <template v-if="mediaComprehension[mediaInfo.publicId]!.i1Count > 0">
                  <span> · </span>
                  <span class="text-sky-400">
                    {{ formatNumber(mediaComprehension[mediaInfo.publicId]!.i1Count) }} i+1
                  </span>
                </template>
              </p>
              <div class="h-1 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  class="h-full rounded-full transition-all"
                  :class="mediaComprehension[mediaInfo.publicId]!.knownWordPct >= 80 ? 'bg-emerald-400/80' : 'bg-sky-400/70'"
                  :style="{ width: `${mediaComprehension[mediaInfo.publicId]!.knownWordPct}%` }"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
      <div v-if="currentView === 'list'" class="tab-content">
        <div v-if="loading && filteredMedia.length === 0" v-for="i in pageSize" :key="i" class="w-full relative mb-4 animate-pulse">
          <div
            class="relative flex flex-col z-20 items-center sm:items-start sm:flex-row rounded-lg bg-[rgb(var(--c-white)_/_0.06)] transition-all"
          >
            <div class="relative flex-none w-[16em] h-[21em] bg-[rgb(var(--c-white)_/_0.06)] rounded-lg"></div>

            <div class="relative flex-auto p-6 z-10">
              <div class="h-6 bg-[rgb(var(--c-white)_/_0.06)] rounded mb-2"></div>
              <div class="h-4 bg-[rgb(var(--c-white)_/_0.06)] rounded w-3/4 mb-2"></div>
              <div class="h-4 bg-[rgb(var(--c-white)_/_0.06)] rounded w-1/2 mb-2"></div>
              <div class="h-4 bg-[rgb(var(--c-white)_/_0.06)] rounded w-1/4"></div>
            </div>
          </div>
        </div>
        <div
          v-if="filteredMedia.length > 0"
          v-for="(mediaInfo, index) in filteredMedia"
          :key="mediaInfo.publicId"
          data-testid="media-list-item"
          class="w-full relative mb-4"
        >
          <article class="flex flex-col gap-5 rounded-2xl border border-hairline bg-card-background p-4 sm:p-6">
            <!-- Header: the cover carries the card; title and the two actions sit beside it. -->
            <div class="flex flex-col gap-4 sm:flex-row sm:gap-6">
              <NuxtLink
                :to="localePath(mediaBrowsePath(mediaInfo))"
                data-testid="media-card-cover"
                class="relative block shrink-0 self-center overflow-hidden rounded-md bg-surface-lift shadow-lg shadow-black/40 ring-1 ring-white/10 sm:self-start"
                :class="hasSquareCover(mediaInfo) ? 'aspect-square w-40 sm:w-44' : 'aspect-[2/3] w-32 sm:w-36'"
                @click="trackMediaSelected(mediaInfo, 'list')"
              >
                <!-- Audiobook covers are square: in a square frame they fill it, with no blurred fill around them. -->
                <img
                  v-if="mediaInfo.category === 'AUDIOBOOK'"
                  :src="mediaInfo.coverUrl"
                  :alt="`Cover image for ${mediaName(mediaInfo) || mediaInfo.nameEn || mediaInfo.nameRomaji || mediaInfo.nameJa || 'media'}`"
                  loading="lazy"
                  class="absolute inset-0 size-full object-cover"
                />
                <MediaCover
                  v-else
                  :media="mediaInfo"
                  :alt="`Cover image for ${mediaName(mediaInfo) || mediaInfo.nameEn || mediaInfo.nameRomaji || mediaInfo.nameJa || 'media'}`"
                />
              </NuxtLink>

              <div class="flex min-w-0 flex-1 flex-col">
                <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-ink-muted tabular-nums">
                  <span class="font-medium text-ink">{{ categoryLabel(mediaInfo.category) }}</span>
                  <template v-if="mediaInfo.airingFormat && !hasSquareCover(mediaInfo)">
                    <span class="text-ink-faint">·</span>
                    <span>{{ optionLabel('format', mediaInfo.airingFormat) }}</span>
                  </template>
                  <template v-if="mediaReleaseLabel(mediaInfo)">
                    <span class="text-ink-faint">·</span>
                    <span>{{ mediaReleaseLabel(mediaInfo) }}</span>
                  </template>
                  <template v-if="mediaInfo.studio">
                    <span class="text-ink-faint">·</span>
                    <span>{{ mediaInfo.studio }}</span>
                  </template>
                </div>

                <NuxtLink
                  :to="localePath(mediaBrowsePath(mediaInfo))"
                  class="mt-1.5 block text-balance text-2xl font-bold leading-tight text-ink transition-colors hover:text-brand sm:text-[1.75rem]"
                  @click="trackMediaSelected(mediaInfo, 'list')"
                >
                  <span lang="ja" data-testid="media-card-title">{{ mediaName(mediaInfo) }}</span>
                </NuxtLink>

                <p v-if="secondaryMediaNames(mediaInfo)" lang="ja" class="mt-1 truncate text-sm text-ink-muted">
                  {{ secondaryMediaNames(mediaInfo) }}
                </p>
                <template v-if="trackerConnected">
                  <MediaTrackerStatus :media="mediaInfo" />
                  <MediaNextEpisode :media="mediaInfo" />
                </template>

                <div v-if="mediaInfo.description" class="mt-3 flex flex-col gap-1">
                  <p
                    class="text-pretty text-sm leading-relaxed text-ink-muted"
                    :class="expandedDescriptions[mediaInfo.publicId] ? 'whitespace-pre-line' : 'line-clamp-3'"
                  >
                    {{ mediaInfo.description }}
                  </p>
                  <button
                    v-if="mediaInfo.description.length > 100"
                    type="button"
                    class="self-start text-sm font-semibold text-ink transition-colors hover:text-brand"
                    @click.stop="toggleDescription(mediaInfo.publicId)"
                  >
                    {{ expandedDescriptions[mediaInfo.publicId] ? t('mediaBrowse.stats.viewLess') : t('mediaBrowse.stats.viewMore') }}
                  </button>
                </div>
                <div v-if="mediaInfo.genres && mediaInfo.genres.length > 0" class="mt-3 flex flex-wrap items-center gap-1.5">
                  <span
                    v-for="genre in mediaInfo.genres.slice(0, 6)"
                    :key="genre"
                    class="rounded-md bg-surface-lift px-2.5 py-1 text-xs font-medium text-ink-muted"
                  >
                    {{ genre }}
                  </span>
                  <span v-if="mediaInfo.genres.length > 6" class="px-1 text-xs text-ink-muted">
                    +{{ mediaInfo.genres.length - 6 }}
                  </span>
                </div>

              </div>
            </div>

            <!-- The reader's coverage: words known on the left, the sentence breakdown on the right. -->
            <div
              v-if="mediaComprehension[mediaInfo.publicId]?.totalRated"
              data-testid="media-card-coverage"
              class="grid gap-5 tabular-nums sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-8"
            >
              <div class="flex flex-col gap-2.5">
                <span class="text-sm font-semibold text-ink" :title="t('mediaBrowse.stats.coverageTooltip')">
                  {{ t('mediaBrowse.stats.vocabularyCoverage') }}
                </span>
                <div class="flex flex-col gap-1">
                  <div class="flex items-baseline justify-between text-sm">
                    <span class="text-ink-muted">{{ t('mediaBrowse.stats.allWords') }}</span>
                    <span class="font-semibold text-ink">{{ mediaComprehension[mediaInfo.publicId]?.knownWordPct }}%</span>
                  </div>
                  <div class="h-2 w-full overflow-hidden rounded-full bg-surface-lift">
                    <div
                      data-testid="media-card-coverage-bar"
                      class="h-full rounded-full bg-emerald-500/70"
                      :style="{ width: `${Math.min(100, mediaComprehension[mediaInfo.publicId]?.knownWordPct ?? 0)}%` }"
                    />
                  </div>
                </div>
                <div v-if="mediaComprehension[mediaInfo.publicId]?.uniqueWordPct !== undefined" class="flex flex-col gap-1">
                  <div class="flex items-baseline justify-between text-sm">
                    <span class="text-ink-muted">{{ t('mediaBrowse.stats.uniqueWords') }}</span>
                    <span class="font-semibold text-ink">{{ mediaComprehension[mediaInfo.publicId]?.uniqueWordPct }}%</span>
                  </div>
                  <div class="h-2 w-full overflow-hidden rounded-full bg-surface-lift">
                    <div
                      data-testid="media-card-unique-coverage-bar"
                      class="h-full rounded-full bg-emerald-500/45"
                      :style="{ width: `${Math.min(100, mediaComprehension[mediaInfo.publicId]?.uniqueWordPct ?? 0)}%` }"
                    />
                  </div>
                </div>
              </div>

              <div class="flex min-w-0 flex-col justify-center gap-2.5 tabular-nums">
                <div class="flex items-baseline justify-between gap-3">
                  <span class="text-sm font-semibold text-ink" :title="t('mediaBrowse.stats.breakdownTooltip')">
                    {{ t('mediaBrowse.stats.sentenceBreakdown') }}
                  </span>
                  <span data-testid="media-list-rated-total" class="text-xs text-ink-muted">
                    {{ t('mediaBrowse.stats.ratedSentences', { count: formatNumber(mediaComprehension[mediaInfo.publicId]?.totalRated ?? 0) }) }}
                  </span>
                </div>
                <div class="flex h-2 w-full gap-0.5 overflow-hidden rounded-full">
                  <span
                    v-for="band in breakdownBands(mediaComprehension[mediaInfo.publicId]!)"
                    v-show="band.pct > 0"
                    :key="band.key"
                    class="min-w-[3px]"
                    :class="band.barClass"
                    :style="{ width: `${band.pct}%` }"
                  />
                </div>
                <div class="grid grid-cols-1 gap-x-6 text-sm min-[480px]:grid-cols-[max-content_max-content]">
                  <template v-for="band in breakdownBands(mediaComprehension[mediaInfo.publicId]!)" :key="band.key">
                    <button
                      v-if="band.level !== null"
                      type="button"
                      :data-testid="`media-list-${band.key}-cta`"
                      :title="band.tooltip"
                      class="-mx-0.5 inline-flex items-center gap-2 rounded-md px-2 py-1 transition-colors hover:bg-surface-hover"
                      @click="openMediaComprehension(mediaInfo, band.level)"
                    >
                      <span class="size-2 rounded-full" :class="band.dotClass" />
                      <span class="font-semibold" :class="band.countClass">{{ formatNumber(band.count) }}</span>
                      <span class="text-ink-muted">{{ band.label }}</span>
                      <span class="text-xs text-ink-faint">{{ band.pct }}%</span>
                    </button>
                    <span
                      v-else
                      :data-testid="`media-list-${band.key}-row`"
                      class="-mx-0.5 inline-flex items-center gap-2 px-2 py-1"
                    >
                      <span class="size-2 rounded-full" :class="band.dotClass" />
                      <span class="font-semibold" :class="band.countClass">{{ formatNumber(band.count) }}</span>
                      <span class="text-ink-muted">{{ band.label }}</span>
                      <span class="text-xs text-ink-faint">{{ band.pct }}%</span>
                    </span>
                  </template>
                </div>
              </div>
            </div>
            <div
              v-else-if="showsCoverageSetup(mediaInfo)"
              data-testid="media-card-coverage-setup"
              class="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-lift/50 px-4 py-3"
            >
              <span class="text-sm font-semibold text-ink">{{ t('mediaBrowse.stats.vocabularyCoverage') }}</span>
              <button
                type="button"
                class="nd-btn inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold text-ink"
                @click="openCoverageSetup"
              >
                <UiBaseIcon :path="mdiBookCheckOutline" w="w-3.5" h="h-3.5" size="14" />
                {{ t('mediaBrowse.coverageHookCta') }}
              </button>
            </div>
            <div
              v-else-if="isMediaStatsLoading(mediaInfo.publicId)"
              class="grid gap-5 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-8"
            >
              <div class="flex flex-col gap-2.5">
                <div class="h-4 w-32 animate-pulse rounded bg-surface-lift" />
                <div class="h-2 w-full animate-pulse rounded-full bg-surface-lift" />
                <div class="h-2 w-full animate-pulse rounded-full bg-surface-lift" />
              </div>
              <div class="flex flex-col gap-2.5">
                <div class="h-4 w-40 animate-pulse rounded bg-surface-lift" />
                <div class="h-2 w-full animate-pulse rounded-full bg-surface-lift" />
                <div class="h-5 w-3/4 animate-pulse rounded bg-surface-lift" />
              </div>
            </div>

            <!-- Info strip, after Apple Books: small label, the figure, one detail under it. -->
            <dl
              data-testid="media-card-info"
              class="grid gap-y-4 border-t border-hairline pt-4 text-center tabular-nums"
              :class="figureGridClass(mediaInfo)"
            >
              <div class="flex flex-col items-center px-2">
                <dt class="text-[11px] font-semibold uppercase text-ink-muted">{{ t('mediaBrowse.stats.sentences') }}</dt>
                <dd class="mt-1 text-xl font-bold text-ink">{{ formatNumber(mediaInfo.segmentCount) }}</dd>
                <dd v-if="cardStat(mediaInfo, 'avgSentenceLength')" class="mt-0.5 text-xs text-ink-muted">
                  {{ t('mediaBrowse.stats.avgSentence') }} {{ cardStat(mediaInfo, 'avgSentenceLength') }} {{ t('mediaBrowse.stats.charsUnit') }}
                </dd>
              </div>
              <div
                v-if="cardStat(mediaInfo, 'wordCount')"
                data-testid="media-card-words"
                class="flex flex-col items-center px-2"
                :class="figureDividerClass(mediaInfo)"
              >
                <dt class="text-[11px] font-semibold uppercase text-ink-muted">{{ t('mediaBrowse.stats.wordCount') }}</dt>
                <dd class="mt-1 text-xl font-bold text-ink">{{ formatNumber(cardStat(mediaInfo, 'wordCount') ?? 0) }}</dd>
                <dd v-if="cardStat(mediaInfo, 'uniqueWordCount')" class="mt-0.5 text-xs text-ink-muted">
                  {{ t('mediaBrowse.stats.uniqueWords') }} {{ formatNumber(cardStat(mediaInfo, 'uniqueWordCount') ?? 0) }}
                </dd>
              </div>
              <div
                v-if="cardStat(mediaInfo, 'characterCount')"
                data-testid="media-card-characters"
                class="flex flex-col items-center px-2"
                :class="figureDividerClass(mediaInfo)"
              >
                <dt class="text-[11px] font-semibold uppercase text-ink-muted">{{ t('mediaBrowse.stats.characterCount') }}</dt>
                <dd class="mt-1 text-xl font-bold text-ink">{{ formatNumber(cardStat(mediaInfo, 'characterCount') ?? 0) }}</dd>
                <dd v-if="charactersPerPart(mediaInfo)" data-testid="media-card-chars-per-part" class="mt-0.5 text-xs text-ink-muted">
                  {{ t(perPartKey(mediaInfo), { count: formatNumber(charactersPerPart(mediaInfo) ?? 0) }) }}
                </dd>
              </div>
              <div
                v-if="cardDifficulty(mediaInfo)"
                data-testid="media-card-difficulty"
                class="flex flex-col items-center px-2"
                :class="figureDividerClass(mediaInfo)"
              >
                <dt class="text-[11px] font-semibold uppercase text-ink-muted">{{ t('mediaBrowse.stats.difficulty') }}</dt>
                <dd class="mt-1 text-xl font-bold" :class="cardDifficulty(mediaInfo)?.colorClass">
                  {{ t(`mediaBrowse.difficulty.${cardDifficulty(mediaInfo)?.key}`) }}
                </dd>
                <dd class="mt-1.5 flex gap-1" aria-hidden="true">
                  <span
                    v-for="step in 5"
                    :key="step"
                    class="h-1.5 w-4 rounded-full"
                    :class="step <= (cardDifficulty(mediaInfo)?.step ?? 0) ? cardDifficulty(mediaInfo)?.barClass : 'bg-surface-lift'"
                  />
                </dd>
              </div>
            </dl>

            <!-- Footer: outside links and edit on the left, the two actions on the right. -->
            <div class="flex flex-col-reverse gap-3 border-t border-hairline pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div
                v-if="hasFooterLinks(mediaInfo)"
                class="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs font-medium text-ink-muted"
              >
                <a
                  v-if="mediaInfo.externalIds?.anilist"
                  :href="anilistAnimeUrl(mediaInfo.externalIds.anilist)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.anilistButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.mal"
                  :href="malAnimeUrl(mediaInfo.externalIds.mal)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.malButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.tmdb"
                  :href="tmdbUrl(mediaInfo.externalIds.tmdb, mediaInfo.airingFormat)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.tmdbButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.imdb"
                  :href="imdbTitleUrl(mediaInfo.externalIds.imdb)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.imdbButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.youtube"
                  :href="youtubeChannelUrl(mediaInfo.externalIds.youtube)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.youtubeButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <a
                  v-if="mediaInfo.externalIds?.asin"
                  :href="audibleUrl(mediaInfo.externalIds.asin)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 hover:text-ink transition-colors"
                >
                  <span>{{ $t('animeList.audibleButton') }}</span>
                  <UiBaseIcon :path="mdiOpenInNew" w="w-3.5" h="h-3.5" size="13" />
                </a>

                <button
                  v-if="user.isAdmin"
                  type="button"
                  class="inline-flex items-center gap-1 text-ink-muted hover:text-amber-300 transition-colors"
                  @click.stop="openEditModal(mediaInfo)"
                >
                  <UiBaseIcon :path="mdiPencilOutline" w="w-3.5" h="h-3.5" size="13" />
                  <span>{{ $t('modalMediaEdit.editButton') }}</span>
                </button>
              </div>
              <span v-if="!hasFooterLinks(mediaInfo)" aria-hidden="true" />
              <div class="flex flex-col-reverse gap-2 sm:flex-row">
                <NuxtLink
                  v-if="mediaEpisodesPath(mediaInfo)"
                  data-testid="media-card-episodes-button"
                  :to="localePath(mediaEpisodesPath(mediaInfo) ?? '')"
                  class="nd-btn inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap px-5 text-sm font-semibold text-ink tabular-nums"
                >
                  <UiBaseIcon :path="mdiFormatListNumbered" w="w-4" h="h-4" size="16" />
                  <MediaCountLabel :media="mediaInfo" />
                </NuxtLink>
                <NuxtLink
                  :to="localePath(mediaBrowsePath(mediaInfo))"
                  class="nd-btn-accent inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap px-5 text-sm font-semibold"
                  @click="trackMediaSelected(mediaInfo, 'list')"
                >
                  <span>{{ t('mediaBrowse.stats.openSentences') }}</span>
                  <UiBaseIcon :path="mdiArrowRight" w="w-4" h="h-4" size="16" />
                </NuxtLink>
              </div>
            </div>
          </article>
        </div>
      </div>

      <div v-if="loadingMore" class="flex justify-center py-8">
        <div class="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-solid"></div>
      </div>

      <CommonInfiniteScrollObserver v-if="hasMore && !loading && !myListOnly" root-margin="200px" @intersect="onSentinelVisible" />

      <!-- Crawlable/no-JS pagination and category sub-indexes; hide next-page link after infinite scroll takes over. -->
      <div v-if="nextPageLink && media.length <= pageSize && !myListOnly" class="mt-6 text-center">
        <NuxtLink
          :to="nextPageLink"
          class="inline-block px-4 py-2 text-sm text-white/40 hover:text-white/70 transition-colors"
        >
          {{ $t('mediaBrowse.nextPage') }} &rarr;
        </NuxtLink>
      </div>

      <nav
        v-if="!myListOnly"
        aria-label="Media categories"
        data-testid="media-category-links"
        class="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-white/35"
      >
        <NuxtLink
          v-for="cat in categoryLinks"
          :key="cat.key || 'all'"
          :to="cat.to"
          :class="filterCategory === cat.key ? 'text-white/70 underline' : 'hover:text-white/60 transition-colors'"
        >
          {{ cat.label }}
        </NuxtLink>
      </nav>

      <MediaModalMediaEdit
        v-if="user.isAdmin"
        :media="mediaToEdit"
        @update:success="onEditSuccess"
        @delete:success="onDeleteSuccess"
        @close="mediaToEdit = null"
      />
    </div>
</template>

<style scoped>
@media (min-width: 1100px) {
  .catalog-filters {
    grid-template-columns: minmax(0, 1.65fr) repeat(2, minmax(0, 1.1fr)) minmax(0, .85fr) repeat(2, minmax(0, 1fr));
  }
}

.catalog-field {
  @apply h-11 w-full min-w-0 rounded-lg border border-hairline bg-surface-lift text-sm text-ink-muted shadow-sm transition-colors;
}

.catalog-field:focus-visible {
  @apply border-brand outline-none ring-2 ring-brand/25;
}

.catalog-field.selected, input.catalog-field {
  @apply text-ink;
}

select.catalog-field {
  cursor: pointer;
  color-scheme: dark;
}

.catalog-field:hover:not(:disabled) {
  @apply border-brand/50;
}
</style>
