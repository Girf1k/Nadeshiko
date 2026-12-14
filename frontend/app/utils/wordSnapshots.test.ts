import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

// Drive the IndexedDB events explicitly to test quota and expiry boundaries without wall-clock delays.
function storage() {
  const request = <T>(result: T) => ({ result, onsuccess: () => {} });
  const cursor = request({ key: Date.now(), primaryKey: ['a', 'old'], continue: vi.fn() });
  const count = request(601);
  const answer = { candidates: [{ id: 'cat' }] };
  const fresh = request({ saved: Date.now(), answer });
  const expired = request({ saved: Date.now() - 86_400_000, answer });
  const store = {
    put: vi.fn(),
    get: vi.fn().mockReturnValueOnce(fresh).mockReturnValueOnce(expired),
    delete: vi.fn(),
    count: () => count,
    index: () => ({ openKeyCursor: () => cursor }),
    createIndex: vi.fn(),
  };
  const db = {
    createObjectStore: () => store,
    transaction: () => ({ objectStore: () => store }),
    close: vi.fn(),
    onversionchange: () => {},
  };
  const connection = { ...request(db), onupgradeneeded: () => {}, onerror: () => {}, error: new Error('denied') };
  const open = vi.fn(() => connection);
  vi.stubGlobal('indexedDB', { open });
  vi.stubGlobal('IDBKeyRange', { bound: (from: unknown, to: unknown) => ({ from, to }) });
  return { connection, store, db, count, cursor, fresh, expired, open };
}

it('saves scoped answers, evicts excess and expired records, and keeps a fresh record within quota', async () => {
  const { saveWordSnapshot } = await import('./wordSnapshots');
  const { connection, store, count, cursor, db } = storage();
  const save = saveWordSnapshot('a', 'cat', { candidates: [{ id: 'cat', headword: '猫', entries: [] }] });
  connection.onupgradeneeded();
  connection.onsuccess();
  await save;
  expect(store.createIndex).toHaveBeenCalledWith('saved', 'saved');
  expect(store.put).toHaveBeenCalledWith(expect.objectContaining({ saved: expect.any(Number) }), ['a', 'cat']);
  count.onsuccess();
  cursor.onsuccess();
  expect(store.delete).toHaveBeenCalledWith(['a', 'old']);
  cursor.result.key = 0;
  cursor.result.primaryKey = ['a', 'expired'];
  cursor.onsuccess();
  expect(store.delete).toHaveBeenCalledWith(['a', 'expired']);
  cursor.result.key = Date.now();
  cursor.onsuccess();
  expect(cursor.result.continue).toHaveBeenCalledTimes(2);
  db.onversionchange();
  expect(db.close).toHaveBeenCalledOnce();
});

it('restores fresh words only and deletes exactly the signed-out account range', async () => {
  const { restoreWordSnapshots, forgetWordSnapshots } = await import('./wordSnapshots');
  const { connection, store, fresh, expired, open } = storage();
  const accept = vi.fn();
  const read = restoreWordSnapshots('a', ['cat', 'dog'], accept);
  connection.onsuccess();
  await read;
  fresh.onsuccess();
  expired.onsuccess();
  expect(store.get.mock.calls).toEqual([[['a', 'cat']], [['a', 'dog']]]);
  expect(accept).toHaveBeenCalledOnce();
  expect(accept).toHaveBeenCalledWith('cat', fresh.result.answer);
  await forgetWordSnapshots('a');
  expect(open).toHaveBeenCalledOnce();
  expect(store.delete).toHaveBeenCalledWith({ from: ['a'], to: ['a', []] });
});

it('treats blocked storage as a miss', async () => {
  const { restoreWordSnapshots } = await import('./wordSnapshots');
  const { connection } = storage();
  const accept = vi.fn();
  const read = restoreWordSnapshots('a', ['cat'], accept);
  connection.onerror();
  await read;
  expect(accept).not.toHaveBeenCalled();
});
