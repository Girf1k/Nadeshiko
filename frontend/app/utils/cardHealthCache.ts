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
const DB_VERSION = 3;
const STORE = 'analyses';
/** Which headwords have Nadeshiko scenes, one record per account. Added in version 3. */
const EXAMPLES_STORE = 'examples';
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
      if (!db.objectStoreNames.contains(EXAMPLES_STORE)) db.createObjectStore(EXAMPLES_STORE);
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
  name = STORE,
): Promise<T> {
  const db = await openCache();
  try {
    const tx = db.transaction(name, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const result = await run(tx.objectStore(name));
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
  await withCacheStore(
    'readwrite',
    (store) => {
      store.delete(examplesScope(account));
    },
    EXAMPLES_STORE,
  ).catch(() => {});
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

/**
 * Nadeshiko's example sentences for a headword, kept between visits so a rescue list shows which cards have scenes
 * without asking the server again. Keyed by a fingerprint of the headword, never the word itself. The sentences are
 * Nadeshiko's own public segments, not the reader's notes.
 *
 * A word with scenes keeps them for `READY_TTL_MS`. A word without any is asked again after `EMPTY_TTL_MS`, so new
 * episodes reach it the same day. A failed search is never stored.
 */
export interface ExampleSample {
  publicId: string;
  textJa: string;
}
type ExampleEntry = { samples: ExampleSample[]; at: number };
export interface ExampleStorage {
  read(scope: string): Promise<Map<string, ExampleEntry> | undefined>;
  write(scope: string, entries: Map<string, ExampleEntry>): Promise<void>;
}
export interface ExampleCache {
  get(word: string): ExampleSample[] | undefined;
  put(word: string, samples: ExampleSample[]): void;
  flush(options?: { force?: boolean }): Promise<void>;
}

const READY_TTL_MS = 3 * 86_400_000;
const EMPTY_TTL_MS = 6 * 3_600_000;

function examplesScope(account: string) {
  return 'nd:health:examples:' + JSON.stringify([account]);
}

function isSamples(value: unknown): value is ExampleSample[] {
  return (
    Array.isArray(value) &&
    value.every(
      (sample) =>
        !!sample && typeof sample.publicId === 'string' && typeof sample.textJa === 'string' && sample.publicId,
    )
  );
}

function fresh(entry: ExampleEntry | undefined, now: number): entry is ExampleEntry {
  if (!entry || !isSamples(entry.samples) || typeof entry.at !== 'number') return false;
  const age = now - entry.at;
  return age >= 0 && age < (entry.samples.length ? READY_TTL_MS : EMPTY_TTL_MS);
}

/** A 53-bit fingerprint, synchronous so a lookup never delays the first request. */
export function wordKey(word: string) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < word.length; i++) {
    const ch = word.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Resolves to undefined where storage is unavailable: the list then asks the server, as before. */
export async function openExampleCache(
  account: string,
  storage: ExampleStorage | null = indexedDbExampleStorage(),
): Promise<ExampleCache | undefined> {
  if (!storage) return;
  const scope = examplesScope(account);
  let entries: Map<string, ExampleEntry>;
  try {
    const stored = await storage.read(scope);
    entries = stored instanceof Map ? stored : new Map();
  } catch {
    entries = new Map();
  }
  let dirty = false;
  let lastFlush = Number.NEGATIVE_INFINITY;
  return {
    get(word) {
      const entry = entries.get(wordKey(word));
      return fresh(entry, Date.now()) ? entry.samples : undefined;
    },
    put(word, samples) {
      entries.set(wordKey(word), { samples, at: Date.now() });
      dirty = true;
    },
    async flush({ force = false } = {}) {
      if (!dirty || (!force && Date.now() - lastFlush < FLUSH_INTERVAL_MS)) return;
      lastFlush = Date.now();
      dirty = false;
      for (const [hash, entry] of entries) if (!fresh(entry, lastFlush)) entries.delete(hash);
      try {
        await storage.write(scope, entries);
      } catch {
        /* Storage quota or private mode. This visit still works. */
      }
    },
  };
}

function indexedDbExampleStorage(): ExampleStorage | null {
  if (typeof indexedDB === 'undefined') return null;
  return {
    read: (scope) =>
      withCacheStore<Map<string, ExampleEntry> | undefined>(
        'readonly',
        (store) =>
          new Promise((resolve, reject) => {
            const request = store.get(scope);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          }),
        EXAMPLES_STORE,
      ),
    write: (scope, entries) =>
      withCacheStore<void>(
        'readwrite',
        (store) => {
          store.put(entries, scope);
        },
        EXAMPLES_STORE,
      ),
  };
}
