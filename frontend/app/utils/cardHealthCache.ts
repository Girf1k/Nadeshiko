import type { Assessment, Example } from './cardHealth';

type Result = NonNullable<Assessment>;
type Entry = { hash: string; result: Result };
type Snapshot = { revision: number; expires: number; entries: Map<number, Entry> };
const STORE = 'assessments';
const MAX_AGE = 30 * 86400000;

function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('nadeshiko-card-health', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Cache blocked'));
    request.onsuccess = () => resolve(request.result);
  });
}

function isValidSnapshot(snapshot: Snapshot | undefined, revision: number): snapshot is Snapshot {
  return snapshot?.revision === revision && snapshot.expires > Date.now() && snapshot.entries instanceof Map;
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

// Fingerprint both inputs. Never persist complete sentences, notes or media.
async function fingerprints(examples: Example[], signal?: AbortSignal) {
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

export async function exampleCache(scope: string, revision: number, examples: Example[], signal: AbortSignal) {
  if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return;
  try {
    const snapshot = await withCacheStore<Snapshot | undefined>(
      'readonly',
      (store) =>
        new Promise((resolve, reject) => {
          const request = store.get(scope);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        }),
    );
    const valid = isValidSnapshot(snapshot, revision);
    const keys = await fingerprints(examples, signal);
    const entries = new Map<number, Entry>();
    for (const [id, hash] of keys) {
      const hit = valid ? snapshot.entries.get(id) : undefined;
      if (hit?.hash === hash && typeof hit.result?.present === 'boolean' && Array.isArray(hit.result.unknown))
        entries.set(id, hit);
    }
    return {
      get: (id: number) => entries.get(id)?.result,
      async save(results: Map<number, { result: Result }>) {
        if (signal.aborted || (valid && entries.size === results.size && entries.size === snapshot.entries.size))
          return;
        for (const [id, { result }] of results) {
          const hash = keys.get(id);
          if (hash) entries.set(id, { hash, result });
        }
        try {
          if (signal.aborted) return;
          await withCacheStore('readwrite', (store) => {
            const current = store.get(scope);
            current.onsuccess = () => {
              if (current.result?.revision > revision) return;
              store.put({ revision, expires: valid ? snapshot.expires : Date.now() + MAX_AGE, entries }, scope);
            };
          });
        } catch {
          /* Storage quota or private mode. The in-memory scan still works. */
        }
      },
    };
  } catch {
    signal.throwIfAborted();
    return;
  }
}

// Update one fingerprint without rereading Anki or hashing the rest of the deck.
export async function saveEditedExample(scope: string, revision: number, example: Example, result: Result) {
  if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return;
  try {
    const keys = await fingerprints([example]);
    const hash = keys.get(example.id);
    if (!hash) return;
    await withCacheStore('readwrite', (store) => {
      const request = store.get(scope);
      request.onsuccess = () => {
        const snapshot: Snapshot | undefined = request.result;
        if (!isValidSnapshot(snapshot, revision)) return;
        snapshot.entries.set(example.id, { hash, result });
        store.put(snapshot, scope);
      };
    });
  } catch {
    /* The next scan will validate the edited note. */
  }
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
