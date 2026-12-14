<script setup lang="ts">
import type { Media } from '@brigadasos/nadeshiko-sdk';
import type { MediaEpisodeRow } from '~~/server/api/media/episodes/[publicId].get';
import { useVocabulary } from '~/composables/useVocabulary';
import { apiErrorStatus, isMissing } from '~/utils/apiError';
import { buildDefaultMetaTags } from '~/utils/metaTags';
import { episodeLabel } from '~/utils/media';
import { buildMediaPath } from '~/utils/routes';

// Every episode of one title with its sentence count and, for readers with a vocabulary profile, their coverage of
// it (task 67). A row opens that episode on the title page; its i+1 count opens it with the i+1 filter on.

type SortKey = 'number' | 'coverage';

const NuxtLinkComponent = resolveComponent('NuxtLink');

const { t } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const localePath = useLocalePath();
const { mediaName } = useMediaName();
const { titleStatus, load: loadTracker } = useTrackerSync();
const { openEpisodeI1 } = useEpisodePractice();
const {
  overview: vocabOverview,
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  episodeComprehension,
  loadOverview,
  loadEpisodeComprehension,
} = useVocabulary();

const slug = computed(() => String(route.params.slug));

// Same key as the title page, so moving between the two reuses the lookup.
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
// The 404 above leaves a title for the rest of setup.
const current = media as Ref<Media>;

const { data: rows } = await useAsyncData<MediaEpisodeRow[]>(
  () => `media-episodes-${media.value?.publicId ?? ''}`,
  () => $fetch<MediaEpisodeRow[]>(`/api/media/episodes/${current.value.publicId}`),
  { default: () => [] },
);

const publicId = computed(() => current.value.publicId);
const title = computed(() => mediaName(current.value));
const titlePath = computed(() => localePath(buildMediaPath(slug.value)));
const unitKey = computed(() =>
  current.value.category === 'YOUTUBE'
    ? 'animeList.videos'
    : current.value.category === 'AUDIOBOOK'
      ? 'animeList.chapters'
      : 'animeList.episodes',
);

const showCoverage = computed(() => vocabEnabled.value && vocabHasProfile.value);
const coverage = computed(() => episodeComprehension.value[publicId.value] ?? null);

const status = computed(() => titleStatus(publicId.value));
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

const sortKey = ref<SortKey>(route.query.sort === 'coverage' ? 'coverage' : 'number');
const find = ref('');

const episodes = computed(() => {
  const list = (rows.value ?? []).map((row) => {
    const number = row.episodeNumber;
    const stats = coverage.value?.[String(number)] ?? null;
    const rated = stats?.totalRated ?? 0;
    const share = (count: number) => (rated > 0 ? (count / rated) * 100 : 0);
    const i3Count = stats ? Math.max(0, rated - stats.i0Count - stats.i1Count - stats.i2Count) : 0;
    const limit = guardLimit.value;
    return {
      number,
      label: episodeLabel(t, media.value, number),
      name: mediaName({ nameEn: row.titleEn ?? '', nameRomaji: row.titleRomaji ?? '', nameJa: row.titleJa ?? '' }),
      minutes: row.lengthSeconds ? Math.round(row.lengthSeconds / 60) : null,
      sentences: row.segmentCount,
      pct: stats ? Math.round(stats.knownWordPct) : null,
      i1Count: stats?.i1Count ?? 0,
      bands: stats
        ? [
            { key: 'i0', pct: share(stats.i0Count), count: stats.i0Count, label: t('mediaBrowse.stats.i0Sentences'), class: 'bg-emerald-500/65' },
            { key: 'i1', pct: share(stats.i1Count), count: stats.i1Count, label: t('mediaBrowse.stats.i1Sentences'), class: 'bg-sky-500/65' },
            { key: 'i2', pct: share(stats.i2Count), count: stats.i2Count, label: t('mediaBrowse.stats.i2Sentences'), class: 'bg-amber-500/65' },
            { key: 'i3', pct: share(i3Count), count: i3Count, label: t('mediaBrowse.stats.i3PlusSentences'), class: 'bg-neutral-500/50' },
          ].filter((band) => band.count > 0)
        : [],
      next: number === nextEpisode.value,
      locked: limit !== null && number > limit && number !== nextEpisode.value,
      path: localePath(buildMediaPath(slug.value, number)),
    };
  });

  const query = find.value.trim();
  const filtered = query
    ? list.filter((row) => String(row.number).startsWith(query) || row.name.toLowerCase().includes(query.toLowerCase()))
    : list;

  return sortKey.value === 'coverage' && showCoverage.value
    ? [...filtered].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || a.number - b.number)
    : [...filtered].sort((a, b) => a.number - b.number);
});

function setSort(key: SortKey) {
  sortKey.value = key;
  void navigateTo({ query: { ...route.query, sort: key === 'coverage' ? 'coverage' : undefined } }, { replace: true });
}

function practice(row: (typeof episodes.value)[number]) {
  openEpisodeI1(publicId.value, row.number, { source: 'episode-page', peek: row.next, path: row.path });
}

onMounted(() => {
  if (!userStore().isLoggedIn) return;
  void loadTracker();
  if (!vocabOverview.value) void loadOverview();
});

if (import.meta.client) {
  watch(
    () => [publicId.value, showCoverage.value] as const,
    ([id, shown]) => {
      if (shown) void loadEpisodeComprehension(id);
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
        { name: t(unitKey.value), item: route.path },
      ],
    }),
  ]),
);
</script>

<template>
  <div class="nd-page-narrow min-h-screen px-4 pb-6 pt-5 md:px-0 sm:pt-7">
    <NuxtLink
      :to="titlePath"
      data-testid="media-episodes-back"
      class="text-sm text-ink-muted transition-colors hover:text-ink"
    >
      ← {{ title }}
    </NuxtLink>
    <h1
      class="relative mt-1 mb-4 pl-4 text-[2.5rem] font-extrabold leading-tight text-balance dark:text-white before:absolute before:top-1 before:bottom-1 before:left-0 before:w-1 before:rounded-sm before:bg-button-accent-main before:content-['']"
    >
      {{ $t(unitKey) }}
    </h1>

    <div class="mb-3 flex flex-wrap items-center gap-2">
      <input
        v-model="find"
        data-testid="media-episodes-find"
        inputmode="search"
        class="nd-input h-10 min-w-0 flex-1 text-sm"
        :placeholder="$t('mediaEpisodes.find')"
        :aria-label="$t('mediaEpisodes.find')"
      />
      <div v-if="showCoverage" class="nd-segmented flex gap-0.5 rounded-md border border-hairline p-0.5 text-xs">
        <button
          type="button"
          data-testid="media-episodes-sort-number"
          :aria-pressed="sortKey === 'number'"
          class="rounded px-2.5 py-1.5 transition-colors motion-reduce:transition-none"
          :class="sortKey === 'number' ? 'bg-control-hover font-semibold text-ink shadow-sm' : 'text-ink-faint hover:text-ink'"
          @click="setSort('number')"
        >
          {{ $t('mediaEpisodes.sortNumber') }}
        </button>
        <button
          type="button"
          data-testid="media-episodes-sort-coverage"
          :aria-pressed="sortKey === 'coverage'"
          class="rounded px-2.5 py-1.5 transition-colors motion-reduce:transition-none"
          :class="sortKey === 'coverage' ? 'bg-control-hover font-semibold text-ink shadow-sm' : 'text-ink-faint hover:text-ink'"
          @click="setSort('coverage')"
        >
          {{ $t('mediaBrowse.sortByCoverage') }}
        </button>
      </div>
    </div>

    <div class="overflow-hidden rounded-lg border border-hairline bg-card-background">
      <div
        class="hidden items-center gap-3 border-b border-hairline px-3 py-2 text-xs font-medium text-ink-muted md:grid"
        :class="showCoverage ? 'grid-cols-[minmax(0,1fr)_5rem_7rem_minmax(0,12rem)_5rem]' : 'grid-cols-[minmax(0,1fr)_5rem]'"
      >
        <span>{{ $t(unitKey) }}</span>
        <span class="text-right">{{ $t('mediaBrowse.stats.sentences') }}</span>
        <template v-if="showCoverage">
          <span>{{ $t('mediaBrowse.stats.allWords') }}</span>
          <span>{{ $t('mediaBrowse.stats.sentenceBreakdown') }}</span>
          <span class="text-right">i+1</span>
        </template>
      </div>

      <ul>
        <li
          v-for="row in episodes"
          :key="row.number"
          data-testid="media-episodes-row"
          :data-episode="row.number"
          :data-locked="row.locked ? 'true' : undefined"
          class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 border-b border-hairline px-3 py-2.5 last:border-b-0"
          :class="[
            showCoverage ? 'md:grid-cols-[minmax(0,1fr)_5rem_7rem_minmax(0,12rem)_5rem]' : 'md:grid-cols-[minmax(0,1fr)_5rem]',
            row.next ? 'bg-brand/10' : '',
            row.locked ? 'opacity-40' : '',
          ]"
        >
          <component
            :is="row.locked ? 'span' : NuxtLinkComponent"
            :to="row.locked ? undefined : row.path"
            class="min-w-0"
            :class="row.locked ? 'cursor-not-allowed' : 'group'"
          >
            <span class="flex items-baseline gap-2">
              <span class="shrink-0 text-sm font-semibold tabular-nums text-ink group-hover:underline">{{ row.label }}</span>
              <span
                v-if="row.next"
                data-testid="media-episodes-next"
                class="shrink-0 text-xs font-medium text-brand"
              >{{ $t('mediaEpisodes.next') }}</span>
              <span v-if="row.minutes" class="shrink-0 text-xs tabular-nums text-ink-faint">{{ row.minutes }} min</span>
            </span>
            <span v-if="row.name" class="block truncate text-xs text-ink-muted">{{ row.name }}</span>
          </component>

          <span class="text-right text-sm tabular-nums text-ink-muted">{{ formatNumber(row.sentences) }}</span>

          <template v-if="showCoverage">
            <span class="flex items-center gap-2">
              <span
                class="w-10 shrink-0 text-sm font-semibold tabular-nums"
                :class="row.pct !== null && row.pct >= 80 ? 'text-emerald-400' : 'text-ink'"
              >{{ row.pct !== null ? `${row.pct}%` : '–' }}</span>
              <span class="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-control md:block">
                <span class="block h-full rounded-full bg-emerald-500/65" :style="{ width: `${row.pct ?? 0}%` }" />
              </span>
            </span>

            <span class="order-last col-span-2 flex h-2 w-full gap-0.5 overflow-hidden rounded md:order-none md:col-span-1">
              <span
                v-for="band in row.bands"
                :key="band.key"
                class="min-w-[3px]"
                :class="band.class"
                :style="{ width: `${band.pct}%` }"
                :title="`${band.label}: ${formatNumber(band.count)} (${Math.round(band.pct)}%)`"
              />
            </span>

            <span class="text-right">
              <button
                v-if="!row.locked && row.i1Count > 0"
                type="button"
                data-testid="media-episodes-i1"
                class="rounded px-1.5 py-0.5 text-sm font-medium tabular-nums text-sky-400 transition-colors hover:bg-sky-500/10"
                :aria-label="`${row.label} · ${formatNumber(row.i1Count)} i+1`"
                @click="practice(row)"
              >
                {{ formatNumber(row.i1Count) }} i+1
              </button>
            </span>
          </template>
        </li>
      </ul>
    </div>
  </div>
</template>
