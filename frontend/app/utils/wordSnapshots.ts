import type { WordLookup } from './wordLookup';

// Only used for speculative reads. Opening a card never waits for storage.
const STORE = 'words';
const DAY = 86_400_000;
const LIMIT = 600;
let database: Promise<IDBDatabase> | undefined;

function openWordDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('nadeshiko-word-cards', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE).createIndex('saved', 'saved');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
  });
  return database;
}

export async function saveWordSnapshot(scope: string, key: string, answer: WordLookup): Promise<void> {
  try {
    const db = await openWordDatabase();
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const saved = Date.now();
    store.put({ saved, answer }, [scope, key]);
    const index = store.index('saved');
    const count = store.count();
    count.onsuccess = () => {
      let excess = count.result - LIMIT;
      const oldest = index.openKeyCursor();
      oldest.onsuccess = () => {
        const cursor = oldest.result;
        if (!cursor || (excess <= 0 && Number(cursor.key) > saved - DAY)) return;
        store.delete(cursor.primaryKey);
        excess--;
        cursor.continue();
      };
    };
  } catch {
    // Private browsing or a storage limit must not affect normal lookups.
  }
}

export async function restoreWordSnapshots(
  scope: string,
  keys: string[],
  accept: (key: string, answer: WordLookup) => void,
): Promise<void> {
  try {
    const db = await openWordDatabase();
    const store = db.transaction(STORE).objectStore(STORE);
    for (const key of keys) {
      const request = store.get([scope, key]);
      request.onsuccess = () => {
        const row = request.result;
        if (row?.saved > Date.now() - DAY && row.answer?.candidates?.length) accept(key, row.answer);
      };
    }
  } catch {
    // A cache miss is always safe.
  }
}

export async function forgetWordSnapshots(scope: string): Promise<void> {
  try {
    const db = await openWordDatabase();
    db.transaction(STORE, 'readwrite')
      .objectStore(STORE)
      .delete(IDBKeyRange.bound([scope], [scope, []]));
  } catch {
    // Even if deletion fails, another account cannot restore this scope.
  }
}
