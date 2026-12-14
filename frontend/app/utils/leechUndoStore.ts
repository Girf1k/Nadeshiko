// Local fallback and migration source for the account's seven-day undo history.
export async function fieldDigest(fields: Record<string, string>, keys = Object.keys(fields)) {
  const input = JSON.stringify([...keys].sort().map((key) => [key, fields[key]]));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

export interface LeechUndoRecord {
  scope?: string;
  expectedDigest?: string;
  previousRescueAt?: number;
  previousUndo?: LeechUndoRecord;
  noteId: number;
  wordId: number;
  headword: string;
  previousFields: Record<string, string>;
  removedLeechTag: boolean;
  unsuspendedCardIds: number[];
  segmentPublicId: string;
  updatedAt: number;
}

const DB_NAME = 'nadeshiko-mining-undo';
const STORE_NAME = 'leech_updates';
const DB_VERSION = 1;
export const LEECH_UNDO_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const memoryFallback = new Map<string, LeechUndoRecord>();

// The original store uses noteId as its inline key. Compound keys keep notes
// from different accounts / Anki profiles independent without a database upgrade.
function keyFor(noteId: number, scope?: string): number | [string, number] {
  return scope ? [scope, noteId] : noteId;
}
type StoredUndo = Omit<LeechUndoRecord, 'noteId'> & { noteId: ReturnType<typeof keyFor> };
function restore(record: StoredUndo): LeechUndoRecord {
  return { ...record, noteId: Array.isArray(record.noteId) ? record.noteId[1] : record.noteId };
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'noteId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function isExpired(record: LeechUndoRecord, now: number): boolean {
  return now - record.updatedAt > LEECH_UNDO_TTL_MS;
}

function listMemory(now: number): LeechUndoRecord[] {
  const valid: LeechUndoRecord[] = [];
  for (const [id, rec] of memoryFallback.entries()) {
    if (isExpired(rec, now)) memoryFallback.delete(id);
    else valid.push(rec);
  }
  return valid.sort((a, b) => b.updatedAt - a.updatedAt);
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T> | void): Promise<T> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    const result = await run(tx.objectStore(STORE_NAME));
    await done;
    return result as T;
  } finally {
    db.close();
  }
}

export async function saveLeechUndo(record: LeechUndoRecord): Promise<void> {
  const key = keyFor(record.noteId, record.scope);
  memoryFallback.set(JSON.stringify(key), record);
  if (!hasIndexedDb()) return;
  try {
    await withStore('readwrite', (store) => {
      store.put({ ...record, noteId: key });
    });
  } catch {
    // Keep the in-memory copy when IndexedDB is restricted (e.g. private browsing).
  }
}

export async function listLeechUndos(now = Date.now()): Promise<LeechUndoRecord[]> {
  if (!hasIndexedDb()) return listMemory(now);

  try {
    const all = await withStore<LeechUndoRecord[]>(
      'readonly',
      (store) =>
        new Promise((resolve, reject) => {
          const req = store.getAll();
          req.onsuccess = () => resolve((req.result as StoredUndo[]).map(restore));
          req.onerror = () => reject(req.error ?? new Error('Failed to list undo snapshots'));
        }),
    );

    const valid: LeechUndoRecord[] = [];
    const expiredIds: IDBValidKey[] = [];
    for (const rec of all) {
      if (isExpired(rec, now)) expiredIds.push(keyFor(rec.noteId, rec.scope));
      else valid.push(rec);
    }

    if (expiredIds.length > 0) {
      await withStore('readwrite', (store) => {
        for (const id of expiredIds) store.delete(id);
      });
    }

    return valid.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return listMemory(now);
  }
}

export async function deleteLeechUndo(noteId: number, scope?: string): Promise<void> {
  const key = keyFor(noteId, scope);
  memoryFallback.delete(JSON.stringify(key));
  if (!hasIndexedDb()) return;
  try {
    await withStore('readwrite', (store) => {
      store.delete(key);
    });
  } catch {
    // Non-fatal.
  }
}

export function clearMemoryLeechUndos(): void {
  memoryFallback.clear();
}

// Keep only note IDs and timestamps beyond the seven-day undo window.
export function rescueDates(key: string, change?: { noteId: number; updatedAt: number | null }, now = Date.now()) {
  const result: Record<number, number> = {};
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
    for (const [id, date] of Object.entries(stored)) {
      if (Number.isSafeInteger(+id) && +id > 0 && typeof date === 'number' && date <= now && now - date < 30 * 86400000)
        result[+id] = date;
    }
  } catch {
    /* Corrupt or unavailable storage. */
  }
  if (change) {
    if (change.updatedAt === null) delete result[change.noteId];
    else result[change.noteId] = change.updatedAt;
  }
  try {
    if (Object.keys(result).length) localStorage.setItem(key, JSON.stringify(result));
    else localStorage.removeItem(key);
  } catch {
    /* Undo is still available independently. */
  }
  return result;
}

export async function clearAccountUndos(account: string, legacy: Map<number, Set<number>>) {
  const prefix = 'nd:health:rescues:[' + JSON.stringify(account) + ',';
  const owns = (r: LeechUndoRecord) => (r.scope ? r.scope.startsWith(prefix) : legacy.get(r.noteId)?.has(r.updatedAt));
  for (const [key, value] of memoryFallback) if (owns(value)) memoryFallback.delete(key);
  if (!hasIndexedDb()) return;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (owns(restore(cursor.value))) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
