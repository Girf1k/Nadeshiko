<script setup lang="ts">
import type { Media, Segment } from '@brigadasos/nadeshiko-sdk';
import {
  mdiCheckCircle,
  mdiCheckCircleOutline,
  mdiChevronDown,
  mdiChevronLeft,
  mdiChevronRight,
  mdiClose,
  mdiCreation,
  mdiPlay,
  mdiSprout,
} from '@mdi/js';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';
import type { EpisodePlanSelection } from '~/components/media/EpisodeStudyPlan.vue';
import { useVocabulary } from '~/composables/useVocabulary';
import type { SdkSearchResponse, SearchResponse } from '~/types/search';
import type { EpisodeImpact } from '~/utils/episodePlan';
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
  isKeyWord,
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
  initialStates?: { known: number[]; learning: number[] } | null;
  initialImpact?: EpisodeImpact | null;
}>();

/** Rows drawn at first and per "show more": keeps the server-rendered page and the DOM light on long episodes. */
const ROW_PAGE = 50;
const TICK_MS = 5 * 60_000;

const openSource = usePrepOpenSource();
const { t } = useI18n();
const localePath = useLocalePath();
const { formatNumber } = useFormat();
const user = userStore();
const { openLoginModal } = useLoginModal();
const { openEpisodeLevel } = useEpisodePractice();
const { isEnabled: vocabEnabled, hasProfile, markWord } = useVocabulary();

const states = ref<ReaderStates | null>(
  props.initialStates
    ? { known: new Set(props.initialStates.known), learning: new Set(props.initialStates.learning) }
    : null,
);
let usedInitialStates = Boolean(props.initialStates);
/** This visit's own "I know it", "in Anki" and undo, over the stored states. */
const marks = ref(new Map<number, WordStatus>());
const tab = ref<'words' | 'kanji'>('words');
const initialImpactPlan =
  props.initialImpact && !props.initialImpact.locked && !props.initialImpact.isSample && props.initialImpact.learnNext.length > 0
    ? {
        ids: props.initialImpact.learnNext.map((s) => s.wordId),
        unlockedById: Object.fromEntries(
          props.initialImpact.learnNext
            .filter((s) => s.unlocked && s.unlocked > 0)
            .map((s) => [s.wordId, s.unlocked as number]),
        ),
        hasImpact: true,
      }
    : { ids: [] as number[], unlockedById: {} as Record<number, number>, hasImpact: false };
/** Every word of the episode by default, or only words still to learn (requires a vocabulary profile). */
const show = ref<'learn' | 'all'>('all');
const sort = ref<'impact' | PrepSort>(initialImpactPlan.hasImpact ? 'impact' : 'useful');
const userPickedSort = ref(false);
const query = ref('');
const range = ref<number | null>(null);
const kanjiFilter = ref<string | null>(null);
type FreqBand = '1k' | '3k' | '6k' | '15k' | 'rare';
type ReuseBand = 'key' | 'recurring' | 'only';
const freqFilter = ref<FreqBand | null>(null);
const reuseFilter = ref<ReuseBand | null>(null);
const hovered = ref<number | null>(null);
const openWord = ref<number | null>(null);
const clipIndex = ref(new Map<number, number>());
const clips = ref(new Map<string, Segment | 'error'>());
const revealed = ref(new Set<string>());
const sheetRevealed = ref(false);
/** Why the reader must sign in, when an action needs it. */
const gate = ref<'save' | null>(null);
/** Ranked sentence-unlock words from the EpisodeStudyPlan card above. */
const studyPlan = ref<EpisodePlanSelection>(initialImpactPlan);
const planOrder = computed(() => new Map(studyPlan.value.ids.map((id, index) => [id, index])));
const studyPlanUnlocked = computed(() => studyPlan.value.unlockedById);

function onPlanUpdate(next: EpisodePlanSelection) {
  studyPlan.value = next;
  if (next.hasImpact && !userPickedSort.value) sort.value = 'impact';
  else if (!next.hasImpact && sort.value === 'impact') sort.value = 'useful';
}
function onSortChange(next: 'impact' | PrepSort) {
  if (next === 'impact' && !studyPlan.value.hasImpact) {
    void navigateTo(localePath('/plus'));
    return;
  }
  userPickedSort.value = true;
  sort.value = next;
}

const usesProfile = computed(() => states.value !== null);
const episode = computed(() => props.list.episode);
/** Every word's status, worked out once per change of states or marks rather than on each read. */
const statuses = computed(() => {
  const out = new Map<number, WordStatus>();
  for (const word of props.list.words) out.set(word.id, wordStatus(word, states.value, 0, marks.value));
  for (const word of props.list.unlisted) out.set(word.id, wordStatus({ id: word.id, frequency: null }, states.value, 0, marks.value));
  return out;
});
watch(usesProfile, (ready) => {
  if (!ready && show.value === 'learn') show.value = 'all';
});

function selectShow(option: 'learn' | 'all') {
  if (option === 'learn' && !usesProfile.value) {
    if (!user.isLoggedIn) {
      openLoginModal('episode_prep');
    } else {
      void navigateTo(localePath('/tools/vocabulary'));
    }
    return;
  }
  show.value = option;
}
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

// ── Frequency & series-reuse breakdowns ────────────────────────────────────────────────────────────────────────

const chartWords = computed(() => (show.value === 'all' ? props.list.words : pool.value));

function freqBandOf(word: PrepWord): FreqBand {
  const f = word.frequency;
  if (f !== null && f <= 1000) return '1k';
  if (f !== null && f <= 3000) return '3k';
  if (f !== null && f <= 6000) return '6k';
  if (f !== null && f <= 15000) return '15k';
  return 'rare';
}

function reuseBandOf(word: PrepWord): ReuseBand {
  if (isKeyWord(word, props.episodeCount)) return 'key';
  if (word.seriesEpisodes >= 2) return 'recurring';
  return 'only';
}

const freqBands = computed(() => {
  const counts: Record<FreqBand, number> = { '1k': 0, '3k': 0, '6k': 0, '15k': 0, rare: 0 };
  for (const w of chartWords.value) counts[freqBandOf(w)] += 1;
  const total = Math.max(1, chartWords.value.length);
  const peak = Math.max(1, ...Object.values(counts));
  const defs: Array<{ key: FreqBand; label: string }> = [
    { key: '1k', label: t('episodePrep.freqBands.1k') },
    { key: '3k', label: t('episodePrep.freqBands.3k') },
    { key: '6k', label: t('episodePrep.freqBands.6k') },
    { key: '15k', label: t('episodePrep.freqBands.15k') },
    { key: 'rare', label: t('episodePrep.freqBands.rare') },
  ];
  return defs.map((d) => ({
    ...d,
    count: counts[d.key],
    pct: Math.round((counts[d.key] / total) * 100),
    width: (counts[d.key] / peak) * 100,
  }));
});

const DONUT_R = 44;
const DONUT_C = 2 * Math.PI * DONUT_R;

const reuseBands = computed(() => {
  const counts: Record<ReuseBand, number> = { key: 0, recurring: 0, only: 0 };
  for (const w of chartWords.value) counts[reuseBandOf(w)] += 1;
  const total = Math.max(1, chartWords.value.length);
  const defs: Array<{ key: ReuseBand; label: string; color: string }> = [
    { key: 'key', label: t('episodePrep.reuseBands.key'), color: 'light-dark(#2e7d63,#52b788)' },
    { key: 'recurring', label: t('episodePrep.reuseBands.recurring'), color: 'light-dark(#527988,#6ea0b5)' },
    { key: 'only', label: t('episodePrep.reuseBands.only'), color: 'light-dark(#8b97a8,#5e6b7c)' },
  ];
  const activeSlices = defs.filter((d) => counts[d.key] > 0).length;
  const gap = activeSlices > 1 ? 3 : 0;
  let offset = 0;
  return defs.map((d) => {
    const count = counts[d.key];
    const frac = count / total;
    const rawLen = frac * DONUT_C;
    const dashLen = count > 0 ? Math.max(2, rawLen - gap) : 0;
    const dashOffset = -offset;
    offset += rawLen;
    return {
      ...d,
      count,
      pct: Math.round(frac * 100),
      dashArray: `${dashLen.toFixed(2)} ${(DONUT_C - dashLen).toFixed(2)}`,
      dashOffset: dashOffset.toFixed(2),
    };
  });
});

const reuseCenter = computed(() => {
  if (reuseFilter.value) {
    const active = reuseBands.value.find((b) => b.key === reuseFilter.value);
    if (active) return { pct: active.pct, label: active.label };
  }
  const keyBand = reuseBands.value.find((b) => b.key === 'key');
  const recBand = reuseBands.value.find((b) => b.key === 'recurring');
  return {
    pct: (keyBand?.pct ?? 0) + (recBand?.pct ?? 0),
    label: t('episodePrep.reuseBands.reused'),
  };
});

function toggleFreq(band: FreqBand) {
  freqFilter.value = freqFilter.value === band ? null : band;
  tab.value = 'words';
}
function toggleReuse(band: ReuseBand) {
  reuseFilter.value = reuseFilter.value === band ? null : band;
  tab.value = 'words';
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
    if (freqFilter.value && freqBandOf(word) !== freqFilter.value) return false;
    if (reuseFilter.value && reuseBandOf(word) !== reuseFilter.value) return false;
    if (
      needle &&
      !word.headword.includes(needle) &&
      !(word.reading ?? '').includes(needle) &&
      !(word.gloss ?? '').toLowerCase().includes(needle)
    )
      return false;
    return true;
  });
  const baseSort: PrepSort = sort.value === 'impact' ? 'useful' : sort.value;
  const sorted = sortWords(shown, baseSort, episode.value).sort((a, b) => rank(a) - rank(b));
  if (sort.value !== 'impact' || !studyPlan.value.hasImpact) return sorted;
  const order = planOrder.value;
  return [...sorted].sort((a, b) => {
    const rankDiff = rank(a) - rank(b);
    if (rankDiff !== 0) return rankDiff;
    const ai = order.get(a.id);
    const bi = order.get(b.id);
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    return 0;
  });
});
const rowLimit = ref(ROW_PAGE);
watch([sort, query, range, kanjiFilter, freqFilter, reuseFilter, show], () => {
  rowLimit.value = ROW_PAGE;
});
const shownRows = computed(() => rows.value.slice(0, rowLimit.value));

const kanji = computed(() => kanjiOf(props.list.words, episode.value, status));

const sortOptions = computed(() => {
  const base = (['useful', 'order', 'episode', 'rare'] as const).map((value) => ({
    value: value as 'impact' | PrepSort,
    label: t(`episodePrep.sort.${value}`),
    icon: null as string | null,
    badge: null as string | null,
  }));
  const impactOption = {
    value: 'impact' as const,
    label: t('episodePrep.sort.impact'),
    icon: studyPlan.value.hasImpact ? null : mdiCreation,
    badge: studyPlan.value.hasImpact ? null : 'Plus',
  };
  return [impactOption, ...base];
});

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

function practiceLevel(level: 0 | 1 | 2 | 3) {
  openEpisodeLevel(props.media.publicId, episode.value, level, { source: 'episode-page', peek: props.next, path: props.watchPath });
}

// ── The reader's states ────────────────────────────────────────────────────────────────────────────────────────

const loadingStates = ref(false);
let stateRequest = 0;
async function loadStates() {
  const request = ++stateRequest;
  loadingStates.value = false;
  if (!user.isLoggedIn || !vocabEnabled.value || !hasProfile.value) {
    states.value = null;
    return;
  }
  const ids = [...props.list.words.map((word) => word.id), ...props.list.unlisted.map((word) => word.id)].slice(0, 5000);
  if (ids.length === 0) return;
  loadingStates.value = true;
  try {
    const answer = await $fetch<{ known: number[]; ignored: number[]; learning: number[] }>(
      '/v1/user/vocabulary/states/lookup',
      { method: 'POST', body: { ids } },
    );
    if (request !== stateRequest) return;
    states.value = { known: new Set([...answer.known, ...answer.ignored]), learning: new Set(answer.learning) };
  } catch {
    // The guess from our most frequent words stands in.
    if (request === stateRequest) states.value = null;
  } finally {
    if (request === stateRequest) loadingStates.value = false;
  }
}

watch(() => user.userId, () => {
  marks.value = new Map();
  states.value = null;
});
watch(
  () => [props.list, user.userId, user.isLoggedIn, vocabEnabled.value, hasProfile.value] as const,
  () => {
    if (!import.meta.client) return;
    if (usedInitialStates) {
      usedInitialStates = false;
      return;
    }
    void loadStates();
  },
  { immediate: true },
);

</script>

<template>
  <div data-testid="episode-prep" class="pb-4">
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
            <NuxtLink :to="titlePath" class="block truncate text-xs font-semibold text-ink-faint hover:text-ink">{{ title }}</NuxtLink>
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
        </div>
      </div>
    </section>

    <MediaEpisodeStudyPlan
      v-if="!locked || sheetRevealed"
      :key="user.userId ?? 'guest'"
      :list="list"
      :media="media"
      :states="statuses"
      :base="coverage.withAnki"
      :ready="usesProfile"
      :loading="loadingStates"
      :initial-impact="initialImpact"
      :load-clip="loadClip"
      @login="signIn"
      @reload="loadStates"
      @added="marks.set($event, 'learning')"
      @plan="onPlanUpdate"
      @open-level="practiceLevel"
    />

    <section v-if="list.durationMs > 0 && (show === 'all' ? list.words.length > 0 : pool.length > 0)" class="mt-4 rounded-lg border border-hairline bg-card-background p-4 sm:p-5">
      <div class="mb-3.5">
        <h2 class="text-base font-semibold text-ink">
          {{ show === 'learn' && usesProfile ? $t('episodePrep.whereSaid') : $t('episodePrep.whereSaidAll') }}
        </h2>
        <p class="mt-1 text-sm text-ink-muted">
          {{ show === 'learn' && usesProfile ? $t('episodePrep.whereSaidHint') : $t('episodePrep.whereSaidAllHint') }}
        </p>
      </div>
      <div class="flex items-stretch gap-2.5">
        <div
          class="flex h-12 w-7 shrink-0 flex-col justify-between text-end text-[11px] leading-none tabular-nums text-ink-faint sm:h-16"
          aria-hidden="true"
        >
          <span>{{ densityPeak }}</span>
          <span v-if="densityPeak >= 4">{{ Math.round(densityPeak / 2) }}</span>
          <span>0</span>
        </div>
        <div class="min-w-0 flex-1">
          <div class="relative">
            <div class="pointer-events-none absolute inset-0 flex flex-col justify-between" aria-hidden="true">
              <span class="border-t border-dashed border-hairline/70" />
              <span class="border-t border-dashed border-hairline/50" />
              <span />
            </div>
            <fieldset class="relative flex h-12 min-w-0 items-end gap-px sm:h-16 sm:gap-0.5" data-testid="episode-prep-density" :aria-label="$t('episodePrep.whereSaid')" @mouseleave="hovered = null">
              <button
                v-for="(bucket, index) in density"
                :key="index"
                type="button"
                class="group/bar flex h-full min-w-0 flex-1 cursor-pointer items-end disabled:cursor-default"
                :disabled="bucket.wordIds.length === 0"
                :aria-pressed="range === index"
                :aria-label="`${formatClock(bucket.startMs)} · ${$t('mediaEpisodes.uniqueWords', { count: bucket.wordIds.length }, bucket.wordIds.length)}`"
                @mouseenter="hovered = bucket.wordIds.length ? index : null"
                @focus="hovered = bucket.wordIds.length ? index : null"
                @blur="hovered = null"
                @click="pickRange(index)"
              >
                <span
                  class="block w-full rounded-t-[3px] transition-[opacity,background-color] group-hover/bar:!opacity-100 group-focus-visible/bar:!opacity-100"
                  :class="bucket.wordIds.length === 0 ? 'bg-control-hover' : ''"
                  :style="{
                    height: bucket.wordIds.length ? `${12 + (88 * bucket.wordIds.length) / densityPeak}%` : '5%',
                    ...(bucket.wordIds.length
                      ? range === index
                        ? { background: 'light-dark(#2e7d63,#52b788)', opacity: 1 }
                        : {
                            background: 'light-dark(#527988,#6ea0b5)',
                            opacity: Number((0.28 + 0.72 * Math.pow(bucket.wordIds.length / densityPeak, 1.3)).toFixed(2)),
                          }
                      : {}),
                  }"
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
      </div>
    </section>

    <div
      v-if="chartWords.length > 0"
      class="mt-4 grid grid-cols-1 gap-4"
      :class="episodeCount >= 2 ? 'md:grid-cols-2' : ''"
    >
      <section data-testid="episode-prep-freq-chart" class="rounded-lg border border-hairline bg-card-background p-4 sm:p-5">
        <h2 class="text-base font-semibold text-ink">{{ $t('episodePrep.freqTitle') }}</h2>
        <p class="mt-1 text-sm text-ink-muted">{{ $t('episodePrep.freqHint') }}</p>
        <div class="mt-3.5 flex flex-col gap-2">
          <button
            v-for="band in freqBands"
            :key="band.key"
            type="button"
            :data-testid="`episode-prep-freq-${band.key}`"
            :aria-pressed="freqFilter === band.key"
            :disabled="band.count === 0"
            class="group grid grid-cols-[4.5rem_minmax(0,1fr)_5.25rem] items-center gap-2.5 rounded-md px-1.5 py-1 text-start text-xs tabular-nums transition-colors hover:bg-control-hover disabled:cursor-default disabled:opacity-45"
            :class="freqFilter === band.key ? 'bg-control-hover' : ''"
            @click="toggleFreq(band.key)"
          >
            <span class="font-medium" :class="freqFilter === band.key ? 'text-ink' : 'text-ink-muted group-hover:text-ink'">
              {{ band.label }}
            </span>
            <span class="h-2.5 overflow-hidden rounded-full bg-control-hover">
              <span
                class="block h-full rounded-full transition-[width,background-color] duration-200"
                :style="{
                  width: band.count ? `${Math.max(4, band.width)}%` : '0%',
                  background: freqFilter === band.key ? 'light-dark(#2e7d63,#52b788)' : 'light-dark(#527988,#6ea0b5)',
                }"
              />
            </span>
            <span class="text-end text-ink-muted">
              <span class="font-medium text-ink">{{ formatNumber(band.count) }}</span>
              <span class="ms-1 text-ink-faint">{{ band.pct }}%</span>
            </span>
          </button>
        </div>
      </section>

      <section
        v-if="episodeCount >= 2"
        data-testid="episode-prep-reuse-chart"
        class="flex flex-col justify-between rounded-lg border border-hairline bg-card-background p-4 sm:p-5"
      >
        <div>
          <h2 class="text-base font-semibold text-ink">{{ $t('episodePrep.reuseTitle') }}</h2>
          <p class="mt-1 text-sm text-ink-muted">{{ $t('episodePrep.reuseHint') }}</p>
        </div>
        <div class="mt-4 flex flex-col items-center gap-5 sm:flex-row sm:items-center">
          <div class="relative size-32 shrink-0">
            <svg viewBox="0 0 120 120" class="size-full" role="img" :aria-label="$t('episodePrep.reuseTitle')">
              <title>{{ $t('episodePrep.reuseTitle') }}</title>
              <circle cx="60" cy="60" :r="DONUT_R" fill="none" stroke="var(--control-hover)" stroke-width="14" />
              <!-- biome-ignore lint/a11y/useSemanticElements: SVG donut arc mirrors the keyboard-accessible legend buttons beside it -->
              <circle
                v-for="band in reuseBands"
                :key="band.key"
                v-show="band.count > 0"
                cx="60"
                cy="60"
                :r="DONUT_R"
                fill="none"
                role="button"
                tabindex="0"
                :stroke="band.color"
                stroke-width="14"
                stroke-linecap="butt"
                :stroke-dasharray="band.dashArray"
                :stroke-dashoffset="band.dashOffset"
                transform="rotate(-90 60 60)"
                class="cursor-pointer transition-opacity duration-200 hover:opacity-100 focus:outline-none"
                :style="{ opacity: reuseFilter && reuseFilter !== band.key ? 0.3 : 1 }"
                @click="toggleReuse(band.key)"
                @keydown.enter.prevent="toggleReuse(band.key)"
                @keydown.space.prevent="toggleReuse(band.key)"
              />
            </svg>
            <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
              <span class="text-xl font-semibold leading-none tabular-nums text-ink">{{ reuseCenter.pct }}%</span>
              <span class="mt-1 max-w-full truncate text-[11px] text-ink-faint">{{ reuseCenter.label }}</span>
            </div>
          </div>

          <div class="flex min-w-0 flex-1 flex-col gap-1.5 self-stretch justify-center">
            <button
              v-for="band in reuseBands"
              :key="band.key"
              type="button"
              :data-testid="`episode-prep-reuse-${band.key}`"
              :aria-pressed="reuseFilter === band.key"
              :disabled="band.count === 0"
              class="group flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-xs tabular-nums transition-colors hover:bg-control-hover disabled:cursor-default disabled:opacity-45"
              :class="reuseFilter === band.key ? 'bg-control-hover' : ''"
              @click="toggleReuse(band.key)"
            >
              <span class="flex min-w-0 items-center gap-2">
                <span class="size-2.5 shrink-0 rounded-full" :style="{ background: band.color }" aria-hidden="true" />
                <span class="truncate font-medium" :class="reuseFilter === band.key ? 'text-ink' : 'text-ink-muted group-hover:text-ink'">
                  {{ band.label }}
                </span>
              </span>
              <span class="shrink-0 text-ink-muted">
                <span class="font-medium text-ink">{{ formatNumber(band.count) }}</span>
                <span class="ms-1.5 text-ink-faint">{{ band.pct }}%</span>
              </span>
            </button>
          </div>
        </div>
      </section>
    </div>

    <div ref="wordbar" class="mt-7 scroll-mt-20">
      <div class="flex items-center gap-6 border-b border-hairline" role="tablist">
        <button
          type="button"
          role="tab"
          data-testid="episode-prep-tab-words"
          :aria-selected="tab === 'words'"
          class="-mb-px inline-flex items-center gap-2 border-b-2 pb-2.5 text-sm font-semibold transition-colors"
          :class="tab === 'words' ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'"
          @click="tab = 'words'"
        >
          <span>{{ $t('episodePrep.words') }}</span>
          <span class="rounded-full bg-surface-lift px-2 py-0.5 text-xs font-medium tabular-nums text-ink-faint">{{ formatNumber(rows.length) }}</span>
        </button>
        <button
          type="button"
          role="tab"
          data-testid="episode-prep-tab-kanji"
          :aria-selected="tab === 'kanji'"
          class="-mb-px inline-flex items-center gap-2 border-b-2 pb-2.5 text-sm font-semibold transition-colors"
          :class="tab === 'kanji' ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'"
          @click="tab = 'kanji'"
        >
          <span>{{ $t('episodePrep.kanji') }}</span>
          <span class="rounded-full bg-surface-lift px-2 py-0.5 text-xs font-medium tabular-nums text-ink-faint">{{ formatNumber(kanji.length) }}</span>
        </button>
      </div>

      <div v-if="tab === 'words' || at || kanjiFilter || freqFilter || reuseFilter" class="mt-3 mb-3 flex flex-wrap items-center gap-2.5">
        <template v-if="tab === 'words'">
          <fieldset class="flex rounded-md border border-hairline bg-card-background p-0.5 text-xs font-semibold" :aria-label="$t('episodePrep.viewLabel')">
            <button
              v-for="option in (['learn', 'all'] as const)"
              :key="option"
              type="button"
              :data-testid="`episode-prep-show-${option}`"
              :aria-pressed="show === option"
              class="h-[30px] rounded px-2.5 transition-colors"
              :class="show === option ? 'bg-control-hover text-ink' : 'text-ink-faint hover:text-ink'"
              @click="selectShow(option)"
            >
              {{ option === 'learn' ? $t('episodePrep.toLearn') : $t('episodePrep.allWords') }}
            </button>
          </fieldset>
        </template>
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
        <button
          v-if="freqFilter"
          type="button"
          data-testid="episode-prep-freq-clear"
          class="inline-flex h-7 items-center gap-1 rounded-full border border-[#52b788]/50 bg-card-background ps-2.5 pe-1.5 text-xs font-semibold"
          style="color:light-dark(#2e7d63,#52b788)"
          :aria-label="`${$t(`episodePrep.freqBands.${freqFilter}`)} ×`"
          @click="freqFilter = null"
        >
          <span>{{ $t(`episodePrep.freqBands.${freqFilter}`) }}</span>
          <UiBaseIcon :path="mdiClose" size="16" />
        </button>
        <button
          v-if="reuseFilter"
          type="button"
          data-testid="episode-prep-reuse-clear"
          class="inline-flex h-7 items-center gap-1 rounded-full border border-[#52b788]/50 bg-card-background ps-2.5 pe-1.5 text-xs font-semibold"
          style="color:light-dark(#2e7d63,#52b788)"
          :aria-label="`${$t(`episodePrep.reuseBands.${reuseFilter}`)} ×`"
          @click="reuseFilter = null"
        >
          <span>{{ $t(`episodePrep.reuseBands.${reuseFilter}`) }}</span>
          <UiBaseIcon :path="mdiClose" size="16" />
        </button>
        <template v-if="tab === 'words'">
          <input
            v-model="query"
            data-testid="episode-prep-search"
            inputmode="search"
            class="nd-input order-last h-9 w-full min-w-0 sm:order-none sm:ms-auto sm:w-72"
            :placeholder="$t('episodePrep.search')"
            :aria-label="$t('episodePrep.search')"
          />
          <UiSelectMenu
            :model-value="sort"
            class="ms-auto sm:ms-0"
            test-id="episode-prep-sort"
            :label="$t('episodePrep.sortLabel')"
            :options="sortOptions"
            align="end"
            @update:model-value="onSortChange"
          />
        </template>
      </div>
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
              <span class="line-clamp-2 text-sm text-ink-muted sm:line-clamp-none sm:truncate">
                <span>{{ word.gloss }}</span>
                <span
                  v-if="show === 'learn' && studyPlanUnlocked[word.id]"
                  class="ms-2 inline-flex items-center rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums"
                  style="background:light-dark(rgba(46,125,99,0.12),rgba(82,183,136,0.14));color:light-dark(#2e7d63,#52b788)"
                >
                  {{ $t('episodePlan.unlockedBadge', { count: studyPlanUnlocked[word.id] }) }}
                </span>
              </span>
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

    <div v-else class="mt-4 grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-2" data-testid="episode-prep-kanji-grid">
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
