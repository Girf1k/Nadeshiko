export const levels = ['familiar', 'learning', 'weak', 'struggling', 'unseen'] as const;
export type KanjiLevel = (typeof levels)[number];
export type Grid = Record<Exclude<KanjiLevel, 'unseen'>, string>;
export interface GridDay {
  day: string;
  grid: Grid;
  reconstructed?: boolean;
}
export interface KanjiIndexRow {
  character: string;
  grade: number | null;
  strokes?: number;
  kanken?: string | null;
  jlpt: number | null;
  rank: number | null;
}
export interface GridResponse {
  days: GridDay[];
  decks?: string[];
  sources?: string[];
  appearance?: GridAppearance;
  token?: string;
  synced?: string | null;
  notes?: number[];
  fsrs?: boolean;
  replay?: ReplayWord[];
  index: KanjiIndexRow[];
}

export interface GridAppearance {
  size: number;
  colors: Record<KanjiLevel, string>;
}
// Only changes of daily evidence, never raw Anki review logs, fields or media.
export type Strength = 1 | 2 | 3 | 4; // struggling, learning, weak, mature
export interface ReviewSignal {
  note: number;
  deck: string;
  interval: number;
  retention: number | null;
  stable: boolean | null;
  strength: Strength;
  changes: [number, Strength][];
}

export interface ReplayWord {
  text: string;
  changes: [number, Strength][];
}
interface Evidence {
  known: Set<string>;
  learning: Set<string>;
  readings: Set<string>;
  trouble: Set<string>;
  mature: Set<string>;
}
export interface GridWord {
  text: string;
  strength?: Strength;
  known: boolean;
  trouble: boolean;
  parts: { text: string; ruby?: string }[] | null;
}
// Repeated characters and homographs do not create independent evidence. Never assign
// the reading of a multi-character run to each individual kanji.
export function classify(words: GridWord[]): Grid {
  const evidence = new Map<string, Evidence>();
  for (const word of words) {
    for (const character of new Set(word.text.match(/\p{Unified_Ideograph}/gu) ?? [])) {
      let entry = evidence.get(character);
      if (!entry) {
        entry = { known: new Set(), learning: new Set(), readings: new Set(), trouble: new Set(), mature: new Set() };
        evidence.set(character, entry);
      }
      const known = word.strength != null ? word.strength >= 3 : word.known;
      if (word.strength === 4) entry.mature.add(word.text);
      (known ? entry.known : entry.learning).add(word.text);
      if (word.trouble || word.strength === 1) entry.trouble.add(word.text);
      if (known)
        for (const part of word.parts ?? []) if (part.text === character && part.ruby) entry.readings.add(part.ruby);
    }
  }
  const result: Grid = { familiar: '', learning: '', weak: '', struggling: '' };
  for (const [glyph, e] of evidence) {
    const seen = new Set([...e.known, ...e.learning]).size;
    const clean = [...e.known].filter((w) => !e.trouble.has(w)).length;
    if (e.trouble.size * 2 >= seen) result.struggling += glyph;
    else if ((e.mature.size >= 2 && clean >= 2) || clean >= 3 || (clean >= 2 && e.readings.size >= 2))
      result.familiar += glyph;
    else if (e.known.size) result.weak += glyph;
    else result.learning += glyph;
  }
  return result;
}
