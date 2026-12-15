// @vitest-environment happy-dom
import { mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { resetWordEntryPreferencesForTest } from '~/composables/useWordEntryPreferences';
import { DICTIONARY_PRESETS } from '~/composables/useDictionaryLinks';

const locale = ref('en');
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale }));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => new Intl.NumberFormat('en').format(n) }));
vi.stubGlobal('userStore', () => ({ isLoggedIn: true }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useVocabulary', () => ({ isEnabled: ref(false) }));
const play = vi.fn();
vi.stubGlobal('useHeadwordAudio', () => ({ playingUrl: ref(''), playHeadword: play, stopHeadword: vi.fn() }));
const enabledDictionaries = ref<string[]>([]);
vi.stubGlobal('useDictionaryLinks', () => ({
  presets: DICTIONARY_PRESETS,
  enabledDictionaries,
  isDictionaryEnabled: (id: string) => enabledDictionaries.value.includes(id),
  setDictionaryEnabled: vi.fn(),
}));

import SearchWordEntry from './SearchWordEntry.vue';
import type { DictionaryWord } from '~/utils/wordCard';

const sense = (en: string, es: string | null, pos = 'v1') => ({
  position: 0,
  definitions: [{ lang: 'en', text: en }, ...(es ? [{ lang: 'es', text: es }] : [])],
  tags: [{ category: 'partOfSpeech', code: pos, label: 'Ichidan verb' }],
});

const TABERU: DictionaryWord = {
  id: 'jmdict:1358280',
  headword: '食べる',
  reading: 'タベル',
  common: true,
  jlpt: 'N5',
  frequency: 195,
  frequencyByCategory: [
    { category: 'ANIME', rank: 180, perMillion: 900 },
    { category: 'AUDIOBOOK', rank: 1200, perMillion: 90 },
  ],
  pitch: [{ downstep: 2 }],
  furigana: [{ text: '食', ruby: 'た' }, { text: 'べる' }],
  forms: [
    { text: '食べる', script: 'kanji', common: true },
    { text: 'たべる', script: 'kana', common: true },
    { text: '喰べる', script: 'kanji', common: false },
  ],
  entries: [
    {
      dictionary: 'jmdict',
      dictionaryName: 'JMdict',
      senses: Array.from({ length: 8 }, (_, i) => sense(`to eat ${i}`, i === 0 ? 'comer' : null)),
    },
  ],
} as DictionaryWord;

function render(entry: DictionaryWord = TABERU) {
  return mount(SearchWordEntry, {
    props: { entry },
    global: {
      mocks: { $t: (key: string, args?: object) => (args ? `${key}${JSON.stringify(args)}` : key) },
      stubs: { NuxtLink: RouterLinkStub },
    },
  });
}

describe('the word entry above a word search', () => {
  test('furigana over the word, a smaller pitch graph on its line, the reading beside the word only without furigana', () => {
    const wrapper = render();
    expect(wrapper.find('ruby').text()).toBe('食た');
    const graph = wrapper.find('[data-testid="word-entry-pitch"] [data-testid="pitch-graph"]');
    expect(graph.attributes('aria-label')).toBe('タベル [2]');
    // The card's graph, drawn smaller on the word's line.
    expect(Number(graph.attributes('height'))).toBe(40);
    expect(wrapper.find('.word-entry__reading').exists()).toBe(false);

    expect(
      render({ ...TABERU, furigana: [] })
        .find('.word-entry__reading')
        .text(),
    ).toBe('たべる');
  });

  test('the "#N ▾" badge opens the rank in each kind of media, as on the card', async () => {
    const wrapper = render();
    const rank = wrapper.get('[data-testid="word-entry-rank"]');
    expect(rank.text()).toBe('#195 ▾');
    expect(wrapper.find('[data-testid="word-entry-ranks"]').exists()).toBe(false);

    await rank.trigger('click');
    expect(wrapper.findAll('[data-testid="word-entry-ranks"] li').map((li) => li.text())).toEqual([
      'searchContainer.categoryAnime #180',
      'searchContainer.categoryAudiobook #1,200',
    ]);
  });

  test('the words the search can be, as chips on top: links when only named', () => {
    const wrapper = mount(SearchWordEntry, {
      props: {
        entry: { ...TABERU, headword: '橋' } as DictionaryWord,
        others: [
          { headword: '箸', reading: 'ハシ', gloss: 'chopsticks' },
          { headword: '端', reading: 'ハシ', gloss: null },
        ],
      },
      global: { mocks: { $t: (key: string) => key }, stubs: { NuxtLink: RouterLinkStub } },
    });

    const chips = wrapper.findAll('[data-testid="word-entry-other"]');
    // Each chip's word, with its reading over it when it has kanji.
    expect(chips.map((chip) => chip.find('.word-entry__choice-word').element.firstChild?.textContent)).toEqual([
      '橋',
      '箸',
      '端',
    ]);
    expect(chips[1]?.find('rt').text()).toBe('はし');
    expect(chips[0]?.attributes('aria-pressed')).toBe('true');
    expect(chips[1]?.findComponent(RouterLinkStub).props('to')).toBe(`/search/${encodeURIComponent('箸')}`);
    expect(render().find('[data-testid="word-entry-others"]').exists()).toBe(false);
  });

  test('an English search glosses each chip with what sets it apart, from the meaning it matched', () => {
    const itadaku = {
      ...TABERU,
      headword: 'いただく',
      entries: [{ dictionary: 'jmdict', dictionaryName: 'JMdict', senses: [sense('to receive', null, 'v5k')] }],
    } as DictionaryWord;
    const wrapper = mount(SearchWordEntry, {
      props: {
        entry: TABERU,
        // 食べる says only "to eat", the search: no gloss on its chip.
        entryMatched: '',
        others: [
          {
            headword: 'いただく',
            reading: 'イタダク',
            gloss: 'to receive',
            matched: 'drink',
            entry: itadaku,
          },
        ],
      },
      global: { mocks: { $t: (key: string) => key }, stubs: { NuxtLink: RouterLinkStub } },
    });
    const glosses = wrapper.findAll('.word-entry__choice-gloss').map((gloss) => gloss.text());
    expect(glosses).toEqual(['drink']);
  });

  test('past six chips the rest wait behind "+N"', async () => {
    const others = ['箸', '端', '階', '嘴', '土師', '波止', '把持'].map((headword) => ({
      headword,
      reading: 'ハシ',
      gloss: null,
    }));
    const wrapper = mount(SearchWordEntry, {
      props: { entry: { ...TABERU, headword: '橋' } as DictionaryWord, others },
      global: { mocks: { $t: (key: string) => key }, stubs: { NuxtLink: RouterLinkStub } },
    });

    expect(wrapper.findAll('[data-testid="word-entry-other"]')).toHaveLength(6);
    const more = wrapper.find('[data-testid="word-entry-more-chips"]');
    expect(more.text()).toBe('+2');

    await more.trigger('click');
    expect(wrapper.findAll('[data-testid="word-entry-other"]')).toHaveLength(8);
    expect(wrapper.find('[data-testid="word-entry-more-chips"]').exists()).toBe(false);
  });

  test('a chip with its entry opens that word in place, glossed in English', async () => {
    const hashi = {
      ...TABERU,
      headword: '箸',
      reading: 'ハシ',
      furigana: [],
      entries: [{ dictionary: 'jmdict', dictionaryName: 'JMdict', senses: [sense('chopsticks', null, 'n')] }],
    } as DictionaryWord;
    locale.value = 'es';
    try {
      const wrapper = mount(SearchWordEntry, {
        props: { entry: TABERU, others: [{ headword: '箸', reading: 'ハシ', gloss: 'chopsticks', entry: hashi }] },
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { NuxtLink: RouterLinkStub },
        },
      });
      const chips = wrapper.findAll('[data-testid="word-entry-other"]');
      expect(chips[0]?.find('.word-entry__choice-gloss').text()).toBe('to eat 0');
      expect(chips[1]?.find('.word-entry__choice-gloss').text()).toBe('chopsticks');

      await chips[1]?.trigger('click');
      expect(wrapper.find('.word-entry__word').text()).toBe('箸');
      expect(wrapper.find('[data-testid="word-entry-search"]').exists()).toBe(true);
    } finally {
      locale.value = 'en';
    }
  });

  test('a conjugated search shows what the conjugation does, as the card does ("past")', () => {
    const wrapper = mount(SearchWordEntry, {
      props: {
        entry: { ...TABERU, inflection: ['negative', 'past'] } as DictionaryWord,
        inflectedFrom: '食べなかった',
      },
      global: { mocks: { $t: (key: string) => key }, stubs: { NuxtLink: RouterLinkStub } },
    });

    expect(wrapper.find('[data-testid="word-entry-inflected"]').text()).toBe('negative · past');
    expect(render().find('[data-testid="word-entry-inflected"]').exists()).toBe(false);
  });

  test('a play button before each pitch pattern that has a recording, none without', async () => {
    const url = 'https://cdn.example.com/pitch-audio/metan-v1/%E3%81%9F%E3%81%B9%E3%82%8B_2.opus';
    const wrapper = render({ ...TABERU, pitch: [{ downstep: 2, audioUrl: url }, { downstep: 0 }] });
    const buttons = wrapper.findAll('[data-testid="pitch-audio"]');

    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.attributes('aria-label')).toBe('tokenTooltip.playAudio');
    await buttons[0]?.trigger('click');
    expect(play).toHaveBeenCalledWith(url);
    expect(render().find('[data-testid="pitch-audio"]').exists()).toBe(false);
  });

  test('the pitch accent sits with the word, before the definitions', () => {
    const html = render().html();

    expect(html.indexOf('data-testid="word-entry-pitch"')).toBeLessThan(html.indexOf('word-entry__sense-body'));
    expect(render().find('[data-testid="word-entry-pitch"]').attributes('title')).toBe('tokenTooltip.pitchAccent');
  });

  test('each kanji with its reading and meaning, and a bare link for one without them', () => {
    const wrapper = mount(SearchWordEntry, {
      props: { entry: TABERU, kanjiInfo: { 食: { reading: 'ショク', meaning: 'eat' } } },
      global: { mocks: { $t: (key: string) => key }, stubs: { NuxtLink: RouterLinkStub } },
    });
    const rows = wrapper.findAll('.word-entry__kanji-row');
    expect(rows.map((row) => row.findAll('a, span').map((part) => part.text()))).toEqual([['食', 'ショク', 'eat']]);
    expect(render().find('.word-entry__kanji-reading').exists()).toBe(false);
    expect(render().find('[data-testid="word-entry-kanji"]').text()).toBe('食');
  });

  test('three senses, then all of them on request', async () => {
    const wrapper = render();
    expect(wrapper.findAll('.word-entry__sense')).toHaveLength(3);

    await wrapper.find('.word-entry__more').trigger('click');
    expect(wrapper.findAll('.word-entry__sense')).toHaveLength(8);
  });

  test('other spellings and the kanji link to their own pages, and no credit line', () => {
    const links = render()
      .findAllComponents(RouterLinkStub)
      .map((link) => link.props('to'));

    expect(links).toContain(`/search/${encodeURIComponent('喰べる')}`);
    expect(links).toContain(`/search/${encodeURIComponent('たべる')}`);
    expect(links).toContain(`/kanji/${encodeURIComponent('食')}`);
    expect(links).not.toContain('/sources');
  });

  test('the words it is made of, as pills under the headword, each its own search', () => {
    const wrapper = render({
      ...TABERU,
      headword: '彼女',
      parts: [
        { text: '彼', lemma: '彼', reading: 'カレ', id: 'jmdict:1' },
        { text: '女', lemma: '女', reading: 'オンナ', id: 'jmdict:2' },
      ],
    } as DictionaryWord);

    const parts = wrapper.findAll('[data-testid="word-entry-part"]');
    expect(parts.map((part) => part.text())).toEqual(['彼', '女']);
    expect(wrapper.find('.word-entry__parts-label').text()).toBe('tokenTooltip.parts');
    // Its kanji, as on the card: boxes of their own, each to its kanji page.
    expect(wrapper.findAll('[data-testid="word-entry-kanji"]').map((link) => link.text())).toEqual(['彼', '女']);
  });

  test('no parts row for a word the dictionary does not split', () => {
    const wrapper = render({ ...TABERU, headword: '彼女', parts: undefined } as DictionaryWord);

    expect(wrapper.find('[data-testid="word-entry-part"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-testid="word-entry-kanji"]').map((link) => link.text())).toEqual(['彼', '女']);
  });

  test('a Spanish page reads the English senses', () => {
    const spanish = (text: string) => ({ position: 0, definitions: [{ lang: 'es', text }], tags: [] });
    const english = (text: string) => ({ position: 0, definitions: [{ lang: 'en', text }], tags: [] });
    const entry = (senses: object[]) =>
      ({ ...TABERU, entries: [{ dictionary: 'jmdict', dictionaryName: 'JMdict', senses }] }) as DictionaryWord;
    const glosses = (word: DictionaryWord) =>
      render(word)
        .findAll('.word-entry__gloss')
        .map((gloss) => gloss.text());

    locale.value = 'es';
    try {
      expect(glosses(entry([spanish('comer'), english('to eat')]))).toEqual(['to eat']);
    } finally {
      locale.value = 'en';
    }
  });
});

describe("the word entry with a reader's own dictionaries", () => {
  const YABAI = {
    ...TABERU,
    id: 'jmdict:yabai',
    headword: 'やばい',
    reading: 'ヤバイ',
    furigana: [],
    forms: [],
    entries: [
      {
        dictionary: 'custom:11',
        dictionaryName: '実用日本語表現辞典',
        senses: [
          {
            position: 0,
            definitions: [
              {
                lang: 'ja',
                text: '危険または不都合な様子。',
                structuredContent: { tag: 'div', content: [{ tag: 'span', content: '危険' }, 'または不都合な様子。'] },
              },
            ],
            tags: [],
          },
        ],
      },
      { dictionary: 'jmdict', dictionaryName: 'JMdict', senses: [sense('dangerous; risky', null, 'adj-i')] },
    ],
  } as unknown as DictionaryWord;

  test('names each dictionary and renders structured content instead of its plain text', () => {
    const wrapper = render(YABAI);
    expect(wrapper.findAll('.word-entry__dict-name').map((label) => label.text())).toEqual([
      '実用日本語表現辞典',
      'JMdict',
    ]);
    expect(wrapper.find('.yomitan-content span').text()).toBe('危険');
  });

  test('stacks dictionaries and lets each one collapse and expand like Yomitan', async () => {
    const wrapper = render(YABAI);
    const groups = () => wrapper.findAll('[data-testid="word-entry-dict-group"]');
    expect(groups()).toHaveLength(2);
    expect(groups()[0]?.text()).toContain('危険');
    expect(groups()[1]?.text()).toContain('dangerous');

    // Collapsing the first dictionary hides its senses while keeping the second open.
    await groups()[0]?.get('[data-testid="word-entry-source"]').trigger('click');
    expect(groups()[0]?.find('[data-testid="word-entry-senses"]').exists()).toBe(false);
    expect(groups()[1]?.find('[data-testid="word-entry-senses"]').text()).toContain('dangerous');

    // Clicking again re-expands it.
    await groups()[0]?.get('[data-testid="word-entry-source"]').trigger('click');
    expect(groups()[0]?.find('[data-testid="word-entry-senses"]').text()).toContain('危険');
  });

  test('cuts a long structured entry until "Show more", and opens it in place', async () => {
    const wrapper = render(YABAI);
    const senses = () => wrapper.find('[data-testid="word-entry-senses"]');
    expect(senses().classes()).toContain('is-clamped');
    expect(wrapper.find('[data-testid="word-entry-more"]').text()).toContain('wordEntry.showMore');

    await wrapper.find('[data-testid="word-entry-more"]').trigger('click');
    expect(senses().classes()).not.toContain('is-clamped');
    expect(wrapper.find('[data-testid="word-entry-more"]').text()).toContain('wordEntry.fewerSenses');
  });

  test('shows the dictionary header even when JMdict answers alone', () => {
    const wrapper = render();
    expect(wrapper.find('.word-entry__dict-name').text()).toBe('JMdict');
  });

  test("keeps JMdict's English meaning in a homograph chip", () => {
    const other = { ...TABERU, id: 'jmdict:ume', headword: '野梅', reading: 'ヤバイ' } as DictionaryWord;
    const wrapper = mount(SearchWordEntry, {
      props: { entry: YABAI, others: [{ headword: '野梅', reading: 'ヤバイ', gloss: null, entry: other }] },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { NuxtLink: RouterLinkStub },
      },
    });
    expect(wrapper.find('[data-testid="word-entry-others"]').text()).toContain('dangerous');
  });
});

describe('definition box settings popover', () => {
  afterEach(() => {
    window.localStorage.clear();
    resetWordEntryPreferencesForTest();
  });

  test('toggles collapse mode and links to custom dictionaries', async () => {
    const wrapper = render();
    expect(wrapper.find('[data-testid="word-entry-settings-menu"]').exists()).toBe(false);

    await wrapper.get('[data-testid="word-entry-settings-btn"]').trigger('click');
    expect(wrapper.find('[data-testid="word-entry-settings-menu"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="word-entry-manage-dicts"]').findComponent(RouterLinkStub).props('to')).toBe(
      '/tools/dictionaries',
    );

    await wrapper.get('[data-testid="word-entry-pref-collapsed"]').setValue(true);
    expect(wrapper.find('[data-testid="word-entry-senses"]').exists()).toBe(false);

    await wrapper.get('[data-testid="word-entry-collapse"]').trigger('click');
    expect(wrapper.find('[data-testid="word-entry-senses"]').exists()).toBe(true);
  });

  test('shows per-form usage share and rank tooltip when form frequencies are present', () => {
    const wrapper = render({
      ...TABERU,
      forms: [
        { text: '食べる', script: 'kanji', common: true, frequency: 120, share: 0.92 },
        { text: 'たべる', script: 'kana', common: true, frequency: 1450, share: 0.076 },
        { text: '喰べる', script: 'kanji', common: false, frequency: 19000, share: 0.004 },
      ],
    });

    const formLinks = wrapper.findAll('[data-testid="word-entry-form"]');
    expect(formLinks.map((a) => a.text())).toEqual(['食べる92%', 'たべる8%', '喰べる<1%']);
    expect(formLinks[0]?.classes()).toContain('is-current');
    expect(formLinks[0]?.attributes('title')).toBe('#120');
    expect(formLinks[1]?.attributes('title')).toBe('#1,450');
    expect(formLinks[2]?.attributes('title')).toBe('#19,000');
    // The share is a number only, no bar under it.
    expect(wrapper.find('.word-entry__form-bar').exists()).toBe(false);
  });

  test('links the word to the dictionaries the reader turned on, in settings order', () => {
    enabledDictionaries.value = ['jisho', 'shirabe'];
    const links = render(TABERU).findAll('[data-testid="word-entry-lookup"]');
    enabledDictionaries.value = [];

    expect(links.map((a) => a.text())).toEqual(['shirabe.org', 'Jisho']);
    expect(links[0]?.attributes('href')).toContain('/en/word/%E9%A3%9F%E3%81%B9%E3%82%8B');
    expect(links[0]?.attributes('href')).toContain('utm_content=word-entry');
    expect(links[1]?.attributes('href')).toBe('https://jisho.org/search/%E9%A3%9F%E3%81%B9%E3%82%8B');
    expect(links[1]?.attributes('target')).toBe('_blank');
  });

  test('no dictionaries turned on, no row', () => {
    expect(render(TABERU).find('[data-testid="word-entry-lookup"]').exists()).toBe(false);
  });
});
