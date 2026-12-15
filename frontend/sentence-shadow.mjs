import cluster from 'node:cluster';
import { createHmac, randomBytes } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { isIP } from 'node:net';

const WINDOW = 900_000;
const TOPIC = 'nadeshiko.sentence.shadow.v1';
const route = /^\/(en|es|ja|zh|zh-hant|pt-BR|id)\/(sentence|search|kanji)\/[^/]+\/?$/;

// One store per container. A global FIFO bounds both distinct keys and repeated paths.
// Count repeats so 30 distinct pages out of 100 requests cannot trigger a match.
export function createWindow(cap = 50000) {
  const groups = new Map();
  const fifo = new Array(cap);
  let head = 0;
  let size = 0;
  function pop() {
    const { key, path, locale } = fifo[head];
    fifo[head] = undefined;
    head = (head + 1) % cap;
    size--;
    const g = groups.get(key);
    for (const [counts, item] of [
      [g.paths, path],
      [g.locales, locale],
    ]) {
      const n = counts.get(item);
      if (n === 1) counts.delete(item);
      else counts.set(item, n - 1);
    }
    if (--g.count === 0) groups.delete(key);
  }
  function expire(now) {
    while (size && fifo[head].time <= now - WINDOW) pop();
  }
  function record(key, path, locale, now) {
    expire(now);
    const evicted = size === cap;
    if (evicted) pop();
    let g = groups.get(key);
    if (!g) {
      g = { count: 0, paths: new Map(), locales: new Map() };
      groups.set(key, g);
    }
    fifo[(head + size++) % cap] = { key, path, locale, time: now };
    g.count++;
    g.paths.set(path, (g.paths.get(path) ?? 0) + 1);
    g.locales.set(locale, (g.locales.get(locale) ?? 0) + 1);
    const distinct = g.paths.size;
    const uniqueEnough = distinct * 10 >= g.count * 9;
    const multiLocale = g.locales.size >= 3;
    const level = !uniqueEnough
      ? 0
      : multiLocale
        ? distinct < 30
          ? 0
          : distinct < 60
            ? 30
            : distinct < 120
              ? 60
              : 120
        : distinct < 120
          ? 0
          : 120;
    // A retry during a cooldown cannot shorten it by diluting the distinct ratio.
    if (level >= 30 && (!g.until || now >= g.until || level > g.penalty)) {
      g.penalty = level;
      g.until = now + (level === 120 ? 300_000 : level === 60 ? 180_000 : 60_000);
    }
    const retry = g.until > now ? Math.ceil((g.until - now) / 1000) : 0;
    return { level, evicted, retry };
  }
  return { record, expire };
}

// Input is already scoped by Nitro. Only keyed digests and small enums cross IPC.
// Clearance is a correlation hint. Its authenticity cannot be checked at origin.
export function observation(input, secret) {
  const { path, ip, agent, clearance, session } = input;
  const match = route.exec(path);
  if (!match || !isIP(ip) || !agent || agent.length > 1024 || path.length > 512) return;
  const digest = (...fields) => createHmac('sha256', secret).update(JSON.stringify(fields)).digest('hex').slice(0, 32);
  return {
    topic: TOPIC,
    network: digest('network', ip, agent),
    browser: clearance && clearance.length <= 4096 ? digest('browser', clearance) : null,
    path: digest('path', path),
    locale: match[1],
    cohort: session ? 'session_cookie' : 'anonymous',
  };
}

export function installShadow(meter, enforce = false) {
  const observed = meter.createCounter('sentence.shadow.requests', { unit: '{request}' });
  const dropped = meter.createCounter('sentence.shadow.dropped', { unit: '{event}' });
  if (cluster.isPrimary) process.env.ND_SHADOW_SALT = randomBytes(32).toString('hex');
  const salt = process.env.ND_SHADOW_SALT;
  if (!salt) return;
  const replies = new Map();
  let seq = 0;
  let receive;
  if (cluster.isPrimary) {
    const network = createWindow();
    const browser = createWindow();
    setInterval(() => {
      const now = performance.now();
      network.expire(now);
      browser.expire(now);
    }, 30000).unref();
    receive = (msg) => {
      const now = performance.now();
      const a = network.record(msg.cohort + msg.network, msg.path, msg.locale, now);
      const b = msg.browser ? browser.record(msg.cohort + msg.browser, msg.path, msg.locale, now) : null;
      if (a.evicted || b?.evicted) dropped.add(1, { reason: 'capacity' });
      observed.add(1, { cohort: msg.cohort, network: String(a.level), clearance: b ? String(b.level) : 'missing' });
      return enforce ? Math.max(a.retry, b?.retry ?? 0) : 0;
    };
    cluster.on('message', (worker, msg) => {
      if (msg?.topic !== TOPIC || !worker.isConnected()) return;
      try {
        const retry = receive(msg);
        worker.send({ topic: TOPIC, id: msg.id, retry }, (error) => {
          if (error) dropped.add(1, { reason: 'reply' });
        });
      } catch {
        dropped.add(1, { reason: 'primary' });
      }
    });
  } else {
    process.on('message', (msg) => {
      if (msg?.topic === TOPIC) {
        const done = replies.get(msg.id);
        replies.delete(msg.id);
        done?.(msg.retry);
      }
    });
  }
  channel(TOPIC).subscribe((input) => {
    const done = input.done ?? (() => {});
    try {
      const msg = observation(input, salt);
      if (!msg) return done(0);
      if (receive) return done(receive(msg));
      if (!process.connected || replies.size >= 128) {
        dropped.add(1, { reason: 'pressure' });
        return done(0);
      }
      const id = ++seq;
      replies.set(id, done);
      input.cancel = () => {
        if (replies.delete(id)) dropped.add(1, { reason: 'timeout' });
      };
      try {
        process.send({ ...msg, id }, (error) => {
          if (error && replies.delete(id)) {
            dropped.add(1, { reason: 'ipc' });
            done(0);
          }
        });
      } catch (error) {
        replies.delete(id);
        throw error;
      }
    } catch {
      dropped.add(1, { reason: 'observer' });
      done(0);
    }
  });
}
