// From frontend/ with dependencies installed and Nuxt prepared:
//   node scripts/benchmarkWordCard.mjs f0e4ebca
//   node scripts/benchmarkWordCard.mjs
// Mount the real Vue card with the same Nuxt substitutes as its unit tests. Use
// a fresh Chrome profile per run. The simulated 120ms response bypasses HTTP
// caching, so reload measures IndexedDB in isolation, not production latency.
import { createServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import { chromium } from '@playwright/test';
import { readFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
// Pass --sentence [revision] for a five-word sentence, ten dictionaries and 311 ms per request.
const sentenceMode = process.argv[2] === '--sentence';
const base = process.argv[sentenceMode ? 3 : 2];
const sources = [
  'components/search/segment/SegmentTokenText.vue',
  'composables/useWordCardContent.ts',
  'composables/useWordLookup.ts',
  'utils/wordLookup.ts',
  'utils/wordCard.ts',
];
const original = new Map(
  base
    ? sources.map((path) => [
        process.cwd().replaceAll('\\', '/') + '/app/' + path,
        execFileSync('git', ['show', base + ':frontend/app/' + path], { encoding: 'utf8' }),
      ])
    : [],
);
const test = readFileSync('app/components/search/segment/SegmentTokenText.test.ts', 'utf8').replaceAll('\r', '');
if (!test.includes("vi.stubGlobal('useI18n'") || !test.includes('/**\n * A token'))
  throw Error('Update the card test fixture boundaries');
const entry =
  `
import * as Vue from 'vue'
import * as lookup from '~/utils/wordLookup'
const {ref,computed}=Vue
Object.assign(window,Vue,{useState:(key,init)=>ref(init())})
const vi={stubGlobal:(k,v)=>window[k]=v,fn:()=>()=>{}}
` +
  test
    .slice(test.indexOf("vi.stubGlobal('useI18n'"), test.indexOf('/**\n * A token'))
    .replace("from './SegmentTokenText.vue'", "from '~/components/search/segment/SegmentTokenText.vue'") +
  `
window.lookup=lookup
lookup['setDictionaryAccount']?.('demo-user')
lookup.setReaderStack('demo')
window.calls=0
window.bytes=0
window.lookups=0
const sentenceMode=${sentenceMode}
function answer(surface) {
  return {stackFingerprint:'demo', candidates:[{id:surface,headword:surface,reading:surface,entries:Array.from({length:10},(_,i)=>({dictionary:'dict'+i,dictionaryName:'Dict '+i,senses:[{definitions:[{lang:'en',text:'meaning '+i}]}]}))}]}
}
window.$fetch=async (url,{query,body})=>{
  window.calls++
  window.lookups+=body?.words.length??1
  await new Promise(r=>setTimeout(r,sentenceMode?311:120))
  const response=body?{answers:body.words.map(w=>answer(w.surface))}:answer(query.surface)
  window.bytes+=new TextEncoder().encode(JSON.stringify(response)).length
  return response
}
const text=sentenceMode?'猫犬花海山':'猫犬花海山川雨空雪月星風森木本魚鳥水石土金火'
const playing=ref(false)
const app=Vue.createApp({render:()=>Vue.h(SegmentTokenText,{
  playing:playing.value,
  tokens:Array.from(text, (s,b)=>({s,d:s,r:s,b,e:b+1,p:'名詞'})),
  ...(sentenceMode?{result:{segment:{textJa:{content:text},urls:{}},media:{}}}:{})
})})
app.config.globalProperties.$t=k=>k
app.config.warnHandler=()=>{}
import {createPinia} from 'pinia'; app.use(createPinia()); app.mount('#app')
window.startPlayback=()=>{playing.value=true}
`;
async function measureSentence(browser, url) {
  for (const scenario of ['abandon', 'hover', 'token', 'click', 'play']) {
    const runs = [];
    for (let i = 0; i < (scenario === 'abandon' ? 1 : 5); i++) {
      const page = await browser.newPage();
      try {
        await page.goto(url);
        await page.waitForSelector('.token');
        runs.push(
          await page.evaluate(async (mode) => {
            const wait = (ms) => new Promise((r) => setTimeout(r, ms));
            const root = document.querySelector('.token-text');
            const tokens = [...root.querySelectorAll('.token[role=button]')];
            if (mode === 'hover' || mode === 'abandon' || mode === 'token') {
              root.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
              if (mode === 'token') tokens[0].dispatchEvent(new MouseEvent('mouseenter'));
              await wait(600);
            }
            if (mode === 'play') {
              window.startPlayback();
              await wait(600);
            }
            const times = [];
            if (mode !== 'abandon') {
              for (const token of tokens.slice(0, 2)) {
                const start = performance.now();
                token.click();
                while (true) {
                  await new Promise(requestAnimationFrame);
                  const card = document.querySelector('.token-tooltip');
                  if (card?.textContent.includes('meaning 9') && Number(getComputedStyle(card).opacity) >= 0.99) break;
                  if (performance.now() - start > 1500) throw Error('Card did not resolve');
                }
                times.push(Math.round(performance.now() - start));
                token.click();
                await wait(220);
              }
            }
            await wait(350);
            return { times, requests: window.calls, words: window.lookups, bytes: window.bytes };
          }, scenario),
        );
      } finally {
        await page.close();
      }
    }
    const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    console.log(
      scenario,
      JSON.stringify({ ...runs[0], times: runs[0].times.map((_, j) => median(runs.map((r) => r.times[j]))) }),
    );
  }
}

const server = await createServer({
  configFile: false,
  server: {
    host: '127.0.0.1',
    hmr: false,
    port: 5193,
    fs: { allow: [process.cwd(), realpathSync('../node_modules'), realpathSync('node_modules')] },
  },
  resolve: {
    alias: {
      '#app': process.cwd() + '/test/nuxt-app-stub.ts',
      '~': process.cwd() + '/app',
      '#shared': process.cwd() + '/shared',
    },
  },
  plugins: [
    {
      name: 'baseline',
      enforce: 'pre',
      load(id) {
        return original.get(id);
      },
    },
    vue(),
    {
      name: 'bench',
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          if (req.url !== '/') return next();
          res.setHeader('Content-Type', 'text/html');
          res.end('<div id="app"></div><script type=module src="/bench.ts"></script>');
        });
      },
      resolveId(id) {
        if (id === '/bench.ts') return process.cwd() + '/bench.ts';
        if (id === '~/composables/useVocabulary') return 'virtual:vocab';
      },
      load(id) {
        if (id.endsWith('/bench.ts')) return entry;
        if (id === 'virtual:vocab') return 'export const useVocabulary=()=>({isEnabled:{value:false}})';
      },
    },
  ],
});
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
try {
  if (sentenceMode) await measureSentence(browser, server.resolvedUrls.local[0]);
  else {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log(e.message, e.stack?.slice(0, 300)));
    page.on('console', (e) => {
      if (e.type() === 'error') console.log(e.text().slice(0, 240));
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForSelector('.token', { timeout: 4000 });
    const results = await page.evaluate(async () => {
      const tokens = [...document.querySelectorAll('.token[role=button]')];
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const data = {};
      for (let i = 0; i < 5; i++)
        for (const [n, h, p] of [
          ['cold', 0, 0],
          ['hover', 180, 60],
          ['touch', 0, 80],
          ['repeat', 0, 0],
        ]) {
          const el = tokens[3 * i + (['cold', 'hover', 'touch', 'repeat'].indexOf(n) % 3)];
          if (h) {
            el.dispatchEvent(new MouseEvent('mouseenter'));
            await sleep(h);
          }
          if (p) {
            el.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, pointerType: h ? 'mouse' : 'touch' }));
            await sleep(p);
          }
          const start = performance.now();
          el.click();
          let dom;
          while (true) {
            await new Promise(requestAnimationFrame);
            const card = document.querySelector('.token-tooltip');
            if (
              card &&
              Array.from({ length: 10 }, (_, j) => card.textContent.includes('meaning ' + j)).every(Boolean)
            ) {
              dom ??= performance.now() - start;
              if (+getComputedStyle(card).opacity >= 0.99) break;
            }
            if (performance.now() - start > 900) throw Error(card?.textContent.slice(0, 200) || 'card missing');
          }
          data[n] ??= [];
          data[n].push([Math.round(dom), Math.round(performance.now() - start)]);
          el.dispatchEvent(new MouseEvent('mouseleave'));
          el.click();
          await sleep(135);
        }
      return { data, calls: window.calls };
    });
    console.log(base || 'working tree', results.calls, 'lookups');
    const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    console.table(
      Object.fromEntries(
        Object.entries(results.data).map(([name, rows]) => [
          name,
          { domMs: median(rows.map((row) => row[0])), visibleMs: median(rows.map((row) => row[1])) },
        ]),
      ),
    );
    await page.reload();
    await page.waitForSelector('.token');
    const check = await page.evaluate(async () => {
      const el = document.querySelector('.token[role=button]');
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const root = document.querySelector('.token-text');
      root.dispatchEvent(new PointerEvent('pointerenter'));
      await sleep(80);
      const start = performance.now();
      el.click();
      while (
        !document.querySelector('.token-tooltip')?.textContent.includes('meaning 9') ||
        +getComputedStyle(document.querySelector('.token-tooltip')).opacity < 0.99
      ) {
        if (performance.now() - start > 900) throw Error('missing after reload');
        await new Promise(requestAnimationFrame);
      }
      const reload = Math.round(performance.now() - start);
      const reloadCalls = window.calls;
      el.click();
      await sleep(150);
      for (const t of [...document.querySelectorAll('.token[role=button]')].slice(-5)) {
        t.dispatchEvent(new MouseEvent('mouseenter'));
        await sleep(25);
        t.dispatchEvent(new MouseEvent('mouseleave'));
        t.dispatchEvent(new PointerEvent('pointerdown', { isPrimary: true, pointerType: 'touch' }));
        await sleep(20);
        t.dispatchEvent(new PointerEvent('pointercancel'));
      }
      await sleep(180);
      const extras = window.calls - reloadCalls;
      window.lookup['setDictionaryAccount']?.('another');
      root.dispatchEvent(new PointerEvent('pointerenter'));
      await sleep(80);
      el.click();
      await sleep(20);
      const leaked = !!document.querySelector('.token-tooltip')?.textContent.includes('meaning 9');
      return {
        reload,
        reloadCalls,
        extras,
        leaked: window.lookup['setDictionaryAccount'] ? leaked : 'no account cache',
      };
    });
    console.log(check);
    if (check.extras || check.leaked === true || results.calls !== 15)
      throw Error('Unexpected speculative requests or account leakage');
  }
} finally {
  await browser.close();
  await server.close();
}
