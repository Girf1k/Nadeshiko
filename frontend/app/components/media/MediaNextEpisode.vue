<script setup lang="ts">
import type { Media } from '@brigadasos/nadeshiko-sdk';
import { useVocabulary } from '~/composables/useVocabulary';

/**
 * The episode the reader watches next (tracker progress + 1) with their coverage of it, and one click to its i+1
 * sentences. With the spoiler guard on, that click lets the guard through this one episode for the page view only.
 */
const props = defineProps<{ media: Media }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const { titleStatus, setNextEpisodePeek } = useTrackerSync();
const { openEpisodeI1 } = useEpisodePractice();
const {
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  episodeComprehension,
  loadEpisodeComprehension,
} = useVocabulary();

const status = computed(() => titleStatus(props.media.publicId));

const nextEpisode = computed(() => {
  const entry = status.value;
  if (!entry || (entry.status !== 'WATCHING' && entry.status !== 'PAUSED')) return null;
  return entry.progress + 1;
});

const stats = computed(() => {
  const episode = nextEpisode.value;
  if (episode === null) return null;
  return episodeComprehension.value[props.media.publicId]?.[String(episode)] ?? null;
});

const shown = computed(() => vocabEnabled.value && vocabHasProfile.value && stats.value !== null);

function openNextEpisode() {
  const episode = nextEpisode.value;
  if (episode === null) return;
  openEpisodeI1(props.media.publicId, episode, { source: 'next-episode', peek: true });
}

// The guard moves back as soon as the reader leaves that episode or the page.
watch(
  () => route.query.episode,
  (episode) => {
    if (nextEpisode.value === null || String(episode ?? '') !== String(nextEpisode.value)) {
      setNextEpisodePeek(props.media.publicId, false);
    }
  },
);
onBeforeUnmount(() => setNextEpisodePeek(props.media.publicId, false));

if (import.meta.client) {
  watch(
    () => [props.media.publicId, nextEpisode.value, vocabEnabled.value, vocabHasProfile.value] as const,
    ([publicId, episode, enabled, hasProfile]) => {
      if (episode !== null && enabled && hasProfile) void loadEpisodeComprehension(publicId);
    },
    { immediate: true },
  );
}
</script>

<template>
  <!-- `.stop` on the button: the card toggles on any click that is not on a link or button. -->
  <p
    v-if="shown && stats && nextEpisode !== null"
    data-testid="media-next-episode"
    class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ink-muted"
  >
    <span>{{ t('trackerTitle.next', { episode: nextEpisode }) }}</span>
    <span aria-hidden="true">·</span>
    <span
      class="font-medium tabular-nums"
      :class="stats.knownWordPct >= 80 ? 'text-emerald-400' : 'text-ink'"
    >{{ Math.round(stats.knownWordPct) }}%</span>
    <template v-if="!stats.locked && stats.i1Count !== null && stats.i1Count > 0">
      <span aria-hidden="true">·</span>
      <button
        type="button"
        data-testid="media-next-episode-i1"
        class="font-medium text-sky-400 tabular-nums hover:underline"
        @click.stop="openNextEpisode"
      >
        {{ formatNumber(stats.i1Count) }} i+1
      </button>
    </template>
  </p>
</template>
