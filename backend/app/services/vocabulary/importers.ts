/**
 * Vocabulary importers for Jiten JSON exports and AnkiConnect batches (task 56).
 * Pure matching logic so it is unit-tested independently of HTTP/DB and safe to run inside pg-boss chunks.
 */

import type { IdentifyQuery } from '@app/services/dictionary/identify';
import { lookupKeys, toHiragana } from '@app/services/dictionary/import/entries';
import {
  addCandidatesForKey,
  scoreAttributionWord,
  type WordAttributionLookup,
} from '@app/services/search/segmentDocument/wordAttribution';
import { VOCAB_STATE, type VocabStateCode } from './types';

export const MAX_IMPORT_WORDS = 50_000;

export interface JitenExportItem {
  wordId?: number;
  WordId?: number;
  state?: string | number;
  State?: string | number;
  states?: string[];
  States?: string[];
  /** Optional timestamp (ISO or epoch ms). */
  lastReview?: string | number;
}

export interface ParsedImportEntry {
  wordId: number;
  state: VocabStateCode;
  observedAtMs: number;
  lapses?: number;
  isLeech?: boolean;
  cardCount?: number;
  suspendedCount?: number;
  noteId?: number;
}

const STATE_PRIORITY: Readonly<Record<VocabStateCode, number>> = {
  [VOCAB_STATE.KNOWN]: 5,
  [VOCAB_STATE.LEARNING]: 4,
  [VOCAB_STATE.IGNORED]: 3,
  // Another note for the same word that has been studied says more than one still waiting in Anki's new queue.
  [VOCAB_STATE.NEW]: 2,
  [VOCAB_STATE.UNKNOWN]: 1,
};

function mapJitenState(item: JitenExportItem): VocabStateCode | null {
  const rawStates: string[] = [];
  if (Array.isArray(item.states)) rawStates.push(...item.states);
  if (Array.isArray(item.States)) rawStates.push(...item.States);
  const single = item.state ?? item.State;
  if (typeof single === 'string') rawStates.push(single);
  if (typeof single === 'number') {
    // Jiten KnownState enum: 1=New, 2=Young, 3=Mature, 4=Mastered, 5=Blacklisted (or flags)
    if (single === 3 || single === 4) return VOCAB_STATE.KNOWN;
    if (single === 5) return VOCAB_STATE.IGNORED;
    if (single === 1 || single === 2) return VOCAB_STATE.LEARNING;
  }

  const lower = rawStates.map((s) => s.toLowerCase());
  if (lower.some((s) => s.includes('master') || s.includes('mature') || s === 'known')) return VOCAB_STATE.KNOWN;
  if (lower.some((s) => s.includes('blacklist') || s.includes('ignor'))) return VOCAB_STATE.IGNORED;
  if (lower.some((s) => s.includes('young') || s.includes('learn') || s.includes('due') || s === 'new')) {
    return VOCAB_STATE.LEARNING;
  }
  return null;
}

/** A card from an FSRS vocabulary backup (`{ cards: [...] }`), with the backup's one-letter keys. */
export interface FsrsBackupCard {
  /** JMdict ent_seq. */
  w?: number;
  /** FsrsState: 0 New, 1 Learning, 2 Review, 3 Relearning, 4 Blacklisted, 5 Mastered, 6 Suspended. */
  s?: number;
  /** Due date, Unix seconds. */
  du?: number;
  /** Last review, Unix seconds. */
  lr?: number | null;
}

/** A reviewed card counts as known ("mature") once its interval reaches 21 days. */
const MATURE_INTERVAL_SECONDS = 21 * 24 * 60 * 60;

function mapFsrsBackupCard(card: FsrsBackupCard): VocabStateCode | null {
  switch (card.s) {
    case 5:
      return VOCAB_STATE.KNOWN;
    case 4:
      return VOCAB_STATE.IGNORED;
    case 1:
      return VOCAB_STATE.LEARNING;
    case 2:
    case 3:
    case 6: {
      const due = Number(card.du);
      const lastReview = Number(card.lr);
      const mature =
        card.lr != null &&
        Number.isFinite(due) &&
        Number.isFinite(lastReview) &&
        due - lastReview >= MATURE_INTERVAL_SECONDS;
      return mature ? VOCAB_STATE.KNOWN : VOCAB_STATE.LEARNING;
    }
    default:
      // 0 New: never studied, so it says nothing about what the user knows.
      return null;
  }
}

function isFsrsBackup(payload: unknown): payload is { cards: unknown[] } {
  return !!payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).cards);
}

function keepStrongest(byWordId: Map<number, ParsedImportEntry>, entry: ParsedImportEntry): void {
  const prev = byWordId.get(entry.wordId);
  if (!prev || STATE_PRIORITY[entry.state] > STATE_PRIORITY[prev.state]) byWordId.set(entry.wordId, entry);
}

/**
 * Parses an FSRS vocabulary backup ( `{ cards: [{ w, r, s, du, lr }] }`) or a
 * Nadeshiko JSON backup (`{ words: [{ wordId, state }] }`, or a bare array of those) into deduplicated JMdict
 * `ent_seq` entries. Because the backup keys by `(wordId, readingIndex)` and we key by `wordId`, multiple readings of
 * the same word merge by keeping the strongest state (`known` > `learning` > `ignored`).
 */
export function parseJitenExportJson(payload: unknown, nowMs: number = Date.now()): ParsedImportEntry[] {
  const byWordId = new Map<number, ParsedImportEntry>();

  if (isFsrsBackup(payload)) {
    for (const raw of payload.cards) {
      if (!raw || typeof raw !== 'object') continue;
      const card = raw as FsrsBackupCard;
      const wordId = Number(card.w);
      if (!Number.isInteger(wordId) || wordId <= 0) continue;
      const state = mapFsrsBackupCard(card);
      if (state === null) continue;
      const lastReview = Number(card.lr);
      const observedAtMs = card.lr != null && Number.isFinite(lastReview) ? lastReview * 1000 : nowMs;
      keepStrongest(byWordId, { wordId, state, observedAtMs });
      if (byWordId.size >= MAX_IMPORT_WORDS) break;
    }
    return [...byWordId.values()].sort((a, b) => a.wordId - b.wordId);
  }

  const rawList: unknown[] = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).words)
      ? ((payload as Record<string, unknown>).words as unknown[])
      : [];

  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as JitenExportItem;
    const wordId = Number(item.wordId ?? item.WordId);
    if (!Number.isInteger(wordId) || wordId <= 0) continue;

    const state = mapJitenState(item);
    if (state === null) continue;

    let observedAtMs = nowMs;
    if (typeof item.lastReview === 'number' && Number.isFinite(item.lastReview)) {
      observedAtMs = item.lastReview;
    } else if (typeof item.lastReview === 'string') {
      const parsed = Date.parse(item.lastReview);
      if (Number.isFinite(parsed)) observedAtMs = parsed;
    }

    keepStrongest(byWordId, { wordId, state, observedAtMs });
    if (byWordId.size >= MAX_IMPORT_WORDS) break;
  }

  return [...byWordId.values()].sort((a, b) => a.wordId - b.wordId);
}

const HAS_JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const SENTENCE_PUNCT = /[。！？!?]/;
const MARKED_WORD = /<(?:b|strong|u)\b[^>]*>([^<]+)<\/(?:b|strong|u)>|\{\{c\d+::([^:}]+)(?:::[^}]*)?\}\}/i;

/**
 * Cleans a raw Anki field value: extracts bold/underlined/cloze target if it looks like a sentence,
 * removes `<rt>` ruby readings and HTML tags, strips Anki bracket furigana (`食[た]べる` -> `食べる`),
 * and trims surrounding punctuation/whitespace.
 */
export function cleanAnkiFieldValue(raw: string): { cleaned: string; extractedFromSentence: boolean } {
  let text = raw.trim();
  if (!text) return { cleaned: '', extractedFromSentence: false };

  let extractedFromSentence = false;
  // If the field looks like a sentence with a highlighted target word (`<b>`, `<u>`, cloze), take that target first.
  const marked = MARKED_WORD.exec(text);
  if (marked && (text.length > 16 || SENTENCE_PUNCT.test(text))) {
    const inner = (marked[1] ?? marked[2] ?? '').trim();
    if (inner && HAS_JAPANESE.test(inner)) {
      text = inner;
      extractedFromSentence = true;
    }
  }

  // Strip <rt>...</rt> ruby readings before stripping remaining HTML tags.
  text = text.replace(/<rt\b[^>]*>.*?<\/rt>/gis, '');
  text = text.replace(/<rp\b[^>]*>.*?<\/rp>/gis, '');
  text = text.replace(/<[^>]+>/g, '');
  // Decode common HTML entities
  text = text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
  // Strip Anki bracket furigana: `食[た]べる` or ` 漢字[かんじ]` -> `食べる`, `漢字`
  text = text.replace(/\[[^\]]+\]/g, '');
  // Strip sound tags `[sound:...]` (already removed above) and surrounding spaces/tildes
  text = text.replace(/\s+/g, '').replace(/^[〜~・]+|[〜~・]+$/g, '');

  return { cleaned: text, extractedFromSentence };
}

export interface AnkiNoteItem {
  noteId: number;
  rawWord: string;
  rawReading?: string;
  /** Maximum review interval (days) across this note's cards; 0 with `reps` 0 = never reviewed (`new`). */
  intervalDays: number;
  /** Number of reviews (> 0 means studied even if interval is 0). */
  reps: number;
  /** Number of lapses (times forgotten in Anki) for leech tracking. */
  lapses?: number;
  /** True when the Anki note carries Anki's `leech` tag. */
  isLeech?: boolean;
  /** Total number of Anki cards belonging to this note. */
  cardCount?: number;
  /** Number of suspended Anki cards (`queue === -1`) belonging to this note. */
  suspendedCount?: number;
  suspended?: boolean;
  /** Optional explicit state override (used by JPDB, WaniKani, etc.) bypassing intervalDays calculation. */
  explicitState?: VocabStateCode;
  /** Optional observation timestamp (epoch ms) for this item. */
  observedAtMs?: number;
}

export type UnmatchedReason = 'empty' | 'non_word' | 'sentence' | 'not_in_dict';

export interface AnkiMatchResult {
  matched: ParsedImportEntry[];
  ambiguous: Array<{ noteId: number; raw: string; cleaned: string; candidates: number[] }>;
  unmatched: Array<{ noteId: number; raw: string; reason: UnmatchedReason }>;
  skipped: number;
}

export function matchAnkiItems(
  items: readonly AnkiNoteItem[],
  lookup: WordAttributionLookup,
  aliases: ReadonlyMap<string, number | null> = new Map(),
  options: { matureIntervalDays?: number; includeSuspended?: boolean; nowMs?: number } = {},
): AnkiMatchResult {
  const matureDays = options.matureIntervalDays ?? 21;
  const includeSuspended = options.includeSuspended ?? false;
  const nowMs = options.nowMs ?? Date.now();

  const matchedMap = new Map<number, ParsedImportEntry>();
  const ambiguous: AnkiMatchResult['ambiguous'] = [];
  const unmatched: AnkiMatchResult['unmatched'] = [];
  let skipped = 0;

  for (const item of items) {
    if (item.suspended && !includeSuspended) {
      skipped++;
      continue;
    }
    // A note never reviewed (all cards still in Anki's new queue) is `new`: the reader is about to study it, which
    // is not the same as not knowing it exists. Reviewed notes keep the interval rule.
    const neverReviewed = item.reps <= 0 && item.intervalDays <= 0;
    const state: VocabStateCode =
      item.explicitState ??
      (neverReviewed ? VOCAB_STATE.NEW : item.intervalDays >= matureDays ? VOCAB_STATE.KNOWN : VOCAB_STATE.LEARNING);
    const itemObservedAt = item.observedAtMs && item.observedAtMs > 0 ? item.observedAtMs : nowMs;
    const itemLapses =
      typeof item.lapses === 'number' && Number.isFinite(item.lapses) && item.lapses > 0
        ? Math.min(32_767, Math.round(item.lapses))
        : 0;
    const itemIsLeech = item.isLeech === true;
    const itemCardCount =
      typeof item.cardCount === 'number' && Number.isFinite(item.cardCount) && item.cardCount > 0
        ? Math.min(32_767, Math.round(item.cardCount))
        : 0;
    const itemSuspendedCount =
      typeof item.suspendedCount === 'number' && Number.isFinite(item.suspendedCount) && item.suspendedCount > 0
        ? Math.min(itemCardCount || 32_767, Math.round(item.suspendedCount))
        : 0;

    const itemNoteId =
      typeof item.noteId === 'number' && Number.isSafeInteger(item.noteId) && item.noteId > 0 ? item.noteId : 0;

    const recordMatch = (wordId: number) => {
      const prev = matchedMap.get(wordId);
      const prevLapses = prev?.lapses ?? 0;
      const prevIsLeech = Boolean(prev?.isLeech);
      const nextLapses = Math.max(prevLapses, itemLapses);
      const nextIsLeech = prevIsLeech || itemIsLeech;
      const nextCardCount = Math.min(32_767, (prev?.cardCount ?? 0) + itemCardCount);
      const nextSuspendedCount = Math.min(nextCardCount || 32_767, (prev?.suspendedCount ?? 0) + itemSuspendedCount);
      // Prefer the note that carries the leech tag or the highest lapse count so Leech Rescue targets the right note.
      const takeItemNoteId =
        itemNoteId > 0 &&
        (!prev?.noteId ||
          (itemIsLeech && !prevIsLeech) ||
          (itemIsLeech === prevIsLeech && itemLapses > prevLapses) ||
          (itemIsLeech === prevIsLeech &&
            itemLapses === prevLapses &&
            STATE_PRIORITY[state] > STATE_PRIORITY[prev.state]));
      const nextNoteId = takeItemNoteId ? itemNoteId : (prev?.noteId ?? 0);
      if (!prev || STATE_PRIORITY[state] > STATE_PRIORITY[prev.state]) {
        matchedMap.set(wordId, {
          wordId,
          state,
          observedAtMs: itemObservedAt,
          ...(nextLapses > 0 ? { lapses: nextLapses } : {}),
          ...(nextIsLeech ? { isLeech: true } : {}),
          ...(nextCardCount > 0 ? { cardCount: nextCardCount } : {}),
          ...(nextSuspendedCount > 0 ? { suspendedCount: nextSuspendedCount } : {}),
          ...(nextNoteId > 0 ? { noteId: nextNoteId } : {}),
        });
      } else {
        if (nextLapses > (prev.lapses ?? 0)) prev.lapses = nextLapses;
        if (nextIsLeech) prev.isLeech = true;
        if (nextCardCount > 0) prev.cardCount = nextCardCount;
        if (nextSuspendedCount > 0) prev.suspendedCount = nextSuspendedCount;
        if (nextNoteId > 0) prev.noteId = nextNoteId;
      }
    };

    // 1. Reader's explicit alias rule always wins before automatic matching
    if (aliases.has(item.rawWord)) {
      const aliasWordId = aliases.get(item.rawWord);
      if (aliasWordId === null || aliasWordId === undefined) {
        skipped++; // marked "not a word"
        continue;
      }
      recordMatch(aliasWordId);
      continue;
    }

    const { cleaned } = cleanAnkiFieldValue(item.rawWord);
    if (!cleaned) {
      unmatched.push({ noteId: item.noteId, raw: item.rawWord, reason: 'empty' });
      continue;
    }
    if (!HAS_JAPANESE.test(cleaned)) {
      unmatched.push({ noteId: item.noteId, raw: item.rawWord, reason: 'non_word' });
      continue;
    }
    if (cleaned.length > 16 || SENTENCE_PUNCT.test(cleaned)) {
      unmatched.push({ noteId: item.noteId, raw: item.rawWord, reason: 'sentence' });
      continue;
    }

    const readingClean = item.rawReading ? toHiragana(cleanAnkiFieldValue(item.rawReading).cleaned) : undefined;
    const findCandidates = (term: string): Set<number> => {
      const ids = new Set<number>();
      for (const k of lookupKeys(term)) {
        addCandidatesForKey(lookup, k, ids, true);
      }
      return ids;
    };

    let matchedTerm = cleaned;
    let candidateIds = findCandidates(cleaned);
    // Common Anki pattern: suru-verbs stored with する attached (e.g. 勉強する -> 勉強) or trailing な on na-adjectives.
    if (candidateIds.size === 0 && cleaned.length > 2 && cleaned.endsWith('する')) {
      const stem = cleaned.slice(0, -2);
      const stemIds = findCandidates(stem);
      if (stemIds.size > 0) {
        matchedTerm = stem;
        candidateIds = stemIds;
      }
    }
    if (candidateIds.size === 0 && cleaned.length > 2 && cleaned.endsWith('な')) {
      const stem = cleaned.slice(0, -1);
      const stemIds = findCandidates(stem);
      if (stemIds.size > 0) {
        matchedTerm = stem;
        candidateIds = stemIds;
      }
    }

    if (candidateIds.size === 0) {
      unmatched.push({ noteId: item.noteId, raw: item.rawWord, reason: 'not_in_dict' });
      continue;
    }

    const query: IdentifyQuery = {
      lemma: matchedTerm,
      surface: matchedTerm,
      reading: readingClean || undefined,
      locale: 'en',
    };

    const scored = [...candidateIds]
      .map((id) => {
        const word = lookup.words.get(id);
        return word ? { id, word, score: scoreAttributionWord(word, query) } : null;
      })
      .filter(
        (x): x is { id: number; word: NonNullable<ReturnType<typeof lookup.words.get>>; score: number } => x !== null,
      )
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    if (!best) {
      unmatched.push({ noteId: item.noteId, raw: item.rawWord, reason: 'not_in_dict' });
      continue;
    }

    // Only flag as ambiguous when the top two candidates are BOTH common or closely tied in frequency.
    // If one candidate is clearly dominant in corpus frequency (>= 3x more frequent), pick it automatically.
    const second = scored[1];
    const bestPm = best.word.perMillion;
    const secondPm = second?.word.perMillion ?? 0;
    const clearlyDominant = bestPm >= 5 && bestPm >= secondPm * 3;
    if (second && !clearlyDominant && best.score - second.score < 10) {
      ambiguous.push({
        noteId: item.noteId,
        raw: item.rawWord,
        cleaned,
        candidates: scored.slice(0, 5).map((s) => s.id),
      });
      continue;
    }

    recordMatch(best.id);
  }

  return {
    matched: [...matchedMap.values()].sort((a, b) => a.wordId - b.wordId),
    ambiguous,
    unmatched,
    skipped,
  };
}

/** Unmatched notes per reason, so analytics can tell sentence decks from wrong fields and dictionary gaps. */
export function countUnmatchedByReason(
  unmatched: AnkiMatchResult['unmatched'],
): Partial<Record<UnmatchedReason, number>> {
  const counts: Partial<Record<UnmatchedReason, number>> = {};
  for (const u of unmatched) counts[u.reason] = (counts[u.reason] ?? 0) + 1;
  return counts;
}

const KANA_ONLY = /^[\u3040-\u30ffー・\s]+$/;

/**
 * Parses a plain-text, CSV, TSV, or Anki `.txt` export into `AnkiNoteItem[]` so it can flow through
 * the same JMdict matcher. Skips Anki `#` header lines and blank lines.
 */
export function parseTextVocabularyLines(
  text: string,
  targetState: 'known' | 'learning' | 'ignored' = 'known',
): AnkiNoteItem[] {
  const lines = text.split(/\r?\n/);
  const items: AnkiNoteItem[] = [];
  const intervalDays = targetState === 'learning' ? 1 : 30;

  for (let i = 0; i < lines.length && items.length < MAX_IMPORT_WORDS; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith('#')) continue;

    const cols = line.includes('\t') ? line.split('\t') : line.includes(',') ? line.split(',') : [line];
    const stripQuotes = (s: string) =>
      s
        .trim()
        .replace(/^"(.*)"$/, '$1')
        .trim();
    const rawWord = stripQuotes(cols[0] ?? '');
    if (!rawWord) continue;

    const col1 = cols[1] ? stripQuotes(cols[1]) : '';
    const rawReading = col1 && KANA_ONLY.test(col1) ? col1 : undefined;

    items.push({
      noteId: i + 1,
      rawWord,
      rawReading,
      intervalDays,
      reps: 1,
      suspended: false,
    });
  }
  return items;
}

const JPDB_PASS_GRADES = new Set(['okay', 'easy', 'pass', 'hard', 'known']);

/**
 * Maps a JPDB `card_state` (string or string[]) from `/api/v1/lookup-vocabulary` to our `VocabStateCode`.
 */
export function mapJpdbCardState(raw: unknown): VocabStateCode | null {
  const states = Array.isArray(raw)
    ? raw.filter((s): s is string => typeof s === 'string').map((s) => s.toLowerCase())
    : typeof raw === 'string'
      ? [raw.toLowerCase()]
      : [];
  if (states.length === 0) return null;
  if (states.includes('blacklisted')) return VOCAB_STATE.IGNORED;
  if (states.includes('known') || states.includes('never-forget')) return VOCAB_STATE.KNOWN;
  if (
    states.includes('learning') ||
    states.includes('failed') ||
    states.includes('due') ||
    states.includes('overdue')
  ) {
    return VOCAB_STATE.LEARNING;
  }
  return null;
}

interface JpdbReviewCard {
  vid?: number;
  spelling?: string;
  reading?: string;
  reviews?: Array<{ timestamp?: number; grade?: string }>;
}

/**
 * Parses JPDB's exported `reviews.json` (`cards_vocabulary_jp_en` / `cards_vocabulary_en_jp`)
 * into `AnkiNoteItem[]` with `explicitState` and `observedAtMs`.
 */
export function parseJpdbReviewsJson(payload: unknown, nowMs: number = Date.now()): AnkiNoteItem[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  const rawCards: JpdbReviewCard[] = [];
  if (Array.isArray(obj.cards_vocabulary_jp_en)) rawCards.push(...(obj.cards_vocabulary_jp_en as JpdbReviewCard[]));
  if (Array.isArray(obj.cards_vocabulary_en_jp)) rawCards.push(...(obj.cards_vocabulary_en_jp as JpdbReviewCard[]));

  const items: AnkiNoteItem[] = [];
  for (let i = 0; i < rawCards.length && items.length < MAX_IMPORT_WORDS; i++) {
    const card = rawCards[i];
    if (!card || typeof card.spelling !== 'string' || !card.spelling.trim()) continue;
    const reviews = Array.isArray(card.reviews) ? card.reviews : [];
    if (reviews.length === 0) continue;

    let passCount = 0;
    let firstTs = Number.POSITIVE_INFINITY;
    let lastTs = 0;
    let lastGrade = '';
    for (const r of reviews) {
      const ts = typeof r?.timestamp === 'number' && Number.isFinite(r.timestamp) ? r.timestamp : 0;
      const grade = typeof r?.grade === 'string' ? r.grade.toLowerCase() : '';
      if (JPDB_PASS_GRADES.has(grade)) passCount++;
      if (ts > 0 && ts < firstTs) firstTs = ts;
      if (ts >= lastTs) {
        lastTs = ts;
        lastGrade = grade;
      }
    }

    const spanDays = Number.isFinite(firstTs) && lastTs > firstTs ? (lastTs - firstTs) / 86_400 : 0;
    const lastPassed = JPDB_PASS_GRADES.has(lastGrade);
    const isKnown = lastPassed && (passCount >= 2 || spanDays >= 7 || lastGrade === 'easy' || lastGrade === 'known');
    const observedAtMs = lastTs > 0 ? (lastTs > 1e12 ? lastTs : lastTs * 1000) : nowMs;

    items.push({
      noteId: typeof card.vid === 'number' && card.vid > 0 ? card.vid : i + 1,
      rawWord: card.spelling.trim(),
      rawReading: typeof card.reading === 'string' && card.reading.trim() ? card.reading.trim() : undefined,
      intervalDays: isKnown ? 30 : 1,
      reps: reviews.length,
      explicitState: isKnown ? VOCAB_STATE.KNOWN : VOCAB_STATE.LEARNING,
      observedAtMs,
    });
  }
  return items;
}

export interface WaniKaniAssignmentInput {
  subjectId: number;
  srsStage: number;
  observedAtMs: number;
}

export interface WaniKaniSubjectInput {
  id: number;
  characters: string;
  reading?: string;
}

/**
 * Maps WaniKani v2 assignments + subjects into `AnkiNoteItem[]` for our JMdict matcher.
 * Default: `srs_stage >= 5` (Guru I+) -> `known`, `1..4` (Apprentice) -> `learning`.
 */
export function buildWaniKaniImportItems(
  assignments: readonly WaniKaniAssignmentInput[],
  subjects: ReadonlyMap<number, WaniKaniSubjectInput>,
  options: { minKnownStage?: number; includeLearning?: boolean } = {},
): AnkiNoteItem[] {
  const minKnownStage = options.minKnownStage ?? 5;
  const includeLearning = options.includeLearning ?? true;
  const items: AnkiNoteItem[] = [];

  for (const a of assignments) {
    if (items.length >= MAX_IMPORT_WORDS) break;
    if (a.srsStage <= 0) continue;
    const isKnown = a.srsStage >= minKnownStage;
    if (!isKnown && !includeLearning) continue;
    const subj = subjects.get(a.subjectId);
    if (!subj || !subj.characters.trim()) continue;

    items.push({
      noteId: subj.id,
      rawWord: subj.characters.trim(),
      rawReading: subj.reading?.trim() || undefined,
      intervalDays: isKnown ? 30 : 1,
      reps: a.srsStage,
      explicitState: isKnown ? VOCAB_STATE.KNOWN : VOCAB_STATE.LEARNING,
      observedAtMs: a.observedAtMs,
    });
  }

  return items;
}
