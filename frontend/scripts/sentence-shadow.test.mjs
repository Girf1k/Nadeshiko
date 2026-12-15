import { test } from 'node:test';
import assert from 'node:assert/strict';
import cluster from 'node:cluster';
import { channel } from 'node:diagnostics_channel';
import { createWindow, observation, installShadow } from '../sentence-shadow.mjs';

const sample = { ip: '192.0.2.5', agent: 'example browser', clearance: 'opaque credential', path: '/en/sentence/test' };
const locales = ['en', 'ja', 'es'];
const kinds = ['sentence', 'search', 'kanji'];
const event = (i) => ({ ...sample, path: `/${locales[i % 3]}/${kinds[i % 3]}/test${i}` });

if (cluster.isWorker) {
  installShadow({ createCounter: () => ({ add() {} }) });
  const topic = channel('nadeshiko.sentence.shadow.v1');
  for (let i = Number(process.env.START); i < 20; i += 2)
    await new Promise((resolve) =>
      topic.publish({
        ...event(i),
        done: (retry) => {
          assert.ok(retry === 0 || retry === 60);
          if (retry) process.send({ throttled: true });
          resolve();
        },
      }),
    );
  process.disconnect();
} else {
  test('rolling thresholds, independent identities and expiry', () => {
    const w = createWindow();
    for (let i = 0; i < 60; i++) {
      assert.equal(w.record('a', i, locales[i % 3], 0).level, i < 19 ? 0 : i < 59 ? 20 : 60);
    }
    assert.equal(w.record('b', 1, 'ja', 0).level, 0);
    assert.equal(w.record('a', 61, 'ja', 3_600_000).level, 0);
  });
  test('requires three locales and 90 percent distinct paths, never throttling single-locale study', () => {
    const w = createWindow();
    for (let i = 0; i < 36; i++) assert.equal(w.record('a', i, i % 2, 0).level, 0);
    for (let i = 0; i < 4; i++) assert.equal(w.record('a', 0, 2, 0).level, 20);
    assert.equal(w.record('a', 0, 2, 0).level, 0);

    const mono = createWindow();
    for (let i = 0; i < 150; i++) {
      const { level, retry } = mono.record('m', i, 'en', 0);
      assert.equal(level, 0);
      assert.equal(retry, 0);
    }
  });
  test('eviction at capacity only removes the oldest event', () => {
    const w = createWindow(20);
    for (let i = 0; i < 20; i++) w.record('a', i, i % 3, 0);
    assert.deepEqual(w.record('a', 20, 0, 1), { level: 20, evicted: true, retry: 60 });
    w.expire(3_600_001);
    assert.equal(w.record('a', 21, 0, 3_600_001).evicted, false);
  });
  test('throttles at 20, escalates at 60 and 120, and recovers after expiry', () => {
    const w = createWindow();
    for (let i = 0; i < 120; i++) {
      const { retry } = w.record('a', i, locales[i % 3], 0);
      assert.equal(retry, i < 19 ? 0 : i < 59 ? 60 : i < 119 ? 180 : 300);
    }
    for (let i = 0; i < 25; i++) assert.equal(w.record('a', 0, 'en', 1000).retry, 299);
    assert.equal(w.record('a', 0, 'en', 301000).retry, 0);
    assert.equal(w.record('a', 0, 'en', 3_602_000).retry, 0);
  });
  test('guards sentence, search and kanji routes, excludes others, and sends no raw identity or path', () => {
    for (const path of ['/v1/sentence/a', '/api/sentence/a', '/en/sentence/a/b', '/en/search', '/ja/kanji']) {
      assert.equal(observation({ ...sample, path }, 'salt'), undefined);
    }
    for (const path of ['/en/sentence/a', '/zh/search/出し', '/ja/kanji/除']) {
      assert.ok(observation({ ...sample, path }, 'salt'));
    }
    const msg = observation(sample, 'salt');
    for (const raw of Object.values(sample)) assert.ok(!JSON.stringify(msg).includes(raw));
    assert.notEqual(msg.network, observation(sample, 'different').network);
    assert.equal(observation({ ...sample, session: true }, 'salt').cohort, 'session_cookie');
    assert.equal(observation({ ...sample, clearance: undefined }, 'salt').browser, null);
  });
  test('two real workers contribute to one primary counter and enforce clearance across rotating IPs', {
    timeout: 10000,
  }, async () => {
    const recorded = [];
    installShadow({ createCounter: (name) => ({ add: (_, tags) => recorded.push({ name, ...tags }) }) }, true);
    const children = [cluster.fork({ START: '0' }), cluster.fork({ START: '1' })];
    let refusals = 0;
    for (const child of children)
      child.on('message', (msg) => {
        if (msg.throttled) refusals++;
      });
    await Promise.all(
      children.map(
        (worker) =>
          new Promise((resolve, reject) => {
            worker.on('exit', (code) => (code === 0 ? resolve() : reject(Error(String(code)))));
          }),
      ),
    );
    assert.equal(refusals, 1);
    assert.equal(recorded.length, 20);
    assert.equal(recorded.at(-1).network, '20');
    assert.equal(recorded.at(-1).clearance, '20');

    // A new IP reusing the same cf_clearance cookie is still throttled immediately.
    const topic = channel('nadeshiko.sentence.shadow.v1');
    const rotatedRetry = await new Promise((resolve) =>
      topic.publish({ ...event(99), ip: '198.51.100.77', done: resolve }),
    );
    assert.ok(rotatedRetry > 0 && rotatedRetry <= 60);
  });
}
