import type { Example } from './cardHealth';

/**
 * Card Health's sentence analyses, kept in the browser between visits.
 *
 * An analysis says whether the target word is in the sentence and which other dictionary words the sentence uses
 * (`tokens`). It depends only on the server's parser and dictionary, named by `version`, never on the reader's
 * vocabulary: marking a word known changes no analysis, it only changes which tokens count as unknown
 * (`unknownWords`). So a vocabulary change costs no request here, and the server only ever analyzes a sentence that is
 * new or was edited.
 *
 * Entries are keyed by a fingerprint of the word and sentence, never by the text: no sentence, note or media is
 * stored. An entry unused for `MAX_IDLE_MS` is dropped on the next save.
 */

/** `[wordId, form]` for each word of the sentence besides the target. Absent for presence-only (free) analyses. */
export type AnalysisToken = [wordId: number, form: string];
export interface ExampleAnalysis {
  present: boolean;
  tokens?: AnalysisToken[];
}

type Entry = { analysis: ExampleAnalysis; seen: number };
export interface AnalysisSnapshot {
  version: string;
  entries: Map<string, Entry>;
}

/** Where snapshots live. IndexedDB in the browser; tests pass a map. */
export interface AnalysisStorage {
  read(scope: string): Promise<AnalysisSnapshot | undefined>;
  write(scope: string, snapshot: AnalysisSnapshot): Promise<void>;
}

export interface AnalysisCache {
  /** The cached analysis of an example, if it was made under the current version. */
  get(id: number): ExampleAnalysis | undefined;
  /** Record a fresh analysis. Kept in memory until `flush`. */
  put(id: number, analysis: ExampleAnalysis): void;
  /** A response named another version: the server changed under us. Drop what was cached under the old one. */
  adopt(version: string): void;
  /** Persist what changed. Safe to call after every batch: it writes at most once per `FLUSH_INTERVAL_MS`. */
  flush(options?: { force?: boolean }): Promise<void>;
}

const DB = 'nadeshiko-card-health';
const DB_VERSION = 2;
const STORE = 'analyses';
/** Version 1 cached per-revision results; it is deleted on upgrade. */
const LEGACY_STORE = 'assessments';
const MAX_IDLE_MS = 30 * 86_400_000;
const FLUSH_INTERVAL_MS = 2_000;
/** `seen` is rewritten at most once a day per entry, so a visit with nothing new writes nothing. */
const SEEN_RESOLUTION_MS = 86_400_000;

function isAnalysis(value: unknown): value is ExampleAnalysis {
  if (!value || typeof value !== 'object') return false;
  const { present, tokens } = value as ExampleAnalysis;
  return (
    typeof present === 'boolean' &&
    (tokens === undefined ||
      (Array.isArray(tokens) &&
        tokens.every((t) => Array.isArray(t) && Number.isSafeInteger(t[0]) && typeof t[1] === 'string')))
  );
}

function isSnapshot(value: unknown): value is AnalysisSnapshot {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as AnalysisSnapshot).version === 'string' &&
    (value as AnalysisSnapshot).entries instanceof Map
  );
}

// Fingerprint both inputs. Never persist complete sentences, notes or media.
export async function fingerprints(examples: readonly Example[], signal?: AbortSignal): Promise<Map<number, string>> {
  const encoder = new TextEncoder();
  const keys = new Map<number, string>();
  for (let i = 0; i < examples.length; i += 256) {
    signal?.throwIfAborted();
    await Promise.all(
      examples.slice(i, i + 256).map(async ({ id, word, sentence }) => {
        const data = encoder.encode(JSON.stringify([word, sentence]));
        const hash = await crypto.subtle.digest('SHA-256', data);
        keys.set(id, btoa(String.fromCharCode(...new Uint8Array(hash))));
      }),
    );
  }
  return keys;
}

/**
 * The cache for one scan. `version` is the analysis version the server last reported; entries made under another one
 * are ignored and overwritten. Resolves to undefined where storage is unavailable (private mode, no IndexedDB): the
 * scan then simply asks the server, as before.
 */
export async function openAnalysisCache(
  scope: string,
  version: string,
  examples: readonly Example[],
  signal: AbortSignal,
  storage: AnalysisStorage | null = indexedDbStorage(),
): Promise<AnalysisCache | undefined> {
  if (!storage || !globalThis.crypto?.subtle) return;
  let stored: AnalysisSnapshot | undefined;
  try {
    stored = await storage.read(scope);
  } catch {
    stored = undefined;
  }
  signal.throwIfAborted();
  const keys = await fingerprints(examples, signal);
  let current: AnalysisSnapshot =
    isSnapshot(stored) && stored.version === version ? stored : { version, entries: new Map() };
  const now = Date.now();
  let dirty = current !== stored;
  let lastFlush = Number.NEGATIVE_INFINITY;

  return {
    get(id) {
      const hash = keys.get(id);
      const entry = hash ? current.entries.get(hash) : undefined;
      if (!entry || !isAnalysis(entry.analysis)) return undefined;
      if (now - entry.seen > SEEN_RESOLUTION_MS) {
        entry.seen = now;
        dirty = true;
      }
      return entry.analysis;
    },
    put(id, analysis) {
      const hash = keys.get(id);
      if (!hash) return;
      current.entries.set(hash, { analysis, seen: Date.now() });
      dirty = true;
    },
    adopt(next) {
      if (next === current.version) return;
      current = { version: next, entries: new Map() };
      dirty = true;
    },
    async flush({ force = false } = {}) {
      if (!dirty || (!force && Date.now() - lastFlush < FLUSH_INTERVAL_MS)) return;
      lastFlush = Date.now();
      dirty = false;
      pruneIdle(current, lastFlush);
      try {
        await storage.write(scope, current);
      } catch {
        /* Storage quota or private mode. The in-memory scan still works. */
      }
    },
  };
}

export function pruneIdle(snapshot: AnalysisSnapshot, now: number): void {
  for (const [hash, entry] of snapshot.entries) {
    if (!(now - entry.seen <= MAX_IDLE_MS)) snapshot.entries.delete(hash);
  }
}

// Update one fingerprint without rereading Anki or hashing the rest of the deck.
export async function saveEditedAnalysis(
  scope: string,
  version: string,
  example: Example,
  analysis: ExampleAnalysis,
  storage: AnalysisStorage | null = indexedDbStorage(),
): Promise<void> {
  if (!storage || !globalThis.crypto?.subtle) return;
  try {
    const hash = (await fingerprints([example])).get(example.id);
    if (!hash) return;
    const stored = await storage.read(scope);
    if (!isSnapshot(stored) || stored.version !== version) return;
    stored.entries.set(hash, { analysis, seen: Date.now() });
    await storage.write(scope, stored);
  } catch {
    /* The next scan will analyze the edited note. */
  }
}

function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (db.objectStoreNames.contains(LEGACY_STORE)) db.deleteObjectStore(LEGACY_STORE);
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Cache blocked'));
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrading the schema must not wait on this one.
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

async function withCacheStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T> | void,
): Promise<T> {
  const db = await openCache();
  try {
    const tx = db.transaction(STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const result = await run(tx.objectStore(STORE));
    await done;
    return result as T;
  } finally {
    db.close();
  }
}

function indexedDbStorage(): AnalysisStorage | null {
  if (typeof indexedDB === 'undefined') return null;
  return {
    read: (scope) =>
      withCacheStore<AnalysisSnapshot | undefined>(
        'readonly',
        (store) =>
          new Promise((resolve, reject) => {
            const request = store.get(scope);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          }),
      ),
    write: (scope, snapshot) =>
      withCacheStore<void>('readwrite', (store) => {
        store.put(snapshot, scope);
      }),
  };
}

export async function clearHealthCache(account: string) {
  if (typeof indexedDB === 'undefined') return;
  await withCacheStore('readwrite', (store) => {
    const req = store.openKeyCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      try {
        const scope = JSON.parse(String(cursor.key))?.[0];
        if (typeof scope === 'string' && scope.startsWith('nd:health:1:[' + JSON.stringify(account) + ','))
          store.delete(cursor.key);
      } catch {
        /* Ignore unrelated keys. */
      }
      cursor.continue();
    };
  });
}
