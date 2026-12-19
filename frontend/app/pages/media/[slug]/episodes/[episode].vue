<script setup lang="ts">
import type { Media } from '@brigadasos/nadeshiko-sdk';
import type { MediaEpisodeRow } from '~~/server/api/media/episodes/[publicId].get';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';
import { useVocabulary } from '~/composables/useVocabulary';
import type { EpisodeImpact } from '~/utils/episodePlan';
import type { EpisodeWordList } from '~/utils/episodePrep';
import { apiErrorStatus, isMissing } from '~/utils/apiError';
import { buildDefaultMetaTags } from '~/utils/metaTags';
import { episodeLabel } from '~/utils/media';
import { buildMediaPath, buildMediaSentencesPath, mediaEpisodePrepPath } from '~/utils/routes';

// /media/<slug>/episodes/<n>: one episode's vocabulary and study page.

const route = useRoute();
const localePath = useLocalePath();
const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const { mediaName } = useMediaName();
const user = userStore();
const requestFetch = import.meta.server ? useRequestFetch() : $fetch;
const { titleStatus, load: loadTracker } = useTrackerSync();
const { overview: vocabOverview, isEnabled: vocabEnabled, hasProfile: vocabHasProfile, episodeComprehension, loadOverview, loadEpisodeComprehension } = useVocabulary();

const slug = computed(() => String(route.params.slug));
const number = computed(() => Number(route.params.episode));
if (!Number.isInteger(number.value)) {
  throw createError({ statusCode: 404, statusMessage: 'Episode Not Found' });
}

const { data: media } = await useAsyncData<Media | null>(
  () => `media-by-slug-${slug.value}`,
  () =>
    $fetch<Media>(`/api/media/by-slug/${encodeURIComponent(slug.value)}`).catch((failure) => {
      if (isMissing(apiErrorStatus(failure))) return null;
      throw failure;
    }),
  { watch: [slug] },
);
if (!media.value) {
  throw createError({ statusCode: 404, statusMessage: 'Media Not Found' });
}
const current = media as Ref<Media>;

const [{ data: rows }, { data: stats }] = await Promise.all([
  useAsyncData<MediaEpisodeRow[]>(
    () => `media-episodes-${current.value.publicId}`,
    () => $fetch<MediaEpisodeRow[]>(`/api/media/episodes/${current.value.publicId}`),
    { default: () => [] },
  ),
  useAsyncData<EpisodeStats[]>(
    () => `media-episode-stats-${current.value.publicId}`,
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

const status = computed(() => titleStatus(publicId.value));
const progress = computed(() => status.value?.progress ?? 0);
const nextEpisode = computed(() => {
  const entry = status.value;
  return entry && (entry.status === 'WATCHING' || entry.status === 'PAUSED') ? entry.progress + 1 : null;
});
const guardLimit = computed(() => {
  const entry = status.value;
  if (!entry?.hidden || entry.unlocked) return null;
  return entry.hidden === 'episodes' ? entry.progress : -1;
});
const coverage = computed(() => episodeComprehension.value[publicId.value] ?? null);
const statsByEpisode = computed(() => new Map((stats.value ?? []).map((entry) => [entry.episode, entry])));

const episodes = computed(() =>
  [...(rows.value ?? [])]
    .sort((a, b) => a.episodeNumber - b.episodeNumber)
    .map((row) => {
      const ep = row.episodeNumber;
      const own = coverage.value?.[String(ep)] ?? null;
      const limit = guardLimit.value;
      return {
        number: ep,
        label: episodeLabel(t, current.value, ep),
        locked: limit !== null && ep > limit && ep !== nextEpisode.value,
        next: ep === nextEpisode.value,
        path: localePath(buildMediaSentencesPath(slug.value, ep)),
        prepPath: localePath(mediaEpisodePrepPath(slug.value, ep)),
        i1Count: own?.i1Count ?? 0,
      };
    }),
);

const index = computed(() => episodes.value.findIndex((entry) => entry.number === number.value));
if (index.value < 0) {
  throw createError({ statusCode: 404, statusMessage: 'Episode Not Found' });
}
const entry = computed(() => episodes.value[index.value]);
const dictionaryLocale = computed(() => (locale.value.startsWith('es') ? 'es' : 'en'));

const { data: list, error, refresh } = await useAsyncData<EpisodeWordList | null>(
  () => `episode-words-${publicId.value}-${number.value}-${dictionaryLocale.value}`,
  () =>
    $fetch<EpisodeWordList>(`/api/media/episode-words/${publicId.value}/${number.value}`, {
      query: { locale: dictionaryLocale.value },
    }).catch((failure) => {
      if (isMissing(apiErrorStatus(failure))) return null;
      throw failure;
    }),
  // The list is read, never edited: no deep proxies over hundreds of words.
  { watch: [number, dictionaryLocale], deep: false },
);

// Preload personal word states and sentence impact during SSR/navigation so logged-in readers never see a guest flash.
const { data: personalEpisode } = await useAsyncData(
  () => `episode-personal-${publicId.value}-${number.value}-${user.userId ?? 'guest'}`,
  async () => {
    if (!user.isLoggedIn || !list.value) return { ov: null, states: null, impact: null };
    try {
      const ov = vocabOverview.value ?? (await requestFetch<typeof vocabOverview.value>('/v1/user/vocabulary'));
      if (!ov) return { ov: null, states: null, impact: null };
      const hasProf =
        ov.enabled &&
        (ov.counts.known > 0 ||
          ov.counts.learning > 0 ||
          ov.counts.ignored > 0 ||
          ov.frequencyBootstrapRank !== null);
      if (!hasProf) return { ov, states: null, impact: null };
      const ids = [...list.value.words.map((w) => w.id), ...list.value.unlisted.map((w) => w.id)].slice(0, 5000);
      const [statesRes, impactRes] = await Promise.all([
        ids.length
          ? requestFetch<{ known: number[]; ignored: number[]; learning: number[] }>('/v1/user/vocabulary/states/lookup', {
              method: 'POST',
              body: { ids },
            }).catch(() => null)
          : Promise.resolve(null),
        requestFetch<EpisodeImpact>('/v1/search/comprehension/media/episode-impact', {
          method: 'POST',
          body: { mediaPublicId: publicId.value, episode: number.value },
        }).catch(() => null),
      ]);
      return {
        ov,
        states: statesRes ? { known: [...statesRes.known, ...statesRes.ignored], learning: statesRes.learning } : null,
        impact: impactRes,
      };
    } catch {
      return { ov: null, states: null, impact: null };
    }
  },
  { watch: [number], default: () => ({ ov: null, states: null, impact: null }) },
);

if (personalEpisode.value?.ov && !vocabOverview.value) {
  vocabOverview.value = personalEpisode.value.ov;
}

// One event per episode opened, in the browser only; the source is whatever link set it, else a direct visit.
const openSource = usePrepOpenSource();
const trackOpen = () => {
  usePostHog()?.capture('episode_prep_opened', {
    source: openSource.value ?? 'direct',
    media_public_id: publicId.value,
    episode: number.value,
    words: list.value?.words.length ?? 0,
  });
  openSource.value = null;
};
onMounted(() => {
  trackOpen();
  if (!userStore().isLoggedIn) return;
  void loadTracker();
  if (!vocabOverview.value) void loadOverview();
});
watch(number, trackOpen);

if (import.meta.client) {
  watch(
    () => [publicId.value, vocabEnabled.value && vocabHasProfile.value] as const,
    ([id, shown]) => {
      if (shown) void loadEpisodeComprehension(id);
    },
    { immediate: true },
  );
}

const neighbour = (step: number) => episodes.value[index.value + step]?.prepPath ?? null;
const label = computed(() => entry.value?.label ?? '');

useHead(
  computed(() =>
    buildDefaultMetaTags(
      `${title.value} · ${label.value} · ${t('episodePrep.words')}`,
      list.value
        ? `${title.value} ${label.value}: ${t('mediaEpisodes.uniqueWords', { count: formatNumber(list.value.words.length) }, list.value.words.length)}, ${list.value.words
            .slice(0, 8)
            .map((word) => word.headword)
            .join('、')}`
        : `${title.value} ${label.value}`,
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
        ...(entry.value ? [{ name: entry.value.label, item: entry.value.prepPath }] : []),
      ],
    }),
  ]),
);
</script>

<template>
  <div class="nd-page-studio min-h-dvh px-4 pb-8 pt-5 md:px-0 sm:pt-7">
    <MediaEpisodePrepPanel
      v-if="list && entry"
      :key="list.episode"
      :list="list"
      :media="current"
      :title="title"
      :title-path="titlePath"
      :unit-label="t(unitKey)"
      :label="label"
      :episode-count="episodes.length"
      :stats="statsByEpisode.get(number) ?? null"
      :locked="entry.locked"
      :next="entry.next"
      :i1-count="entry.i1Count"
      :watch-path="entry.path"
      :prev-path="neighbour(-1)"
      :next-path="neighbour(1)"
      :list-path="titlePath"
      :initial-states="personalEpisode?.states ?? null"
      :initial-impact="personalEpisode?.impact ?? null"
    />
    <div
      v-else
      data-testid="episode-prep-unavailable"
      class="rounded-lg border border-hairline bg-card-background px-4 py-10 text-center text-sm text-ink-muted"
    >
      <p>{{ error ? $t('episodePrep.unavailable') : $t('episodePrep.noWords') }}</p>
      <button v-if="error" type="button" class="mt-2 font-medium text-ink underline" @click="refresh()">
        {{ $t('episodePrep.retry') }}
      </button>
    </div>
  </div>
</template>
