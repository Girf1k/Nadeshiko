import type { Invoke } from './leechMetadata';

/** Used when Anki's deck options cannot be read. */
export const FALLBACK_LEECH_THRESHOLD = 12;

/**
 * Anki tags a card as a leech at the leech threshold and warns again every half
 * threshold after that. Cards past the first half are close to becoming leeches.
 */
export function frequentLapses(leechThreshold: number) {
  return Math.max(1, Math.ceil(leechThreshold / 2));
}

function validThreshold(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 99;
}

/** The lowest leech threshold among the user's decks, or null when Anki does not say. */
export async function readLeechThreshold(invoke: Invoke): Promise<number | null> {
  const names = (await invoke('deckNames', {}, { silent: true }))?.result;
  if (!Array.isArray(names) || !names.length) return null;
  const actions = names.map((deck) => ({ action: 'getDeckConfig', params: { deck } }));
  const results = (await invoke('multi', { actions }, { silent: true }))?.result;
  if (!Array.isArray(results)) return null;
  let lowest: number | null = null;
  for (const entry of results) {
    // AnkiConnect wraps each result in { result, error } from version 6.
    const config = entry && typeof entry === 'object' && 'result' in entry ? entry.result : entry;
    const value = config?.lapse?.leechFails;
    if (validThreshold(value) && (lowest === null || value < lowest)) lowest = value;
  }
  return lowest;
}
