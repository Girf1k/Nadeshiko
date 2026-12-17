<script setup lang="ts">
import type { Media } from '@brigadasos/nadeshiko-sdk';
import { mdiPlay, mdiViewGridOutline, mdiViewSequential } from '@mdi/js';
import type { MediaEpisodeRow } from '~~/server/api/media/episodes/[publicId].get';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';
import { useVocabulary } from '~/composables/useVocabulary';
import { apiErrorStatus, isMissing } from '~/utils/apiError';
import { EPISODE_PREP_CONTEXT, formatDuration, titleDifficulty } from '~/utils/episodePrep';
import { buildDefaultMetaTags } from '~/utils/metaTags';
import { episodeLabel } from '~/utils/media';
import { buildMediaPath, episodeListPath, mediaEpisodePrepPath } from '~/utils/routes';

// Every episode of one title (task 72): the title's sheet, then its episodes as a table to compare or as cards. A
// reader with a vocabulary profile also sees how much of each episode they understand (task 67). An episode opens its
// own page (episodes/[episode].vue), which takes this page's place.

type SortKey = 'number' | 'easiest' | 'hardest' | 'shortest';
type ViewKey = 'table' | 'cards';

const VIEW_STORAGE_KEY = 'nd-episodes-view';
const SORT_KEYS: readonly SortKey[] = ['number', 'easiest', 'hardest', 'shortest'];

const openSource = usePrepOpenSource();

const { t } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const localePath = useLocalePath();
const { mediaName } = useMediaName();
const { titleStatus, load: loadTracker } = useTrackerSync();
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

const [{ data: rows }, { data: stats }] = await Promise.all([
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
]);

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
const year = computed(() => current.value.seasonYear ?? current.value.startDate?.slice(0, 4) ?? null);

const showCoverage = computed(() => vocabEnabled.value && vocabHasProfile.value);
const coverage = computed(() => episodeComprehension.value[publicId.value] ?? null);
const statsByEpisode = computed(() => new Map((stats.value ?? []).map((entry) => [entry.episode, entry])));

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
const view = ref<ViewKey>('table');
const find = ref('');

const allEpisodes = computed(() =>
  (rows.value ?? []).map((row) => {
    const number = row.episodeNumber;
    const own = coverage.value?.[String(number)] ?? null;
    const figures = statsByEpisode.value.get(number) ?? null;
    const limit = guardLimit.value;
    return {
      number,
      label: episodeLabel(t, media.value, number),
      name: mediaName({ nameEn: row.titleEn ?? '', nameRomaji: row.titleRomaji ?? '', nameJa: row.titleJa ?? '' }),
      durationMs: row.lengthSeconds ? row.lengthSeconds * 1000 : (figures?.durationMs ?? 0),
      pct: own ? Math.round(own.knownWordPct) : null,
      i1Count: own?.i1Count ?? 0,
      figures,
      next: number === nextEpisode.value,
      seen: status.value ? number <= progress.value : false,
      locked: limit !== null && number > limit && number !== nextEpisode.value,
      path: localePath(buildMediaPath(slug.value, number)),
      prepPath: localePath(mediaEpisodePrepPath(slug.value, number)),
    };
  }),
);
type EpisodeView = (typeof allEpisodes.value)[number];

/** How easy an episode is: the reader's coverage, or the 5k-word estimate without a profile. */
const ease = (row: EpisodeView) => (showCoverage.value ? row.pct : (row.figures?.estimates.k5000 ?? null));

const episodes = computed(() => {
  const query = find.value.trim().toLowerCase();
  const list = query
    ? allEpisodes.value.filter((row) => String(row.number).startsWith(query) || row.name.toLowerCase().includes(query))
    : [...allEpisodes.value];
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
function setView(next: ViewKey) {
  view.value = next;
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, next);
  } catch {
    // Private mode: the choice lasts this visit.
  }
}

const openEpisode = computed(() => (route.params.episode ? Number(route.params.episode) : null));
const listPath = computed(() => localePath(episodeListPath(slug.value)));
const openRow = computed(() => allEpisodes.value.find((row) => row.number === openEpisode.value) ?? null);

provide(
  EPISODE_PREP_CONTEXT,
  computed(() => ({
    media: current.value,
    publicId: publicId.value,
    slug: slug.value,
    title: title.value,
    titlePath: titlePath.value,
    unitLabel: t(unitKey.value),
    episodeCount: allEpisodes.value.length,
    episodes: [...allEpisodes.value]
      .sort((a, b) => a.number - b.number)
      .map((row) => ({
        number: row.number,
        label: row.label,
        locked: row.locked,
        next: row.next,
        path: row.path,
        prepPath: row.prepPath,
        i1Count: row.i1Count,
      })),
    statsOf: (episode: number) => statsByEpisode.value.get(episode) ?? null,
    listPath: listPath.value,
  })),
);

function open(row: EpisodeView) {
  openSource.value = 'list';
  void navigateTo(row.prepPath);
}

const formatSpeed = (value: number) => t('mediaEpisodes.charsPerMinute', { count: formatNumber(value) });

onMounted(() => {
  try {
    if (localStorage.getItem(VIEW_STORAGE_KEY) === 'cards') view.value = 'cards';
  } catch {
    // Keep the table.
  }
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

// The episode page sets its own title and description.
useHead(
  computed(() =>
    openEpisode.value !== null
      ? {}
      : buildDefaultMetaTags(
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
        { name: t(unitKey.value), item: listPath.value },
        // The open episode's words page (episodes/[episode].vue) ends the trail; it emits no breadcrumb of its own.
        ...(openRow.value ? [{ name: openRow.value.label, item: openRow.value.prepPath }] : []),
      ],
    }),
  ]),
);
</script>

<template>
  <div class="nd-page-studio min-h-dvh px-4 pb-8 pt-5 md:px-0 sm:pt-7">
    <NuxtPage v-if="openEpisode !== null" />

    <template v-else>
      <section
        data-testid="media-episodes-sheet"
        class="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-4 rounded-lg border border-hairline bg-card-background p-4 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-5"
      >
        <NuxtLink :to="titlePath" tabindex="-1" class="relative aspect-[2/3] self-start overflow-hidden rounded-md bg-control-hover">
          <MediaCover :media="current" :alt="title" />
        </NuxtLink>
        <div class="contents sm:block">
          <div class="mb-3 min-w-0">
            <p v-if="year" class="text-xs font-semibold tabular-nums text-ink-faint">{{ year }}</p>
            <h1 class="text-lg font-semibold leading-snug text-balance text-ink sm:text-xl">
              <NuxtLink :to="titlePath" data-testid="media-episodes-back" class="hover:underline">{{ title }}</NuxtLink>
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
            <NuxtLink :to="titlePath" class="nd-btn text-ink">
              <UiBaseIcon :path="mdiPlay" size="18" />{{ $t('episodePrep.watch') }}
            </NuxtLink>
          </div>
        </div>
      </section>

      <div class="mt-7 mb-3 flex flex-wrap items-center gap-2.5">
        <h2 class="me-2 text-base font-semibold text-ink first-letter:uppercase">
          {{ $t(unitKey) }}<span class="ms-1.5 text-sm font-medium tabular-nums text-ink-faint">{{ formatNumber(episodes.length) }}</span>
        </h2>
        <input
          v-model="find"
          data-testid="media-episodes-find"
          inputmode="search"
          class="nd-input order-last h-9 w-full min-w-0 sm:order-none sm:w-60"
          :placeholder="$t('mediaEpisodes.find')"
          :aria-label="$t('mediaEpisodes.find')"
        />
        <div class="ms-auto flex items-center gap-2">
          <UiSelectMenu
            :model-value="sortKey"
            test-id="media-episodes-sort"
            :label="$t('episodePrep.sortLabel')"
            :options="sortOptions"
            align="end"
            @update:model-value="setSort"
          />
          <div class="flex rounded-md border border-hairline bg-card-background p-0.5" role="group" :aria-label="$t('mediaEpisodes.view')">
            <button
              v-for="option in (['table', 'cards'] as const)"
              :key="option"
              type="button"
              :data-testid="`media-episodes-view-${option}`"
              :aria-pressed="view === option"
              :aria-label="$t(`mediaEpisodes.views.${option}`)"
              class="grid h-[30px] w-8 place-items-center rounded"
              :class="view === option ? 'bg-control-hover text-ink' : 'text-ink-faint hover:text-ink'"
              @click="setView(option)"
            >
              <UiBaseIcon :path="option === 'table' ? mdiViewSequential : mdiViewGridOutline" size="18" />
            </button>
          </div>
        </div>
      </div>

      <table v-if="view === 'table'" data-testid="media-episodes-table" class="-mt-1.5 w-full border-separate border-spacing-y-1.5 text-sm">
        <thead>
          <tr class="text-xs text-ink-faint">
            <th class="px-2.5 pb-1 text-start font-medium sm:px-3.5">{{ $t('mediaEpisodes.episode') }}</th>
            <th v-if="showCoverage" class="px-2.5 pb-1 text-end font-medium sm:px-3.5">{{ $t('episodePrep.understand') }}</th>
            <th class="hidden px-3.5 pb-1 text-end font-medium sm:table-cell">{{ $t('mediaEpisodes.duration') }}</th>
            <template v-if="hasFigures">
              <th class="hidden px-3.5 pb-1 text-end font-medium md:table-cell">{{ $t('episodePrep.words') }}</th>
              <th class="hidden px-3.5 pb-1 text-end font-medium md:table-cell">{{ $t('mediaEpisodes.distinct') }}</th>
              <th class="hidden px-3.5 pb-1 text-end font-medium md:table-cell">{{ $t('mediaEpisodes.averageSentence') }}</th>
              <th class="hidden px-3.5 pb-1 text-end font-medium md:table-cell">{{ $t('mediaEpisodes.speed') }}</th>
              <th class="px-2.5 pb-1 text-end font-medium sm:px-3.5">{{ $t('mediaEpisodes.difficultyLabel') }}</th>
            </template>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in episodes"
            :key="row.number"
            data-testid="media-episodes-row"
            :data-episode="row.number"
            :data-locked="row.locked ? 'true' : undefined"
            class="group cursor-pointer tabular-nums [&>td]:h-[46px] [&>td]:border-y [&>td]:border-hairline [&>td]:bg-card-background [&>td]:transition-colors hover:[&>td]:bg-control-hover"
            @click="open(row)"
          >
            <td class="whitespace-nowrap rounded-s-lg border-s px-2.5 font-medium text-ink sm:px-3.5">
              <NuxtLink :to="row.prepPath" data-testid="media-episodes-link" @click.stop="openSource = 'list'">{{ row.label }}</NuxtLink>
              <span v-if="row.next" data-testid="media-episodes-next" class="ms-2 text-[11px] font-semibold uppercase text-brand">
                {{ $t('mediaEpisodes.next') }}
              </span>
              <span v-else-if="row.seen" data-testid="media-episodes-seen" class="ms-2 text-[11px] font-semibold uppercase text-ink-faint">
                {{ $t('mediaEpisodes.seen') }}
              </span>
            </td>
            <td v-if="showCoverage" class="px-2.5 text-end sm:px-3.5" :class="!hasFigures ? 'rounded-e-lg border-e' : ''">
              <span v-if="row.pct !== null" data-testid="media-episodes-pct" class="inline-flex items-center gap-2 font-medium text-ink">
                {{ row.pct }}%
                <span class="hidden h-1 w-12 overflow-hidden rounded-full bg-hairline sm:block">
                  <span class="block h-full bg-ink" :style="{ width: `${row.pct}%` }" />
                </span>
              </span>
            </td>
            <td
              class="hidden px-3.5 text-end text-ink sm:table-cell"
              :class="!hasFigures && !showCoverage ? 'rounded-e-lg border-e' : ''"
            >
              {{ row.durationMs ? formatDuration(row.durationMs) : '–' }}
            </td>
            <template v-if="hasFigures">
              <td class="hidden px-3.5 text-end text-ink md:table-cell">{{ row.figures ? formatNumber(row.figures.words) : '–' }}</td>
              <td class="hidden px-3.5 text-end text-ink md:table-cell">{{ row.figures ? formatNumber(row.figures.uniqueWords) : '–' }}</td>
              <td class="hidden px-3.5 text-end text-ink md:table-cell">{{ row.figures ? formatNumber(row.figures.averageSegmentChars) : '–' }}</td>
              <td class="hidden px-3.5 text-end text-ink md:table-cell">{{ row.figures ? formatNumber(row.figures.charsPerMinute) : '–' }}</td>
              <td class="rounded-e-lg border-e px-2.5 text-end sm:px-3.5">
                <MediaDifficultyDots v-if="row.figures" data-testid="media-episodes-difficulty" :level="row.figures.difficulty" />
              </td>
            </template>
          </tr>
        </tbody>
      </table>

      <ul v-else class="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(18rem,1fr))]">
        <li
          v-for="row in episodes"
          :key="row.number"
          data-testid="media-episodes-row"
          :data-episode="row.number"
          :data-locked="row.locked ? 'true' : undefined"
          class="relative flex flex-col overflow-hidden rounded-lg border border-hairline bg-card-background transition-colors hover:bg-control-hover"
        >
          <span class="relative aspect-video bg-control-hover">
            <img
              v-if="row.figures?.thumbnailUrl"
              :src="row.figures.thumbnailUrl"
              alt=""
              loading="lazy"
              decoding="async"
              class="size-full object-cover"
              :class="row.locked ? 'scale-110 blur-md' : ''"
            />
            <span
              v-if="row.locked"
              data-testid="media-episodes-unseen"
              class="absolute inset-0 flex items-center justify-center text-xs font-medium text-ink"
            >{{ $t('mediaEpisodes.unseen') }}</span>
            <span
              v-if="row.durationMs"
              class="absolute right-2 bottom-2 rounded bg-black/75 px-1.5 text-xs tabular-nums text-white"
            >{{ formatDuration(row.durationMs) }}</span>
          </span>
          <span class="flex flex-col gap-2.5 px-4 pt-3.5 pb-4">
            <span class="flex items-baseline justify-between gap-2">
              <NuxtLink
                :to="row.prepPath"
                data-testid="media-episodes-link"
                class="text-base font-semibold text-ink after:absolute after:inset-0"
                @click="openSource = 'list'"
              >{{ row.label }}</NuxtLink>
              <MediaDifficultyDots v-if="row.figures" :level="row.figures.difficulty" />
            </span>
            <span v-if="row.name && !row.locked" class="-mt-1.5 truncate text-sm text-ink-muted">{{ row.name }}</span>
            <dl class="grid grid-cols-2 gap-x-5 gap-y-1 text-[13px] tabular-nums sm:grid-cols-1 sm:text-sm">
              <div v-if="showCoverage && row.pct !== null" class="flex justify-between gap-3">
                <dt class="text-ink-faint">{{ $t('episodePrep.understand') }}</dt>
                <dd class="font-medium text-ink">{{ row.pct }}%</dd>
              </div>
              <template v-if="row.figures">
                <div class="flex justify-between gap-3">
                  <dt class="text-ink-faint">{{ $t('episodePrep.words') }}</dt>
                  <dd class="font-medium text-ink">{{ formatNumber(row.figures.words) }}</dd>
                </div>
                <div class="flex justify-between gap-3">
                  <dt class="text-ink-faint">{{ $t('mediaEpisodes.distinct') }}</dt>
                  <dd class="font-medium text-ink">{{ formatNumber(row.figures.uniqueWords) }}</dd>
                </div>
                <div class="flex justify-between gap-3">
                  <dt class="text-ink-faint">{{ $t('mediaEpisodes.speed') }}</dt>
                  <dd class="font-medium text-ink">{{ formatSpeed(row.figures.charsPerMinute) }}</dd>
                </div>
              </template>
            </dl>
          </span>
        </li>
      </ul>

      <p v-if="episodes.length === 0" class="py-10 text-center text-sm text-ink-faint">{{ $t('episodePrep.noMatch') }}</p>
    </template>
  </div>
</template>
