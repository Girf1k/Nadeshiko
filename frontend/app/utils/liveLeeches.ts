import type { HealthNote, HealthRow, createHealthCache } from './cardHealth';
import type { AnkiNoteSnapshot } from '~/stores/anki';
import { readLeechMetadata, type LeechMetadata, type Invoke } from './leechMetadata';

export interface LiveLeech {
  noteId: number;
  headword: string;
  reading: string | null;
  lapses: number;
  cardCount: number;
  suspendedCount: number;
  isLeech: boolean;
  details: LeechMetadata;
}

export interface LeechIndex {
  rows: LiveLeech[];
  updatedAt: number;
}

// Scoped to the mounted settings layout. Never serialize note fields or media.
export interface HealthSession {
  key: string;
  started: number;
  updatedAt?: number;
  rows: Map<number, LiveLeech>;
  snapshots: Record<number, AnkiNoteSnapshot>;
  otherNotes: Map<number, HealthNote>;
  table?: { checks: string; rows: HealthRow[]; cache: ReturnType<typeof createHealthCache> };
  dates?: Map<number, number | null>;
}

export interface QueueScan {
  shared?: number;
  direct: number;
  completed: number;
  session?: HealthSession;
  ids: Set<number>;
  ready: Promise<Record<number, AnkiNoteSnapshot> | null>;
}

export interface LeechScope {
  decks: string;
  word: string;
  reading: string;
  threshold: number;
  deferReviews?: boolean;
  visibleNotes?: () => number[];
}

function plainField(fields: Record<string, string>, names: string[]) {
  for (const name of names) {
    const text = fields[name]?.replace(/<rt\b[^>]*>[\s\S]*?<\/rt>|<[^>]*>|\[sound:[^\]]*\]|&nbsp;/gi, '').trim();
    if (text) return text;
  }
  return '';
}

// Anki fields can contain 鼓動[こどう] or 食[た]べ 物[もの].
function normalizeReading(value: string | null) {
  if (!value?.includes('[')) return value || null;
  return value.replace(/ ?([^\s<>[\]]+)\[([^\]]+)\]/g, '$2').trim() || null;
}

/** Notes in scope that are leeches or have frequent lapses. */
export function leechQuery(scope: Pick<LeechScope, 'decks' | 'threshold'>) {
  const prefix = scope.decks.trim() ? `(${scope.decks.trim()}) ` : '';
  return `${prefix}(tag:leech OR prop:lapses>=${scope.threshold})`;
}

/**
 * Lower is more urgent: cards due within a week that were also failed in the last
 * 30 days, then due cards, then recently failed ones. Suspended notes come last.
 */
export async function readUrgency(scope: Pick<LeechScope, 'decks' | 'threshold'>, invoke: Invoke) {
  const query = leechQuery(scope);
  const notes = async (filter: string) => {
    const response = await invoke('findNotes', { query: `${query} ${filter}` }, { silent: true });
    const ids = response?.result;
    return new Set(Array.isArray(ids) ? (ids as number[]) : []);
  };
  const [due, failed] = await Promise.all([notes('-is:suspended (prop:due<=7 OR is:learn)'), notes('rated:30:1')]);
  return { due, failed };
}

export function urgencyTier(id: number, urgency: { due: Set<number>; failed: Set<number> } | null, suspended: boolean) {
  if (!urgency) return undefined;
  const due = urgency.due.has(id);
  const failed = urgency.failed.has(id);
  if (due && failed) return 0;
  if (due) return 1;
  if (failed) return 2;
  return suspended ? 4 : 3;
}

// The note, not its spelling, is the unit of editing and undo.
export async function scanLeeches(
  scope: LeechScope,
  invoke: Invoke,
  cancelled: () => boolean,
  onProgress?: (
    rows: LiveLeech[],
    snapshots: Record<number, AnkiNoteSnapshot>,
    completed: number,
    total: number,
  ) => void,
  onIds?: (ids: number[]) => void,
  session?: HealthSession,
) {
  const prefix = scope.decks.trim() ? `(${scope.decks.trim()}) ` : '';
  const query = leechQuery(scope);
  const response = await invoke('findNotes', { query }, { silent: true });
  if (!response || response.result === null) throw new Error('Anki search unavailable');
  const ids = response.result;
  if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) return null;
  if (cancelled()) return null;
  const rows: LiveLeech[] = [];
  const snapshots: Record<number, AnkiNoteSnapshot> = {};
  let pending = ids;
  if (session?.started) {
    // Revalidate membership on every visit. Anki's day boundaries are not midnight,
    // so use the same two-day overlap as the vocabulary importer.
    const query = prefix + '(rated:2 OR edited:2 OR added:2 OR is:suspended)';
    const result = await invoke('findNotes', { query }, { silent: true }).catch(() => null);
    if (cancelled()) return null;
    if (Array.isArray(result?.result) && result.result.every(Number.isSafeInteger)) {
      const changed = new Set<number>(result.result);
      for (const id of changed) {
        session.otherNotes.delete(id);
        session.table?.cache.history.delete(id);
      }
      pending = [];
      for (const id of ids) {
        const row = session.rows.get(id);
        const snap = session.snapshots[id];
        session.otherNotes.delete(id);
        if (!row || !snap || changed.has(id) || row.suspendedCount) pending.push(id);
        else {
          rows.push(row);
          snapshots[id] = snap;
        }
      }
    } else {
      session.otherNotes.clear();
      session.table = undefined;
    }
  }
  onIds?.(ids);
  // Publish the first page quickly, then amortize the AnkiConnect
  // round trips per batch. Keep requests serial to avoid flooding Anki.
  // Anki's ID order rarely matches the table (most lapses first). Recheck
  // priority between batches because paging or filtering can change it.
  const unread = new Set(pending);
  while (unread.size) {
    if (cancelled()) return null;
    const priority = scope.visibleNotes?.() ?? [];
    const batch: number[] = [];
    for (const id of priority) {
      if (unread.delete(id)) batch.push(id);
    }
    if (!batch.length) {
      const limit = rows.length ? 240 : 20;
      for (const id of unread) {
        unread.delete(id);
        batch.push(id);
        if (batch.length === limit) break;
      }
    }
    await readLeechMetadata(
      batch,
      invoke,
      (snapshot, lapses, details) => {
        const { noteId, fields, tags, cards, suspendedCardIds } = snapshot;
        const headword = plainField(fields, [scope.word, 'Expression', 'Word', 'Vocabulary', 'Vocab', 'Front', '単語'])
          .replace(/\[[^\]]*\]/g, '')
          .trim();
        snapshots[noteId] = snapshot;
        if (!headword || headword.length > 64) return;
        rows.push({
          noteId,
          headword,
          reading: normalizeReading(plainField(fields, [scope.reading, 'Reading', 'WordReading', 'Kana', '読み方'])),
          lapses,
          cardCount: cards.length,
          suspendedCount: suspendedCardIds.length,
          isLeech: tags.some((tag) => tag.toLowerCase() === 'leech'),
          details,
        });
      },
      { deferReviews: scope.deferReviews },
    );
    if (unread.size && !cancelled()) onProgress?.(rows, snapshots, ids.length - unread.size, ids.length);
  }
  if (cancelled()) return null;
  if (session && ids.length <= 10000) {
    session.started ||= Date.now();
    session.rows = new Map(rows.map((row) => [row.noteId, row]));
    session.snapshots = snapshots;
  }
  return { rows, snapshots };
}

// Store summaries only. Card fields, media and review logs stay in memory.
export function readLeechIndex(key: string): LeechIndex | null {
  try {
    const index = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (!Array.isArray(index?.rows) || !Number.isFinite(index.updatedAt)) return null;
    for (const row of index.rows) row.reading = normalizeReading(row.reading);
    return index;
  } catch {
    return null;
  }
}

export function saveLeechIndex(key: string, index: LeechIndex) {
  try {
    sessionStorage.setItem(key, JSON.stringify(index));
  } catch {
    // Storage can be disabled or full.
  }
}
