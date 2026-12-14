import {
  classify,
  type GridResponse,
  type GridDay,
  type ReviewSignal,
  type Strength,
} from '@brigadasos/nadeshiko-shared/kanjiGrid';
import type { Invoke } from '~/utils/leechMetadata';
interface Review {
  id: number;
  ease: number;
  type: number;
  ivl?: number;
  interval?: number;
}
interface Card {
  cardId: number;
  note: number;
  deckName: string;
  interval: number;
  memoryState?: { stability?: number } | null;
}
const dayMs = 86400000;
function score(interval: number, hits: number[], stable: boolean | null): Strength {
  const rate = hits.length ? hits.filter(Boolean).length / hits.length : 1;
  if (hits.at(-1) === 0 || (hits.length >= 3 && rate < 0.75)) return 1;
  if (hits.length >= 3 && rate >= 0.85 && (stable ?? interval >= 21)) return 4;
  return interval >= 7 ? 3 : 2;
}
export function reviewSignal(card: Card, reviews: Review[], stable: boolean | null): ReviewSignal | null {
  const hits: number[] = [];
  const daily = new Map<number, Strength>();
  for (const log of [...reviews].sort((a, b) => a.id - b.id)) {
    if (![0, 1, 2, 3].includes(log.type) || log.ease < 1 || log.ease > 4 || !Number.isSafeInteger(log.id)) continue;
    if (log.type === 1) {
      hits.push(log.ease === 1 ? 0 : 1);
      if (hits.length > 20) hits.shift();
    }
    daily.set(Math.floor(log.id / dayMs), score(log.ivl ?? log.interval ?? 0, hits, null));
  }
  if (!daily.size) return null;
  const changes: ReviewSignal['changes'] = [];
  for (const item of daily) if (item[1] !== changes.at(-1)?.[1]) changes.push(item);
  const interval = Math.max(0, card.interval);
  return {
    note: card.note,
    deck: card.deckName,
    interval,
    retention: hits.length ? Math.round((hits.filter(Boolean).length / hits.length) * 100) : null,
    stable,
    strength: score(interval, hits, stable),
    changes,
  };
}
export async function collectReviews(notes: number[], invoke: Invoke, progress: (n: number) => void) {
  const call = async (action: string, params: object) => {
    const response = await invoke(action, params, { silent: true });
    if (!response || response.error || response.result == null) throw new Error(String(response?.error ?? action));
    return response.result;
  };
  let fsrs: Set<number> | undefined;
  let stable: Set<number> | undefined;
  try {
    const all = (await call('findCards', { query: 'prop:s>0' })) as number[];
    if (all.length) {
      const high = (await call('findCards', { query: 'prop:s>=21' })) as number[];
      fsrs = new Set(all);
      stable = new Set(high);
    }
  } catch {
    /* Older schedulers supply only intervals. */
  }
  const results: ReviewSignal[] = [];
  let supportsFields = true;

  for (let start = 0; start < notes.length; start += 200) {
    const batch = notes.slice(start, start + 200);
    const batchSet = new Set(batch);
    const ids = (await call('findCards', { query: `nid:${batch.join(',')}` })) as number[];
    if (!Array.isArray(ids)) throw new Error('Invalid card list');
    for (let i = 0; i < ids.length; i += 200) {
      const cards = ids.slice(i, i + 200);
      let info: Card[];
      if (supportsFields) {
        try {
          info = (await call('cardsInfo', { cards, fields: ['cardId', 'note', 'deckName', 'interval'] })) as Card[];
        } catch (error) {
          if (!/fields|unexpected keyword|invalid param/i.test(String(error))) throw error;
          supportsFields = false;
          info = (await call('cardsInfo', { cards })) as Card[];
        }
      } else {
        info = (await call('cardsInfo', { cards })) as Card[];
      }
      const logs = (await call('getReviewsOfCards', { cards })) as Record<number, Review[]>;
      if (info.length !== cards.length) throw new Error('Incomplete cards');
      for (const card of info) {
        if (!batchSet.has(card.note) || !Number.isFinite(card.interval) || !Array.isArray(logs[card.cardId]))
          throw new Error('Incomplete reviews');
        const stability = card.memoryState?.stability;
        const signal = reviewSignal(
          card,
          logs[card.cardId] ?? [],
          stability != null ? stability >= 21 : fsrs?.has(card.cardId) ? !!stable?.has(card.cardId) : null,
        );
        if (signal) results.push(signal);
      }
    }
    progress(start + batch.length);
  }
  if (!results.length) throw new Error('No matching reviews');
  return results;
}
export function withReplay(response?: GridResponse): GridDay[] {
  if (!response) return [];
  const words = response.replay ?? [];
  if (!words.length) return response.days;
  const timeline = new Map(response.days.map((day) => [day.day, day]));
  const dates = new Set<number>();
  for (const word of words) for (const [date] of word.changes) dates.add(date);
  const last = response.days.at(-1)?.day;
  for (const date of dates) {
    const day = new Date(date * dayMs).toISOString().slice(0, 10);
    if (timeline.has(day) || !last || day >= last) continue;
    // Evaluate lazily and cache per reconstructed day so timeline playback/scrubbing stays O(1) on repeat reads.
    let cached: GridDay['grid'] | undefined;
    timeline.set(day, {
      day,
      reconstructed: true,
      get grid() {
        if (cached) return cached;
        const byWord = new Map<string, Strength>();
        for (const word of words) {
          const rating = word.changes.findLast(([d]) => d <= date)?.[1];
          if (rating) byWord.set(word.text, Math.min(rating, byWord.get(word.text) ?? 4) as Strength);
        }
        cached = classify(
          [...byWord].map(([text, strength]) => ({
            text,
            strength,
            known: strength >= 3,
            trouble: strength === 1,
            parts: null,
          })),
        );
        return cached;
      },
    });
  }
  return [...timeline.values()].sort((a, b) => a.day.localeCompare(b.day));
}
