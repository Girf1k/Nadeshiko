<script setup lang="ts">
import type { Media, Segment } from '@brigadasos/nadeshiko-sdk';
import {
  mdiCheckCircle,
  mdiCheckCircleOutline,
  mdiChevronDown,
  mdiChevronLeft,
  mdiChevronRight,
  mdiClose,
  mdiPlay,
  mdiSprout,
} from '@mdi/js';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';
import { useVocabulary } from '~/composables/useVocabulary';
import type { SdkSearchResponse, SearchResponse } from '~/types/search';
import { grammarHighlight } from '~/utils/grammar';
import { resolveSearchResponse } from '~/utils/resolvers';
import {
  type EpisodeWordList,
  type PrepSort,
  type PrepWord,
  type ReaderStates,
  type WordStatus,
  coverageOf,
  densityOf,
  formatClock,
  formatDuration,
  kanjiOf,
  sortWords,
  wordStatus,
} from '~/utils/episodePrep';

// One episode's page (task 72): its sheet of figures, where its new words are said, and the words themselves, each
// with its clip from this episode, drawn by the search's own sentence card. The words are the same for every reader;
// what they know comes
// apart, as word ids.

const props = defineProps<{
  list: EpisodeWordList;
  media: Media;
  title: string;
  titlePath: string;
  unitLabel: string;
  label: string;
  episodeCount: number;
  stats: EpisodeStats | null;
  /** Behind the spoiler guard: pictures and sentences stay blurred until tapped. */
  locked: boolean;
  /** The reader's next episode, for the i+1 practice's peek. */
  next: boolean;
  i1Count: number;
  watchPath: string;
  prevPath: string | null;
  nextPath: string | null;
  listPath: string;
}>();

/** Without a profile, the words of our N most frequent are taken as known. */
const GUESS_LEVEL = 1500;
/** Rows drawn at first and per "show more": keeps the server-rendered page and the DOM light on long episodes. */
const ROW_PAGE = 50;
const TICK_MS = 5 * 60_000;

const openSource = usePrepOpenSource();
const { t } = useI18n();
const { formatNumber } = useFormat();
const user = userStore();
const { openLoginModal } = useLoginModal();
const { openEpisodeI1 } = useEpisodePractice();
const { isEnabled: vocabEnabled, hasProfile, markWord } = useVocabulary();

const states = ref<ReaderStates | null>(null);
/** This visit's own "I know it", "in Anki" and undo, over the stored states. */
const marks = ref(new Map<number, WordStatus>());
const tab = ref<'words' | 'kanji'>('words');
/** Words still to learn, or every word of the episode. */
const show = ref<'learn' | 'all'>('learn');
const sort = ref<PrepSort>('useful');
const query = ref('');
const range = ref<number | null>(null);
const kanjiFilter = ref<string | null>(null);
const hovered = ref<number | null>(null);
const openWord = ref<number | null>(null);
const clipIndex = ref(new Map<number, number>());
const clips = ref(new Map<string, Segment | 'error'>());
const revealed = ref(new Set<string>());
const sheetRevealed = ref(false);
/** Why the reader must sign in, when an action needs it. */
const gate = ref<'save' | null>(null);

const usesProfile = computed(() => states.value !== null);
const episode = computed(() => props.list.episode);
/** Every word's status, worked out once per change of states or marks rather than on each read. */
const statuses = computed(() => {
  const out = new Map<number, WordStatus>();
  for (const word of props.list.words) out.set(word.id, wordStatus(word, states.value, GUESS_LEVEL, marks.value));
  for (const word of props.list.unlisted) out.set(word.id, wordStatus({ id: word.id, frequency: null }, states.value, GUESS_LEVEL, marks.value));
  return out;
});
const status = (word: { id: number }): WordStatus => statuses.value.get(word.id) ?? 'unknown';

/** Words still to learn: what the timeline works from. Names only count with a profile. */
const pool = computed(() => props.list.words.filter((word) => status(word) === 'unknown' && (usesProfile.value || !word.name)));
const coverage = computed(() => coverageOf(props.list, status, new Set()));

// ── Where the words are said ───────────────────────────────────────────────────────────────────────────────────

const density = computed(() => densityOf(show.value === 'all' ? props.list.words : pool.value, props.list.durationMs));
const densityPeak = computed(() => Math.max(1, ...density.value.map((bucket) => bucket.wordIds.length)));
const ticks = computed(() => {
  const out: number[] = [];
  for (let time = 0; time < props.list.durationMs - TICK_MS / 3; time += TICK_MS) out.push(time);
  out.push(props.list.durationMs);
  return out;
});
const at = computed(() => (range.value === null ? null : (density.value[range.value] ?? null)));
const hoveredBucket = computed(() => (hovered.value === null ? null : (density.value[hovered.value] ?? null)));

const wordbar = ref<HTMLElement | null>(null);
function pickRange(index: number) {
  range.value = range.value === index ? null : index;
  tab.value = 'words';
  void nextTick(() => wordbar.value?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}

// ── The list ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Words to learn and in Anki, then this visit's "I know it" at the end so they can be undone; or every word. */
const rows = computed(() => {
  const needle = query.value.trim().toLowerCase();
  const span = at.value;
  const all = show.value === 'all';
  const rank = (word: PrepWord) => (all ? 0 : marks.value.get(word.id) === 'known' ? 2 : status(word) === 'learning' ? 1 : 0);
  const shown = props.list.words.filter((word) => {
    if (!all && status(word) === 'known' && marks.value.get(word.id) !== 'known') return false;
    if (!all && !usesProfile.value && word.name) return false;
    if (span && !word.times.some((time) => time >= span.startMs && time < span.endMs)) return false;
    if (kanjiFilter.value && !word.headword.includes(kanjiFilter.value)) return false;
    if (
      needle &&
      !word.headword.includes(needle) &&
      !(word.reading ?? '').includes(needle) &&
      !(word.gloss ?? '').toLowerCase().includes(needle)
    )
      return false;
    return true;
  });
  return sortWords(shown, sort.value, episode.value).sort((a, b) => rank(a) - rank(b));
});
const rowLimit = ref(ROW_PAGE);
watch([sort, query, range, kanjiFilter, show], () => {
  rowLimit.value = ROW_PAGE;
});
const shownRows = computed(() => rows.value.slice(0, rowLimit.value));

const kanji = computed(() => kanjiOf(props.list.words, episode.value, status));

const sortOptions = computed(() =>
  (['useful', 'order', 'episode', 'rare'] as const).map((value) => ({ value, label: t(`episodePrep.sort.${value}`) })),
);

function filterByKanji(char: string) {
  kanjiFilter.value = char;
  tab.value = 'words';
}

// ── Saving words as known ──────────────────────────────────────────────────────────────────────────────────────

function canSave(): boolean {
  if (user.isLoggedIn) return true;
  gate.value = 'save';
  return false;
}

async function know(word: PrepWord) {
  if (!canSave()) return;
  const next = new Map(marks.value);
  if (status(word) === 'known') {
    // This visit's own mark goes; a stored one is cleared and the word is shown as still to learn.
    if (next.get(word.id) === 'known') next.delete(word.id);
    else next.set(word.id, 'unknown');
    marks.value = next;
    await markWord(word.id, null, 'episode-prep');
    return;
  }
  next.set(word.id, 'known');
  marks.value = next;
  if (openWord.value === word.id) openWord.value = null;
  await markWord(word.id, 'known', 'episode-prep');
}

function signIn() {
  gate.value = null;
  openLoginModal('episode_prep');
}

// ── Clips ──────────────────────────────────────────────────────────────────────────────────────────────────────

const sdk = useNadeshikoSdk();

function clipOf(word: PrepWord): string | null {
  return word.segments[clipIndex.value.get(word.id) ?? 0] ?? null;
}

async function loadClip(publicId: string): Promise<Segment | null> {
  const cached = clips.value.get(publicId);
  if (cached) return cached === 'error' ? null : cached;
  try {
    const segment = await sdk.getSegment(publicId);
    clips.value = new Map(clips.value).set(publicId, segment);
    return segment;
  } catch {
    clips.value = new Map(clips.value).set(publicId, 'error');
    return null;
  }
}

function toggleOpen(word: PrepWord) {
  openWord.value = openWord.value === word.id ? null : word.id;
  const publicId = openWord.value === null ? null : clipOf(word);
  if (publicId) void loadClip(publicId);
}

function stepClip(word: PrepWord, step: number) {
  const count = word.segments.length;
  const index = ((clipIndex.value.get(word.id) ?? 0) + step + count) % count;
  clipIndex.value = new Map(clipIndex.value).set(word.id, index);
  const publicId = clipOf(word);
  if (publicId) void loadClip(publicId);
}

/** The clip as /search draws it: tokens, dictionary, word states and actions, with the word highlighted. */
function clipResult(segment: Segment, word: PrepWord): SearchResponse {
  const resolved = resolveSearchResponse({
    segments: [segment],
    includes: { media: { [segment.mediaPublicId]: props.media } },
  } as unknown as SdkSearchResponse);
  const result = resolved.results[0];
  if (!result) return resolved;
  const parts = sentenceParts(segment.textJa.content, word);
  const before = parts[0]?.text.length ?? 0;
  const hit = parts[1]?.hit ? parts[1].text.length : 0;
  if (hit > 0) {
    result.segment = {
      ...result.segment,
      textJa: { ...result.segment.textJa, highlight: grammarHighlight(segment.textJa.content, before, before + hit) },
    };
  }
  return resolved;
}

/** The open word's clip as a search result, built once per clip rather than on every render. */
const openClip = computed(() => {
  const word = props.list.words.find((entry) => entry.id === openWord.value);
  const publicId = word ? clipOf(word) : null;
  const segment = publicId ? clips.value.get(publicId) : undefined;
  return word && segment && segment !== 'error' ? clipResult(segment, word) : null;
});

function reveal(publicId: string) {
  revealed.value = new Set(revealed.value).add(publicId);
}

/** The sentence split around the word, or around its stem when it is conjugated. */
function sentenceParts(text: string, word: PrepWord): Array<{ text: string; hit: boolean }> {
  for (const key of [word.headword, word.headword.length > 1 ? word.headword.slice(0, -1) : '']) {
    const index = key ? text.indexOf(key) : -1;
    if (index >= 0) {
      return [
        { text: text.slice(0, index), hit: false },
        { text: key, hit: true },
        { text: text.slice(index + key.length), hit: false },
      ];
    }
  }
  return [{ text, hit: false }];
}

function practice() {
  openEpisodeI1(props.media.publicId, episode.value, { source: 'episode-page', peek: props.next, path: props.watchPath });
}

// ── The reader's states ────────────────────────────────────────────────────────────────────────────────────────

async function loadStates() {
  if (!user.isLoggedIn || !vocabEnabled.value || !hasProfile.value) {
    states.value = null;
    return;
  }
  const ids = [...props.list.words.map((word) => word.id), ...props.list.unlisted.map((word) => word.id)].slice(0, 5000);
  if (ids.length === 0) return;
  try {
    const answer = await $fetch<{ known: number[]; ignored: number[]; learning: number[] }>(
      '/v1/user/vocabulary/states/lookup',
      { method: 'POST', body: { ids } },
    );
    states.value = { known: new Set([...answer.known, ...answer.ignored]), learning: new Set(answer.learning) };
  } catch {
    // The guess from our most frequent words stands in.
    states.value = null;
  }
}

watch(
  () => [props.list, user.isLoggedIn, vocabEnabled.value, hasProfile.value] as const,
  () => {
    if (import.meta.client) void loadStates();
  },
  { immediate: true },
);

</script>

<template>
  <div data-testid="episode-prep" class="pb-4">
    <nav class="mb-4 flex flex-wrap items-center gap-1.5 text-[13px] text-ink-faint" :aria-label="$t('episodePrep.breadcrumb')">
      <NuxtLink :to="titlePath" class="hover:text-ink">{{ title }}</NuxtLink>
      <span aria-hidden="true">›</span>
      <NuxtLink :to="listPath" data-testid="episode-prep-close" class="first-letter:uppercase hover:text-ink">{{ unitLabel }}</NuxtLink>
      <span aria-hidden="true">›</span>
      <span class="text-ink-muted">{{ label }}</span>
    </nav>

    <section class="grid grid-cols-1 gap-4 rounded-lg border border-hairline bg-card-background p-4 sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-5">
      <button
        type="button"
        class="relative aspect-video self-start overflow-hidden rounded-md bg-control-hover"
        :class="locked && !sheetRevealed ? 'cursor-pointer' : 'cursor-default'"
        :aria-label="locked && !sheetRevealed ? $t('episodePrep.reveal') : undefined"
        :tabindex="locked && !sheetRevealed ? 0 : -1"
        @click="sheetRevealed = true"
      >
        <img
          v-if="stats?.thumbnailUrl"
          :src="stats.thumbnailUrl"
          alt=""
          class="size-full object-cover"
          :class="locked && !sheetRevealed ? 'scale-110 blur-md' : ''"
        />
        <span v-if="list.durationMs" class="absolute right-2 bottom-2 rounded bg-black/75 px-1.5 text-xs tabular-nums text-white">
          {{ formatDuration(list.durationMs) }}
        </span>
      </button>

      <div class="min-w-0">
        <div class="mb-3 flex items-center gap-2">
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-semibold text-ink-faint">{{ title }}</p>
            <h1 data-testid="episode-prep-title" class="text-lg font-semibold leading-snug text-ink sm:text-xl">{{ label }}</h1>
          </div>
          <NuxtLink
            v-if="prevPath"
            :to="prevPath"
            data-testid="episode-prep-prev"
            class="nd-btn-ghost nd-btn-icon"
            :aria-label="$t('episodePrep.prevEpisode')"
            @click="openSource = 'neighbour'"
          >
            <UiBaseIcon :path="mdiChevronLeft" size="20" />
          </NuxtLink>
          <span v-else class="nd-btn-ghost nd-btn-icon opacity-30" aria-hidden="true"><UiBaseIcon :path="mdiChevronLeft" size="20" /></span>
          <NuxtLink
            v-if="nextPath"
            :to="nextPath"
            data-testid="episode-prep-next"
            class="nd-btn-ghost nd-btn-icon"
            :aria-label="$t('episodePrep.nextEpisode')"
            @click="openSource = 'neighbour'"
          >
            <UiBaseIcon :path="mdiChevronRight" size="20" />
          </NuxtLink>
          <span v-else class="nd-btn-ghost nd-btn-icon opacity-30" aria-hidden="true"><UiBaseIcon :path="mdiChevronRight" size="20" /></span>
        </div>

        <dl class="mb-4 grid grid-cols-2 gap-x-5 gap-y-1 text-[13px] tabular-nums sm:grid-cols-3 sm:gap-x-8 sm:text-sm">
          <div v-if="usesProfile" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('episodePrep.understand') }}</dt>
            <dd data-testid="episode-prep-now" class="font-medium text-ink">{{ Math.round(coverage.withAnki) }}%</dd>
          </div>
          <div v-if="list.durationMs" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('mediaEpisodes.duration') }}</dt>
            <dd class="font-medium text-ink">{{ formatDuration(list.durationMs) }}</dd>
          </div>
          <div v-if="stats?.speechMs" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('mediaEpisodes.speech') }}</dt>
            <dd class="font-medium text-ink">{{ formatDuration(stats.speechMs) }}</dd>
          </div>
          <div v-if="stats?.words" class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('episodePrep.words') }}</dt>
            <dd class="font-medium text-ink">{{ formatNumber(stats.words) }}</dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('mediaEpisodes.distinct') }}</dt>
            <dd class="font-medium text-ink">{{ formatNumber(stats?.uniqueWords ?? list.words.length) }}</dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-ink-faint">{{ $t('episodePrep.kanji') }}</dt>
            <dd class="font-medium text-ink">{{ formatNumber(kanji.length) }}</dd>
          </div>
          <template v-if="stats">
            <div class="flex justify-between gap-3">
              <dt class="text-ink-faint">{{ $t('mediaEpisodes.averageSentence') }}</dt>
              <dd class="font-medium text-ink">{{ $t('mediaEpisodes.chars', { count: formatNumber(stats.averageSegmentChars) }) }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="text-ink-faint">{{ $t('mediaEpisodes.speed') }}</dt>
              <dd class="font-medium text-ink">{{ $t('mediaEpisodes.charsPerMinute', { count: formatNumber(stats.charsPerMinute) }) }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="text-ink-faint">{{ $t('mediaEpisodes.difficultyLabel') }}</dt>
              <dd class="font-medium text-ink"><MediaDifficultyDots :level="stats.difficulty" show-label /></dd>
            </div>
          </template>
        </dl>

        <div class="flex flex-wrap items-center gap-2">
          <NuxtLink :to="watchPath" data-testid="episode-prep-watch" class="nd-btn text-ink">
            <UiBaseIcon :path="mdiPlay" size="18" />{{ $t('episodePrep.watch') }}
          </NuxtLink>
          <button v-if="i1Count > 0" type="button" data-testid="episode-prep-i1" class="nd-btn tabular-nums" @click="practice">
            {{ formatNumber(i1Count) }} i+1
          </button>
        </div>
      </div>

      <div v-if="list.durationMs > 0 && pool.length > 0" class="border-t border-hairline pt-4 sm:col-span-2">
        <p class="mb-2.5 text-xs font-semibold text-ink-faint">{{ $t('episodePrep.whereSaid') }}</p>
        <div class="relative">
          <fieldset class="flex h-11 min-w-0 items-end gap-px sm:h-14 sm:gap-0.5" data-testid="episode-prep-density" :aria-label="$t('episodePrep.whereSaid')" @mouseleave="hovered = null">
            <button
              v-for="(bucket, index) in density"
              :key="index"
              type="button"
              class="group/bar flex h-full min-w-0 flex-1 items-end disabled:cursor-default"
              :disabled="bucket.wordIds.length === 0"
              :aria-pressed="range === index"
              :aria-label="`${formatClock(bucket.startMs)} · ${$t('mediaEpisodes.uniqueWords', { count: bucket.wordIds.length }, bucket.wordIds.length)}`"
              @mouseenter="hovered = bucket.wordIds.length ? index : null"
              @focus="hovered = bucket.wordIds.length ? index : null"
              @blur="hovered = null"
              @click="pickRange(index)"
            >
              <span
                class="block w-full rounded-t-[3px] transition-colors"
                :class="
                  bucket.wordIds.length === 0
                    ? 'bg-control-hover'
                    : range === index
                      ? 'bg-brand-solid'
                      : 'bg-ink-faint group-hover/bar:bg-ink group-focus-visible/bar:bg-ink'
                "
                :style="{ height: bucket.wordIds.length ? `${10 + (90 * bucket.wordIds.length) / densityPeak}%` : '5%' }"
              />
            </button>
          </fieldset>
          <div
            v-if="hoveredBucket && hovered !== null"
            class="pointer-events-none absolute bottom-[calc(100%+8px)] z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-hairline bg-background px-2.5 py-1.5 text-[13px] text-ink"
            :style="{ left: `${Math.min(88, Math.max(12, ((hovered + 0.5) / density.length) * 100))}%` }"
          >
            <span class="font-semibold tabular-nums">{{ formatClock(hoveredBucket.startMs) }}</span>
            <span class="text-ink-muted">
              · {{ $t('mediaEpisodes.uniqueWords', { count: hoveredBucket.wordIds.length }, hoveredBucket.wordIds.length) }}
            </span>
            <span lang="ja" class="text-ink-muted">
              {{ hoveredBucket.headwords.slice(0, 3).join('、') }}{{ hoveredBucket.headwords.length > 3 ? '…' : '' }}
            </span>
          </div>
        </div>
        <div class="mt-[3px] h-1 rounded-full bg-control-hover" aria-hidden="true" />
        <div class="relative mt-1.5 h-[18px] text-xs tabular-nums text-ink-faint" aria-hidden="true">
          <span
            v-for="(time, index) in ticks"
            :key="time"
            class="absolute"
            :class="index === 0 ? '' : index === ticks.length - 1 ? '-translate-x-full' : '-translate-x-1/2'"
            :style="{ left: `${(time / Math.max(1, list.durationMs)) * 100}%` }"
          >{{ formatClock(time) }}</span>
        </div>
      </div>
    </section>

    <div ref="wordbar" class="mt-7 mb-3 flex scroll-mt-20 flex-wrap items-center gap-2.5" role="tablist">
      <button
        type="button"
        role="tab"
        data-testid="episode-prep-tab-words"
        :aria-selected="tab === 'words'"
        class="text-base font-semibold"
        :class="tab === 'words' ? 'text-ink' : 'text-ink-faint hover:text-ink'"
        @click="tab = 'words'"
      >
        {{ $t('episodePrep.words') }}<span class="ms-1.5 text-sm font-medium tabular-nums text-ink-faint">{{ formatNumber(rows.length) }}</span>
      </button>
      <button
        type="button"
        role="tab"
        data-testid="episode-prep-tab-kanji"
        :aria-selected="tab === 'kanji'"
        class="me-1 text-base font-semibold"
        :class="tab === 'kanji' ? 'text-ink' : 'text-ink-faint hover:text-ink'"
        @click="tab = 'kanji'"
      >
        {{ $t('episodePrep.kanji') }}<span class="ms-1.5 text-sm font-medium tabular-nums text-ink-faint">{{ formatNumber(kanji.length) }}</span>
      </button>
      <button
        v-if="at"
        type="button"
        data-testid="episode-prep-range-clear"
        class="inline-flex h-7 items-center gap-1 rounded-full border border-brand bg-card-background ps-2.5 pe-1.5 text-xs font-semibold tabular-nums text-brand"
        :aria-label="`${formatClock(at.startMs)}–${formatClock(at.endMs)} ×`"
        @click="range = null"
      >
        {{ formatClock(at.startMs) }}–{{ formatClock(at.endMs) }}
        <UiBaseIcon :path="mdiClose" size="16" />
      </button>
      <button
        v-if="kanjiFilter"
        type="button"
        data-testid="episode-prep-kanji-clear"
        class="inline-flex h-7 items-center gap-1 rounded-full border border-brand bg-card-background ps-2.5 pe-1.5 text-xs font-semibold text-brand"
        :aria-label="`${kanjiFilter} ×`"
        @click="kanjiFilter = null"
      >
        <span lang="ja">{{ kanjiFilter }}</span>
        <UiBaseIcon :path="mdiClose" size="16" />
      </button>
      <template v-if="tab === 'words'">
        <fieldset class="flex rounded-md border border-hairline bg-card-background p-0.5 text-xs font-semibold" :aria-label="$t('episodePrep.viewLabel')">
          <button
            v-for="option in (['learn', 'all'] as const)"
            :key="option"
            type="button"
            :data-testid="`episode-prep-show-${option}`"
            :aria-pressed="show === option"
            class="h-[30px] rounded px-2.5"
            :class="show === option ? 'bg-control-hover text-ink' : 'text-ink-faint hover:text-ink'"
            @click="show = option"
          >
            {{ option === 'learn' ? $t('episodePrep.toLearn') : $t('episodePrep.allWords') }}
          </button>
        </fieldset>
        <input
          v-model="query"
          data-testid="episode-prep-search"
          inputmode="search"
          class="nd-input order-last h-9 w-full min-w-0 sm:order-none sm:ms-auto sm:w-72"
          :placeholder="$t('episodePrep.search')"
          :aria-label="$t('episodePrep.search')"
        />
        <UiSelectMenu
          v-model="sort"
          class="ms-auto sm:ms-0"
          test-id="episode-prep-sort"
          :label="$t('episodePrep.sortLabel')"
          :options="sortOptions"
          align="end"
        />
      </template>
    </div>

    <template v-if="tab === 'words'">
      <div v-if="rows.length" class="grid grid-cols-[minmax(0,1fr)_2rem] sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_3rem_4.5rem_1.75rem_2rem] items-center gap-x-2.5 px-3.5 pb-1.5 text-xs font-medium text-ink-faint sm:gap-x-4 sm:pe-2.5 sm:ps-4">
        <span>{{ $t('episodePrep.word') }}</span>
        <span class="hidden sm:block">{{ $t('episodePrep.meaning') }}</span>
        <span class="hidden text-end sm:block">{{ $t('episodePrep.count') }}</span>
        <span class="hidden text-end sm:block">{{ $t('episodePrep.frequency') }}</span>
        <span class="hidden sm:block" />
      </div>
      <ul v-if="rows.length" class="flex flex-col gap-1.5">
        <li
          v-for="word in shownRows"
          :key="word.id"
          data-testid="episode-prep-word"
          :data-word-id="word.id"
          class="rounded-lg border border-hairline bg-card-background"
          
        >
          <div class="grid grid-cols-[minmax(0,1fr)_2rem] sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_3rem_4.5rem_1.75rem_2rem] items-center gap-x-2.5 rounded-lg pe-2.5 transition-colors hover:bg-control-hover sm:gap-x-4">
            <button
              type="button"
              class="min-w-0 py-2.5 ps-3.5 text-start sm:col-span-5 sm:grid sm:grid-cols-subgrid sm:items-center sm:py-2 sm:ps-4"
              :aria-expanded="openWord === word.id"
              @click="toggleOpen(word)"
            >
              <span lang="ja" class="block text-lg leading-[27.5px] text-ink sm:text-xl">
                <template v-if="word.furigana">
                  <template v-for="(part, index) in word.furigana" :key="index">
                    <ruby v-if="part.ruby">{{ part.text }}<rt class="text-[11px] text-ink-faint">{{ part.ruby }}</rt></ruby>
                    <span v-else>{{ part.text }}</span>
                  </template>
                </template>
                <ruby v-else-if="word.reading && !word.kana">{{ word.headword }}<rt class="text-[11px] text-ink-faint">{{ word.reading }}</rt></ruby>
                <template v-else>{{ word.headword }}</template>
              </span>
              <span class="line-clamp-2 text-sm text-ink-muted sm:line-clamp-none sm:truncate">{{ word.gloss }}</span>
              <span class="hidden text-end text-[13px] tabular-nums text-ink-faint sm:block" :title="$t('episodePrep.countTitle')">×{{ word.count }}</span>
              <span class="hidden justify-self-end sm:block">
                <span
                  v-if="word.frequency"
                  class="rounded-md border border-hairline bg-background px-2 py-px text-[11px] tabular-nums text-ink"
                  :title="$t('episodePrep.rankTitle')"
                >#{{ formatNumber(word.frequency) }}</span>
              </span>
              <span class="hidden place-items-center text-ink-faint transition-transform sm:grid" :class="openWord === word.id ? 'rotate-180' : ''">
                <UiBaseIcon :path="mdiChevronDown" size="18" />
              </span>
            </button>
            <span class="justify-self-end">
              <span
                v-if="status(word) === 'learning'"
                data-testid="episode-prep-in-anki"
                class="grid size-8 place-items-center text-brand"
                :title="$t('episodePrep.inAnki')"
                :aria-label="$t('episodePrep.inAnki')"
              >
                <UiBaseIcon :path="mdiSprout" size="20" />
              </span>
              <button
                v-else
                type="button"
                data-testid="episode-prep-know"
                class="grid size-8 place-items-center rounded-md transition-colors hover:bg-control-hover"
                :class="status(word) === 'known' ? 'text-green-500' : 'text-ink-faint hover:text-ink'"
                :aria-pressed="status(word) === 'known'"
                :aria-label="`${$t('episodePrep.know')} ${word.headword}`"
                :title="status(word) === 'known' ? $t('episodePrep.known') : $t('episodePrep.know')"
                @click="know(word)"
              >
                <UiBaseIcon :path="status(word) === 'known' ? mdiCheckCircle : mdiCheckCircleOutline" size="20" />
              </button>
            </span>
          </div>

          <div v-if="openWord === word.id" data-testid="episode-prep-clip" class="rounded-b-lg border-t border-hairline bg-background px-2 pt-2 pb-1 sm:px-3">
            <template v-for="publicId in [clipOf(word)]" :key="publicId ?? 'none'">
              <div v-if="word.segments.length > 1" class="flex items-center justify-end gap-1 pb-1 text-[13px] tabular-nums text-ink-faint">
                <button type="button" class="grid size-7 place-items-center rounded-md hover:bg-control-hover hover:text-ink" :aria-label="$t('episodePrep.prevSentence')" @click="stepClip(word, -1)">
                  <UiBaseIcon :path="mdiChevronLeft" size="18" />
                </button>
                {{ (clipIndex.get(word.id) ?? 0) + 1 }} / {{ word.segments.length }}
                <button type="button" class="grid size-7 place-items-center rounded-md hover:bg-control-hover hover:text-ink" :aria-label="$t('episodePrep.nextSentence')" @click="stepClip(word, 1)">
                  <UiBaseIcon :path="mdiChevronRight" size="18" />
                </button>
              </div>
              <div v-if="publicId && clips.get(publicId) && clips.get(publicId) !== 'error'" class="relative">
                <div :class="locked && !revealed.has(publicId) ? 'pointer-events-none blur-md select-none' : ''">
                  <SearchSegmentContainer v-if="openClip" :search-data="openClip" :is-loading="false" />
                </div>
                <button
                  v-if="locked && !revealed.has(publicId)"
                  type="button"
                  data-testid="episode-prep-reveal"
                  class="absolute inset-0 cursor-pointer"
                  :aria-label="$t('episodePrep.reveal')"
                  @click="reveal(publicId)"
                />
              </div>
              <p v-else-if="publicId && clips.get(publicId) === 'error'" class="px-2 py-3 text-sm text-ink-faint">
                {{ $t('episodePrep.clipUnavailable') }}
              </p>
              <div v-else class="grid grid-cols-1 gap-3 p-2 sm:grid-cols-[12.5rem_minmax(0,1fr)] sm:gap-[18px]" aria-hidden="true">
                <span class="aspect-video animate-pulse rounded-md bg-control-hover" />
                <span class="flex flex-col gap-2 pt-1">
                  <span class="h-5 w-4/5 animate-pulse rounded bg-control-hover" />
                  <span class="h-4 w-3/5 animate-pulse rounded bg-control-hover" />
                </span>
              </div>
            </template>
          </div>
        </li>
      </ul>
      <button
        v-if="rows.length > shownRows.length"
        type="button"
        data-testid="episode-prep-more"
        class="mt-1.5 w-full rounded-lg border border-hairline bg-card-background py-2.5 text-sm font-semibold text-ink-muted transition-colors hover:text-ink"
        @click="rowLimit += ROW_PAGE"
      >
        {{ $t('episodePrep.showMore', { count: formatNumber(Math.min(ROW_PAGE, rows.length - shownRows.length)) }) }}
      </button>
      <p v-if="rows.length === 0" class="py-8 text-center text-sm text-ink-faint">
        {{ pool.length === 0 && !query && range === null && !kanjiFilter ? $t('episodePrep.allKnown') : $t('episodePrep.noMatch') }}
      </p>
    </template>

    <div v-else class="grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-2" data-testid="episode-prep-kanji-grid">
      <button
        v-for="entry in kanji"
        :key="entry.char"
        type="button"
        data-testid="episode-prep-kanji"
        class="flex flex-col items-center rounded-lg border border-hairline bg-card-background pt-2.5 pb-2 transition-colors hover:bg-control-hover"
        :class="entry.known ? 'opacity-45' : ''"
        :title="entry.words.join('、')"
        @click="filterByKanji(entry.char)"
      >
        <span lang="ja" class="text-[26px] leading-tight text-ink">{{ entry.char }}</span>
        <span class="text-xs tabular-nums text-ink-faint">×{{ entry.count }}</span>
      </button>
    </div>

    <div v-if="gate" data-testid="episode-prep-gate" class="sticky bottom-0 z-10 mt-4 flex items-center gap-3 border-t border-hairline bg-background py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] text-sm">
      <span class="flex-1 text-ink-muted">{{ $t('episodePrep.signInToSave') }}</span>
      <button type="button" class="nd-btn-accent nd-btn-sm" @click="signIn">{{ $t('episodePrep.signIn') }}</button>
      <button type="button" class="nd-btn-ghost nd-btn-sm nd-btn-icon" :aria-label="$t('episodePrep.close')" @click="gate = null">
        <UiBaseIcon :path="mdiClose" size="18" />
      </button>
    </div>
  </div>
</template>
