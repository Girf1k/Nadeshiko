<script setup lang="ts">
import { EPISODE_PREP_CONTEXT, type EpisodeWordList } from '~/utils/episodePrep';
import { apiErrorStatus, isMissing } from '~/utils/apiError';
import { buildDefaultMetaTags } from '~/utils/metaTags';

// /media/<slug>/episodes/<n> (task 72): one episode's page, in place of the episode list, as its own page so each
// episode's vocabulary can be found from search.

const route = useRoute();
const { t, locale } = useI18n();
const { formatNumber } = useFormat();

const provided = inject(EPISODE_PREP_CONTEXT);
if (!provided) throw createError({ statusCode: 404, statusMessage: 'Episode Not Found' });
const context = provided;

const number = computed(() => Number(route.params.episode));
const index = computed(() => context.value.episodes.findIndex((entry) => entry.number === number.value));
if (!Number.isInteger(number.value) || index.value < 0) {
  throw createError({ statusCode: 404, statusMessage: 'Episode Not Found' });
}
const entry = computed(() => context.value.episodes[index.value]);
const dictionaryLocale = computed(() => (locale.value.startsWith('es') ? 'es' : 'en'));

const { data: list, error, refresh } = await useAsyncData<EpisodeWordList | null>(
  () => `episode-words-${context.value.publicId}-${number.value}-${dictionaryLocale.value}`,
  () =>
    $fetch<EpisodeWordList>(`/api/media/episode-words/${context.value.publicId}/${number.value}`, {
      query: { locale: dictionaryLocale.value },
    }).catch((failure) => {
      if (isMissing(apiErrorStatus(failure))) return null;
      throw failure;
    }),
  // The list is read, never edited: no deep proxies over hundreds of words.
  { watch: [number, dictionaryLocale], deep: false },
);

// One event per episode opened, in the browser only; the source is whatever link set it, else a direct visit.
const openSource = usePrepOpenSource();
const trackOpen = () => {
  usePostHog()?.capture('episode_prep_opened', {
    source: openSource.value ?? 'direct',
    media_public_id: context.value.publicId,
    episode: number.value,
    words: list.value?.words.length ?? 0,
  });
  openSource.value = null;
};
onMounted(trackOpen);
watch(number, trackOpen);

const neighbour = (step: number) => context.value.episodes[index.value + step]?.prepPath ?? null;
const label = computed(() => entry.value?.label ?? '');

useHead(
  computed(() =>
    buildDefaultMetaTags(
      `${context.value.title} · ${label.value} · ${t('episodePrep.words')}`,
      list.value
        ? `${context.value.title} ${label.value}: ${t('mediaEpisodes.uniqueWords', { count: formatNumber(list.value.words.length) }, list.value.words.length)}, ${list.value.words
            .slice(0, 8)
            .map((word) => word.headword)
            .join('、')}`
        : `${context.value.title} ${label.value}`,
    ),
  ),
);

</script>

<template>
  <div>
    <MediaEpisodePrepPanel
      v-if="list && entry"
      :key="list.episode"
      :list="list"
      :media="context.media"
      :title="context.title"
      :title-path="context.titlePath"
      :unit-label="context.unitLabel"
      :label="label"
      :episode-count="context.episodeCount"
      :stats="context.statsOf(number)"
      :locked="entry.locked"
      :next="entry.next"
      :i1-count="entry.i1Count"
      :watch-path="entry.path"
      :prev-path="neighbour(-1)"
      :next-path="neighbour(1)"
      :list-path="context.listPath"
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
