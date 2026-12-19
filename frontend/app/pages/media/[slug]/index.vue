<script setup lang="ts">
import type { Media } from '@brigadasos/nadeshiko-sdk';
import { mdiArrowRight } from '@mdi/js';
import type { MediaEpisodeRow } from '~~/server/api/media/episodes/[publicId].get';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';
import {
  type EpisodeComprehensionStats,
  type MediaComprehensionStats,
  type SentenceComprehensionTotals,
  useVocabulary,
} from '~/composables/useVocabulary';
import { apiErrorStatus, isMissing } from '~/utils/apiError';
import { formatDuration, titleDifficulty } from '~/utils/episodePrep';
import { buildDefaultMetaTags } from '~/utils/metaTags';
import { episodeLabel } from '~/utils/media';
import { buildMediaPath, buildMediaSentencesPath, mediaEpisodePrepPath } from '~/utils/routes';

// Title overview (/media/<slug>): the title's sheet, summary stats, and its episodes/chapters list.
// Legacy /media/<slug>?episode=N links redirect to /media/<slug>/sentences?episode=N.

type SortKey = 'number' | 'easiest' | 'hardest' | 'shortest';

const SORT_KEYS: readonly SortKey[] = ['number', 'easiest', 'hardest', 'shortest'];

const openSource = usePrepOpenSource();

const { t } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const localePath = useLocalePath();
const { mediaName } = useMediaName();
const user = userStore();
const requestFetch = import.meta.server ? useRequestFetch() : $fetch;
const { titleStatus, load: loadTracker } = useTrackerSync();
const {
  overview: vocabOverview,
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  mediaComprehension,
  episodeComprehension,
  episodeComprehensionTotals,
  loadOverview,
  loadMediaComprehension,
  loadEpisodeComprehension,
} = useVocabulary();

const slug = computed(() => String(route.params.slug));

// Preserve legacy /media/<slug>?episode=N bookmarks by redirecting to /media/<slug>/sentences?episode=N.
if (route.query.episode !== undefined && route.query.episode !== null && `${route.query.episode}` !== '') {
  await navigateTo(
    { path: localePath(buildMediaSentencesPath(slug.value)), query: route.query },
    { redirectCode: 301, replace: true },
  );
}

// Same key as the sentences and episode pages, so moving between them reuses the lookup.
const { data: media } = await useAsyncData<Media | null>(
  () => `media-by-slug-${slug.value}`,
  () =>
    $fetch<Media>(`/api/media/by-slug/${encodeURIComponent(slug.value)}`).catch((error) => {
      if (isMissing(apiErrorStatus(error))) return null;
      throw error;
    }),
  { watch: [slug] },
);
if (!media.value) {
  throw createError({ statusCode: 404, statusMessage: 'Media Not Found' });
}
const current = media as Ref<Media>;

const [{ data: rows }, { data: stats }, { data: personal }] = await Promise.all([
  useAsyncData<MediaEpisodeRow[]>(
    () => `media-episodes-${media.value?.publicId ?? ''}`,
    () => $fetch<MediaEpisodeRow[]>(`/api/media/episodes/${current.value.publicId}`),
    { default: () => [] },
  ),
  // The figures are an enrichment: the list draws without them.
  useAsyncData<EpisodeStats[]>(
    () => `media-episode-stats-${media.value?.publicId ?? ''}`,
    () => $fetch<EpisodeStats[]>(`/api/media/episode-stats/${current.value.publicId}`).catch(() => []),
    { default: () => [] },
  ),
  // Preload personal vocabulary overview + title/per-episode coverage during SSR so logged-in readers get 0 ms first paint.
  useAsyncData(
    () => `media-overview-personal-${current.value.publicId}-${user.userId ?? 'guest'}`,
    async () => {
      if (!user.isLoggedIn) return { ov: null, mediaComp: null, episodes: null, totals: null };
      try {
        const ov = vocabOverview.value ?? (await requestFetch<typeof vocabOverview.value>('/v1/user/vocabulary'));
        if (!ov) return { ov: null, mediaComp: null, episodes: null, totals: null };
        const hasProf =
          ov.enabled &&
          (ov.counts.known > 0 ||
            ov.counts.learning > 0 ||
            ov.counts.ignored > 0 ||
            ov.frequencyBootstrapRank !== null);
        if (!hasProf) return { ov, mediaComp: null, episodes: null, totals: null };
        const cachedEp = episodeComprehension.value[current.value.publicId] ?? null;
        const cachedTotals = episodeComprehensionTotals.value[current.value.publicId] ?? null;
        const cachedMedia = mediaComprehension.value[current.value.publicId] ?? null;
        const [epRes, mediaRes] = await Promise.all([
          cachedEp
            ? Promise.resolve({ episodes: cachedEp, totals: cachedTotals ?? undefined })
            : requestFetch<{ episodes: Record<string, EpisodeComprehensionStats>; totals?: SentenceComprehensionTotals }>(
                '/v1/search/comprehension/media/episodes',
                { method: 'POST', body: { mediaPublicId: current.value.publicId } },
              ).catch(() => null),
          cachedMedia
            ? Promise.resolve({ media: { [current.value.publicId]: cachedMedia } })
            : requestFetch<{ media: Record<string, MediaComprehensionStats> }>('/v1/search/comprehension/media', {
                method: 'POST',
                body: { mediaPublicIds: [current.value.publicId] },
              }).catch(() => null),
        ]);
        return {
          ov,
          mediaComp: mediaRes?.media?.[current.value.publicId] ?? null,
          episodes: epRes?.episodes ?? null,
          totals: epRes?.totals ?? null,
        };
      } catch {
        return { ov: null, mediaComp: null, episodes: null, totals: null };
      }
    },
    { default: () => ({ ov: null, mediaComp: null, episodes: null, totals: null }) },
  ),
]);

if (personal.value?.ov && !vocabOverview.value) {
  vocabOverview.value = personal.value.ov;
}
if (personal.value?.mediaComp && !mediaComprehension.value[current.value.publicId]) {
  mediaComprehension.value = {
    ...mediaComprehension.value,
    [current.value.publicId]: personal.value.mediaComp,
  };
}
if (personal.value?.episodes && !episodeComprehension.value[current.value.publicId]) {
  episodeComprehension.value = {
    ...episodeComprehension.value,
    [current.value.publicId]: personal.value.episodes,
  };
}
if (personal.value?.totals && !episodeComprehensionTotals.value[current.value.publicId]) {
  episodeComprehensionTotals.value = {
    ...episodeComprehensionTotals.value,
    [current.value.publicId]: personal.value.totals,
  };
}

const publicId = computed(() => current.value.publicId);
const title = computed(() => mediaName(current.value));
const titlePath = computed(() => localePath(buildMediaPath(slug.value)));
const sentencesPath = computed(() => localePath(buildMediaSentencesPath(slug.value)));
const unitKey = computed(() =>
  current.value.category === 'YOUTUBE'
    ? 'animeList.videos'
    : current.value.category === 'AUDIOBOOK'
      ? 'animeList.chapters'
      : 'animeList.episodes',
);
const year = computed(() => current.value.seasonYear ?? current.value.startDate?.slice(0, 4) ?? null);

const showCoverage = computed(() => vocabEnabled.value && vocabHasProfile.value);
const coverage = computed(() => episodeComprehension.value[publicId.value] ?? null);
const titleComp = computed(() => mediaComprehension.value[publicId.value] ?? null);
const statsByEpisode = computed(() => new Map((stats.value ?? []).map((entry) => [entry.episode, entry])));

const titleProgress = computed(() => {
  if (!showCoverage.value) return null;
  const mc = titleComp.value;
  const cov = mc?.knownWordPct ?? null;
  const uniq =
    mc?.uniqueWordPct ??
    (mc?.uniqueWordCount && mc.uniqueKnownCount !== undefined ? (mc.uniqueKnownCount / mc.uniqueWordCount) * 100 : null);
  if (cov === null && uniq === null) return null;
  return {
    coverage: cov !== null ? Number(cov.toFixed(1)) : null,
    unique: uniq !== null ? Number(uniq.toFixed(1)) : null,
  };
});

const status = computed(() => titleStatus(publicId.value));
const progress = computed(() => status.value?.progress ?? 0);
const nextEpisode = computed(() => {
  const entry = status.value;
  return entry && (entry.status === 'WATCHING' || entry.status === 'PAUSED') ? entry.progress + 1 : null;
});
/** The last episode the spoiler guard shows: -1 hides the whole title, null hides nothing. */
const guardLimit = computed(() => {
  const entry = status.value;
  if (!entry?.hidden || entry.unlocked) return null;
  return entry.hidden === 'episodes' ? entry.progress : -1;
});

const sortKey = ref<SortKey>(SORT_KEYS.includes(route.query.sort as SortKey) ? (route.query.sort as SortKey) : 'number');

const allEpisodes = computed(() =>
  (rows.value ?? []).map((row) => {
    const number = row.episodeNumber;
    const own = coverage.value?.[String(number)] ?? null;
    const figures = statsByEpisode.value.get(number) ?? null;
    const limit = guardLimit.value;
    const uniquePct = own && own.uniqueWords > 0 ? Number(((own.uniqueKnown / own.uniqueWords) * 100).toFixed(1)) : null;
    const sentI0Pct =
      own && own.i0Count !== null && own.totalRated > 0 ? Math.round((own.i0Count / own.totalRated) * 100) : null;
    const sentI1Pct =
      own && own.i1Count !== null && own.totalRated > 0 ? Math.round((own.i1Count / own.totalRated) * 100) : null;
    return {
      number,
      label: episodeLabel(t, media.value, number),
      name: mediaName({ nameEn: row.titleEn ?? '', nameRomaji: row.titleRomaji ?? '', nameJa: row.titleJa ?? '' }),
      durationMs: row.lengthSeconds ? row.lengthSeconds * 1000 : (figures?.durationMs ?? 0),
      pct: own ? Number(own.knownWordPct.toFixed(1)) : null,
      uniquePct,
      sentI0Pct,
      sentI1Pct,
      i1Count: own?.i1Count ?? 0,
      figures,
      next: number === nextEpisode.value,
      seen: status.value ? number <= progress.value : false,
      locked: limit !== null && number > limit && number !== nextEpisode.value,
      path: localePath(buildMediaSentencesPath(slug.value, number)),
      prepPath: localePath(mediaEpisodePrepPath(slug.value, number)),
    };
  }),
);
type EpisodeView = (typeof allEpisodes.value)[number];

/** How easy an episode is: the reader's coverage, or the 5k-word estimate without a profile. */
const ease = (row: EpisodeView) => (showCoverage.value ? row.pct : (row.figures?.estimates.k5000 ?? null));

const episodes = computed(() => {
  const list = [...allEpisodes.value];
  const byNumber = (a: EpisodeView, b: EpisodeView) => a.number - b.number;
  if (sortKey.value === 'easiest') return list.sort((a, b) => (ease(b) ?? -1) - (ease(a) ?? -1) || byNumber(a, b));
  if (sortKey.value === 'hardest') return list.sort((a, b) => (ease(a) ?? 101) - (ease(b) ?? 101) || byNumber(a, b));
  if (sortKey.value === 'shortest') return list.sort((a, b) => a.durationMs - b.durationMs || byNumber(a, b));
  return list.sort(byNumber);
});

const hasFigures = computed(() => (stats.value?.length ?? 0) > 0);
const sortOptions = computed(() =>
  (hasFigures.value || showCoverage.value ? SORT_KEYS : (['number', 'shortest'] as const)).map((value) => ({
    value,
    label: t(`mediaEpisodes.sort.${value}`),
  })),
);

/** The title's own figures, from its episodes'. */
const totals = computed(() => {
  const figures = stats.value ?? [];
  const list = allEpisodes.value;
  const pcts = list.map((row) => row.pct).filter((pct): pct is number => pct !== null);
  return {
    durationMs: list.reduce((sum, row) => sum + row.durationMs, 0),
    words: figures.reduce((sum, entry) => sum + entry.words, 0),
    speed: figures.length ? Math.round(figures.reduce((sum, entry) => sum + entry.charsPerMinute, 0) / figures.length) : 0,
    difficulty: figures.length ? titleDifficulty(figures) : null,
    pct: showCoverage.value && pcts.length ? Math.round(pcts.reduce((sum, pct) => sum + pct, 0) / pcts.length) : null,
  };
});

function setSort(key: SortKey) {
  sortKey.value = key;
  void navigateTo({ query: { ...route.query, sort: key === 'number' ? undefined : key } }, { replace: true });
}

const formatSpeed = (value: number) => t('mediaEpisodes.charsPerMinute', { count: formatNumber(value) });

onMounted(() => {
  if (!userStore().isLoggedIn) return;
  void loadTracker();
  if (!vocabOverview.value) void loadOverview();
});

if (import.meta.client) {
  watch(
    () => [publicId.value, showCoverage.value] as const,
    ([id, shown]) => {
      if (shown) {
        void loadEpisodeComprehension(id);
        void loadMediaComprehension([id]);
      }
    },
    { immediate: true },
  );
}

useHead(
  computed(() =>
    buildDefaultMetaTags(
      `${title.value} · ${t(unitKey.value)}`,
      `${title.value}: ${t(unitKey.value)} · ${formatNumber(current.value.segmentCount)} ${t('animeList.sentenceCount')}`,
    ),
  ),
);

useSchemaOrg(
  computed(() => [
    defineWebPage({ '@type': 'CollectionPage' }),
    defineBreadcrumb({
      itemListElement: [
        { name: t('navbar.buttons.home'), item: localePath('/') },
        { name: t('seo.media.title'), item: localePath('/media') },
        { name: title.value, item: titlePath.value },
      ],
    }),
  ]),
);
</script>

<template>
  <div class="nd-page-studio min-h-dvh px-4 pb-8 pt-5 md:px-0 sm:pt-7">
    <section
      data-testid="media-episodes-sheet"
      class="grid grid-cols-[6rem_minmax(0,1fr)] gap-4 rounded-lg border border-hairline bg-card-background p-4 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-5"
    >
      <div class="flex flex-col gap-3 self-start">
        <div class="relative aspect-[2/3] overflow-hidden rounded-md bg-control-hover">
          <MediaCover :media="current" :alt="title" />
        </div>
        <div v-if="titleProgress" data-testid="media-overview-progress" class="flex flex-col gap-2">
          <div v-if="titleProgress.coverage !== null" class="flex flex-col gap-1">
            <div class="flex items-baseline justify-between gap-1 text-[11px] tabular-nums">
              <span class="text-ink-muted">{{ $t('mediaEpisodes.coverage') }}</span>
              <span class="font-semibold text-ink">{{ titleProgress.coverage }}%</span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-control-hover">
              <div class="h-full rounded-full" style="background:light-dark(#527988,#6ea0b5)" :style="{ width: `${titleProgress.coverage}%` }" />
            </div>
          </div>
          <div v-if="titleProgress.unique !== null" class="flex flex-col gap-1">
            <div class="flex items-baseline justify-between gap-1 text-[11px] tabular-nums">
              <span class="text-ink-muted">{{ $t('mediaEpisodes.unique') }}</span>
              <span class="font-semibold text-ink">{{ titleProgress.unique }}%</span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-control-hover">
              <div class="h-full rounded-full" style="background:light-dark(#527988,#6ea0b5);opacity:0.8" :style="{ width: `${titleProgress.unique}%` }" />
            </div>
          </div>
        </div>
      </div>

      <div class="contents sm:block">
        <div class="mb-3 min-w-0">
          <p v-if="year" class="text-xs font-semibold tabular-nums text-ink-faint">{{ year }}</p>
          <h1 class="text-lg font-semibold leading-snug text-balance text-ink sm:text-xl">
            {{ title }}
          </h1>
          <p v-if="current.description" data-testid="media-episodes-synopsis" class="mt-1.5 hidden max-w-3xl text-sm leading-relaxed text-pretty text-ink-muted line-clamp-3 sm:block">
            {{ current.description }}
          </p>
        </div>
        <p v-if="current.description" class="col-span-2 text-[13px] leading-relaxed text-pretty text-ink-muted line-clamp-4 sm:hidden">
          {{ current.description }}
        </p>
        <dl
          data-testid="media-episodes-summary"
          class="col-span-2 grid grid-cols-2 gap-x-5 sm:mb-4 gap-y-1 text-[13px] sm:col-span-1 sm:grid-cols-3 sm:gap-x-8 sm:text-sm"
        >
          <div v-if="totals.pct !== null" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('episodePrep.understand') }}</dt>
            <dd class="font-medium tabular-nums text-ink">{{ totals.pct }}%</dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-ink-faint first-letter:uppercase">{{ $t(unitKey) }}</dt>
            <dd class="font-medium tabular-nums text-ink">{{ formatNumber(allEpisodes.length) }}</dd>
          </div>
          <div v-if="totals.durationMs" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('mediaEpisodes.duration') }}</dt>
            <dd class="font-medium tabular-nums text-ink">{{ formatDuration(totals.durationMs) }}</dd>
          </div>
          <div v-if="totals.words" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('episodePrep.words') }}</dt>
            <dd class="font-medium tabular-nums text-ink">{{ formatNumber(totals.words) }}</dd>
          </div>
          <div v-if="totals.speed" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('mediaEpisodes.speed') }}</dt>
            <dd class="font-medium tabular-nums text-ink">{{ formatSpeed(totals.speed) }}</dd>
          </div>
          <div v-if="totals.difficulty" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('mediaEpisodes.difficultyLabel') }}</dt>
            <dd class="font-medium text-ink"><MediaDifficultyDots :level="totals.difficulty" show-label /></dd>
          </div>
        </dl>
        <div class="col-span-2 flex flex-wrap gap-2 sm:col-span-1">
          <NuxtLink :to="sentencesPath" data-testid="media-overview-sentences" class="nd-btn-accent">
            <span>{{ $t('episodePrep.watch') }}</span>
            <UiBaseIcon :path="mdiArrowRight" size="16" />
          </NuxtLink>
        </div>
      </div>
    </section>

    <div class="mt-7 mb-3 flex flex-wrap items-center justify-between gap-2.5">
      <h2 class="text-base font-semibold text-ink first-letter:uppercase">
        {{ $t(unitKey) }}<span class="ms-1.5 text-sm font-medium tabular-nums text-ink-faint">{{ formatNumber(episodes.length) }}</span>
      </h2>
      <UiSelectMenu
        :model-value="sortKey"
        test-id="media-episodes-sort"
        :label="$t('episodePrep.sortLabel')"
        :options="sortOptions"
        align="end"
        @update:model-value="setSort"
      />
    </div>

    <!-- Unified card-row episode list (smooth whole-row hover, zero cell seams) -->
    <div v-if="episodes.length" data-testid="media-episodes-table">
      <div class="mb-1.5 flex items-center gap-3 px-3.5 text-xs font-medium text-ink-faint sm:px-4">
        <span class="min-w-0 flex-1">{{ $t('mediaEpisodes.episode') }}</span>
        <template v-if="showCoverage">
          <span class="w-28 shrink-0 text-end">{{ $t('mediaEpisodes.coverage') }}</span>
          <span class="hidden w-20 shrink-0 text-end sm:block">{{ $t('mediaEpisodes.unique') }}</span>
          <span class="hidden w-28 shrink-0 text-end lg:block">{{ $t('mediaEpisodes.sentences') }}</span>
        </template>
        <span class="hidden w-20 shrink-0 whitespace-nowrap text-end sm:block">{{ $t('mediaEpisodes.duration') }}</span>
        <template v-if="hasFigures">
          <span class="hidden w-16 shrink-0 text-end md:block">{{ $t('episodePrep.words') }}</span>
          <span class="hidden w-16 shrink-0 text-end md:block">{{ $t('mediaEpisodes.distinct') }}</span>
          <span class="hidden w-24 shrink-0 text-end lg:block">{{ $t('mediaEpisodes.speed') }}</span>
          <span class="w-16 shrink-0 text-end">{{ $t('mediaEpisodes.difficultyLabel') }}</span>
        </template>
      </div>
      <ul class="flex flex-col gap-1.5">
        <li
          v-for="row in episodes"
          :key="row.number"
          data-testid="media-episodes-row"
          :data-episode="row.number"
          :data-locked="row.locked ? 'true' : undefined"
        >
          <NuxtLink
            :to="row.prepPath"
            data-testid="media-episodes-link"
            class="flex min-h-[46px] items-center gap-3 rounded-lg border border-hairline bg-card-background px-3.5 py-2.5 text-sm tabular-nums transition-colors hover:border-ink-faint/40 hover:bg-control-hover sm:px-4"
            @click="openSource = 'list'"
          >
            <span class="min-w-0 flex-1 truncate font-medium text-ink">
              {{ row.label }}
              <span v-if="row.next" data-testid="media-episodes-next" class="ms-2 text-[11px] font-semibold uppercase text-brand">
                {{ $t('mediaEpisodes.next') }}
              </span>
              <span v-else-if="row.seen" data-testid="media-episodes-seen" class="ms-2 text-[11px] font-semibold uppercase text-ink-faint">
                {{ $t('mediaEpisodes.seen') }}
              </span>
            </span>
            <template v-if="showCoverage">
              <span class="flex w-28 shrink-0 items-center justify-end gap-2">
                <template v-if="row.pct !== null">
                  <span data-testid="media-episodes-pct" class="font-medium text-ink">{{ row.pct }}%</span>
                  <span class="hidden h-1.5 w-12 overflow-hidden rounded-full bg-control-hover sm:block">
                    <span class="block h-full rounded-full" style="background:light-dark(#527988,#6ea0b5)" :style="{ width: `${row.pct}%` }" />
                  </span>
                </template>
                <span v-else class="text-ink-faint">–</span>
              </span>
              <span class="hidden w-20 shrink-0 text-end text-ink-muted sm:block">
                {{ row.uniquePct !== null ? `${row.uniquePct}%` : '–' }}
              </span>
              <span class="hidden w-28 shrink-0 items-center justify-end gap-2 lg:flex">
                <template v-if="row.sentI0Pct !== null">
                  <span class="font-medium text-ink">{{ row.sentI0Pct }}%</span>
                  <span class="flex h-1.5 w-12 overflow-hidden rounded-full bg-control-hover">
                    <span class="block h-full" style="background:light-dark(#2e7d63,#52b788)" :style="{ width: `${row.sentI0Pct}%` }" />
                    <span
                      v-if="row.sentI1Pct"
                      class="block h-full"
                      style="background:light-dark(#527988,#6ea0b5)"
                      :style="{ width: `${Math.min(100 - row.sentI0Pct, row.sentI1Pct)}%` }"
                    />
                  </span>
                </template>
                <span v-else class="text-ink-faint">–</span>
              </span>
            </template>
            <span class="hidden w-20 shrink-0 whitespace-nowrap text-end text-ink sm:block">
              {{ row.durationMs ? formatDuration(row.durationMs) : '–' }}
            </span>
            <template v-if="hasFigures">
              <span class="hidden w-16 shrink-0 text-end text-ink md:block">{{ row.figures ? formatNumber(row.figures.words) : '–' }}</span>
              <span class="hidden w-16 shrink-0 text-end text-ink md:block">{{ row.figures ? formatNumber(row.figures.uniqueWords) : '–' }}</span>
              <span class="hidden w-24 shrink-0 text-end text-ink lg:block">{{ row.figures ? formatSpeed(row.figures.charsPerMinute) : '–' }}</span>
              <span class="flex w-16 shrink-0 justify-end">
                <MediaDifficultyDots v-if="row.figures" data-testid="media-episodes-difficulty" :level="row.figures.difficulty" />
              </span>
            </template>
          </NuxtLink>
        </li>
      </ul>
    </div>

    <p v-else class="py-10 text-center text-sm text-ink-faint">{{ $t('episodePrep.noMatch') }}</p>
  </div>
</template>
