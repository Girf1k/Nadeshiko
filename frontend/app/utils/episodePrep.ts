import type { Media } from '@brigadasos/nadeshiko-sdk';
import type { ComputedRef, InjectionKey } from 'vue';
import type { EpisodeStats } from '~~/server/api/media/episode-stats/[publicId].get';

// Preparing an episode before watching it (task 72): what the prep panel works out in the browser from the episode's
// words, their counts and the reader's word states. Kept apart from the component so it can be tested on its own.

/** One word of an episode, as the backend lists it. */
export interface PrepWord {
  id: number;
  headword: string;
  reading: string | null;
  furigana: Array<{ text: string; ruby?: string }> | null;
  gloss: string | null;
  /** Rank in our corpus; lower is more common. */
  frequency: number | null;
  name: boolean;
  /** Written in kana only. */
  kana: boolean;
  /** Segments of the episode that say it. */
  count: number;
  /** When each of those segments starts, in ms. */
  times: number[];
  /** Up to three segments that show it best, in time order. */
  segments: string[];
  firstEpisode: number;
  seriesEpisodes: number;
}

export interface EpisodeWordList {
  episode: number;
  segments: number;
  durationMs: number;
  words: PrepWord[];
  /** Words the dictionary does not list, only counted. */
  unlisted: Array<{ id: number; count: number }>;
}

export type WordStatus = 'known' | 'learning' | 'unknown';
export type PrepSort = 'useful' | 'order' | 'episode' | 'common' | 'rare';
export type PrepTarget = number | 'all';

export interface PrepFilters {
  onlyNew: boolean;
  onlyKey: boolean;
  hideKana: boolean;
  minCount: number;
  kanji: string | null;
}

/** The "I know about … words" choices for a reader without a profile. */
export const ESTIMATE_LEVELS = [1000, 3000, 5000, 10000] as const;
export type EstimateLevel = (typeof ESTIMATE_LEVELS)[number];
export const DEFAULT_ESTIMATE_LEVEL: EstimateLevel = 3000;
export const MIN_COUNT_CHOICES = [1, 2, 3, 5] as const;
export const DENSITY_BUCKETS = 60;
/** Words the pick button adds for a reader without a vocabulary profile. */
export const PICK_WITHOUT_PROFILE = 30;
/** How far the pick button lifts a reader with a profile, in points of coverage. */
export const PICK_LIFT = 4;

export const NO_FILTERS: PrepFilters = { onlyNew: false, onlyKey: false, hideKana: false, minCount: 1, kanji: null };

const HAN = /\p{Script=Han}/u;

/** The reader's states from their profile, or null to estimate from the chosen level. */
export interface ReaderStates {
  known: ReadonlySet<number>;
  learning: ReadonlySet<number>;
}

/** Where a word stands for this reader. `marks` (this session's own changes) win over the stored states. */
export function wordStatus(
  word: { id: number; frequency?: number | null },
  states: ReaderStates | null,
  level: number,
  marks: ReadonlyMap<number, WordStatus> = new Map(),
): WordStatus {
  const mark = marks.get(word.id);
  if (mark) return mark;
  if (states) return states.known.has(word.id) ? 'known' : states.learning.has(word.id) ? 'learning' : 'unknown';
  return word.frequency !== null && word.frequency !== undefined && word.frequency <= level ? 'known' : 'unknown';
}

/** Said here for the first time in the title. */
export function isNewHere(word: PrepWord, episode: number): boolean {
  return word.firstEpisode === episode;
}

/** A key word of the title: said in at least half of its episodes (titles of three episodes or more). */
export function isKeyWord(word: PrepWord, episodeCount: number): boolean {
  return episodeCount >= 3 && word.seriesEpisodes >= Math.ceil(episodeCount / 2);
}

/** How much learning a word pays off: often said here, said across the title, and new in this episode. */
export function usefulness(word: PrepWord, episode: number): number {
  return word.count * 3 + word.seriesEpisodes + (isNewHere(word, episode) ? 4 : 0);
}

export function passesFilters(word: PrepWord, filters: PrepFilters, episode: number, episodeCount: number): boolean {
  if (filters.hideKana && word.kana) return false;
  if (filters.onlyNew && !isNewHere(word, episode)) return false;
  if (filters.onlyKey && !isKeyWord(word, episodeCount)) return false;
  if (word.count < filters.minCount) return false;
  if (filters.kanji && !word.headword.includes(filters.kanji)) return false;
  return true;
}

export function activeFilterCount(filters: PrepFilters): number {
  return (
    Number(filters.onlyNew) +
    Number(filters.onlyKey) +
    Number(filters.hideKana) +
    Number(filters.minCount > 1) +
    Number(filters.kanji !== null)
  );
}

export function sortWords(words: readonly PrepWord[], sort: PrepSort, episode: number): PrepWord[] {
  const order: Record<PrepSort, (a: PrepWord, b: PrepWord) => number> = {
    useful: (a, b) => usefulness(b, episode) - usefulness(a, episode),
    order: (a, b) => (a.times[0] ?? 0) - (b.times[0] ?? 0),
    episode: (a, b) => b.count - a.count,
    common: (a, b) => (a.frequency ?? Number.MAX_SAFE_INTEGER) - (b.frequency ?? Number.MAX_SAFE_INTEGER),
    rare: (a, b) => (b.frequency ?? Number.MAX_SAFE_INTEGER) - (a.frequency ?? Number.MAX_SAFE_INTEGER),
  };
  return [...words].sort((a, b) => order[sort](a, b) || a.id - b.id);
}

export interface Coverage {
  /** Share of the episode's words the reader knows. */
  known: number;
  /** Plus the words already in Anki. */
  withAnki: number;
  /** Plus the selected words. */
  after: number;
}

/** Coverage as a share of the episode's word occurrences, unlisted words included. */
export function coverageOf(
  list: EpisodeWordList,
  statusById: (word: { id: number; frequency?: number | null }) => WordStatus,
  selected: ReadonlySet<number>,
): Coverage {
  let total = 0;
  let known = 0;
  let learning = 0;
  let picked = 0;
  const add = (word: { id: number; frequency?: number | null }, count: number) => {
    total += count;
    const status = statusById(word);
    if (status === 'known') known += count;
    else if (status === 'learning') learning += count;
    else if (selected.has(word.id)) picked += count;
  };
  for (const word of list.words) add(word, word.count);
  for (const word of list.unlisted) add({ id: word.id, frequency: null }, word.count);
  if (total === 0) return { known: 100, withAnki: 100, after: 100 };
  const pct = (value: number) => (value / total) * 100;
  return { known: pct(known), withAnki: pct(known + learning), after: pct(known + learning + picked) };
}

/** Each word's share of the episode, so a selection's gain can be added up. */
export function occurrenceTotal(list: EpisodeWordList): number {
  return (
    list.words.reduce((sum, word) => sum + word.count, 0) + list.unlisted.reduce((sum, word) => sum + word.count, 0)
  );
}

/** Two reachable targets a little above where the reader stands, then "all". */
export function targetsFor(current: number, reachable: number): PrepTarget[] {
  const ceiling = Math.floor(reachable);
  const first = Math.min(Math.ceil(current + 1.5), ceiling);
  const second = Math.min(first + 2, ceiling);
  const numbers = [...new Set([first, second])].filter((target) => target > current);
  return [...numbers, 'all'];
}

/** The most useful words until the target is reached, or every word for "all". */
export function selectForTarget(
  pool: readonly PrepWord[],
  current: number,
  total: number,
  target: PrepTarget,
  episode: number,
): Set<number> {
  const ranked = sortWords(pool, 'useful', episode);
  if (target === 'all') return new Set(ranked.map((word) => word.id));
  const picked = new Set<number>();
  let reached = current;
  for (const word of ranked) {
    if (reached >= target || total === 0) break;
    picked.add(word.id);
    reached += (word.count / total) * 100;
  }
  return picked;
}

export interface DensityBucket {
  /** Words still to learn said in this stretch. */
  count: number;
  startMs: number;
  endMs: number;
  /** Their ids, once each. */
  wordIds: number[];
  /** The first of them, to open from the strip. */
  first: { wordId: number; timeMs: number } | null;
  headwords: string[];
}

/** Where in the episode the words still to learn are said, in equal stretches. */
export function densityOf(words: readonly PrepWord[], durationMs: number, buckets = DENSITY_BUCKETS): DensityBucket[] {
  const span = Math.max(1, durationMs);
  const out: DensityBucket[] = Array.from({ length: buckets }, (_, index) => ({
    count: 0,
    startMs: Math.round((index / buckets) * span),
    endMs: Math.round(((index + 1) / buckets) * span),
    wordIds: [],
    first: null,
    headwords: [],
  }));
  for (const word of words) {
    for (const time of word.times) {
      const bucket = out[Math.min(buckets - 1, Math.max(0, Math.floor((time / span) * buckets)))];
      if (!bucket) continue;
      bucket.count += 1;
      if (!bucket.first || time < bucket.first.timeMs) bucket.first = { wordId: word.id, timeMs: time };
      if (!bucket.wordIds.includes(word.id)) {
        bucket.wordIds.push(word.id);
        bucket.headwords.push(word.headword);
      }
    }
  }
  return out;
}

export interface EpisodeKanji {
  char: string;
  count: number;
  words: string[];
  known: boolean;
  newHere: boolean;
}

/** The episode's kanji: known when a word the reader knows uses it, new when no earlier episode says it. */
export function kanjiOf(
  words: readonly PrepWord[],
  episode: number,
  statusById: (word: PrepWord) => WordStatus,
): EpisodeKanji[] {
  const found = new Map<string, EpisodeKanji & { first: number }>();
  for (const word of words) {
    if (word.name) continue;
    const known = statusById(word) === 'known';
    for (const char of new Set([...word.headword].filter((c) => HAN.test(c)))) {
      const entry = found.get(char) ?? {
        char,
        count: 0,
        words: [],
        known: false,
        newHere: false,
        first: word.firstEpisode,
      };
      entry.count += word.count;
      entry.words.push(word.headword);
      entry.known ||= known;
      entry.first = Math.min(entry.first, word.firstEpisode);
      found.set(char, entry);
    }
  }
  return [...found.values()]
    .map(({ first, ...entry }) => ({ ...entry, newHere: first === episode }))
    .sort((a, b) => Number(a.known) - Number(b.known) || b.count - a.count || a.char.localeCompare(b.char));
}

export function formatClock(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The words the pick button adds: the most useful until coverage rises by `PICK_LIFT` points, or a fixed number of
 * them for a reader without a profile. */
export function pickWords(
  pool: readonly PrepWord[],
  current: number | null,
  total: number,
  episode: number,
): Set<number> {
  if (current === null)
    return new Set(
      sortWords(pool, 'useful', episode)
        .slice(0, PICK_WITHOUT_PROFILE)
        .map((w) => w.id),
    );
  return selectForTarget(pool, current, total, Math.min(100, Math.ceil(current + PICK_LIFT)), episode);
}

/** "21 min", or "11 h 32 min" from an hour. */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

/** A title's difficulty from its episodes' mean 5k-word estimate, with the backend's per-episode cut-offs. */
export function titleDifficulty(figures: readonly EpisodeStats[]): EpisodeStats['difficulty'] {
  const mean = figures.reduce((sum, entry) => sum + entry.estimates.k5000, 0) / Math.max(1, figures.length);
  return mean >= 90 ? 'easy' : mean >= 82 ? 'medium' : 'hard';
}

/** What the episodes page hands its episode page. */
export interface EpisodePrepContext {
  media: Media;
  publicId: string;
  slug: string;
  title: string;
  titlePath: string;
  /** "Episodes", "Chapters" or "Videos". */
  unitLabel: string;
  episodeCount: number;
  episodes: Array<{
    number: number;
    label: string;
    locked: boolean;
    next: boolean;
    path: string;
    prepPath: string;
    i1Count: number;
  }>;
  statsOf: (episode: number) => EpisodeStats | null;
  listPath: string;
}

/** Where a reader opened an episode's words from, for the episode_prep_opened event. */
export type PrepOpenSource = 'list' | 'chart' | 'neighbour' | 'direct';

export const EPISODE_PREP_CONTEXT: InjectionKey<ComputedRef<EpisodePrepContext>> = Symbol('episode-prep');
