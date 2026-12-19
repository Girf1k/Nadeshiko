// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import { mdiPlusBox } from '@mdi/js';

/** Disambiguate chips by printed labels, not shared headwords: kanji can distinguish the same kana headword. */
const peekWord = vi.fn();
const fetchWord = vi.fn();
const prefetchSentence = vi.fn();
vi.mock('~/utils/wordLookup', () => ({
  peekWord: (...a: unknown[]) => peekWord(...a),
  fetchWord: (...a: unknown[]) => fetchWord(...a),
  // No custom dictionaries: the kanji view asks nothing for the reader's own part.
  warmSentence: vi.fn(),
  predictingWord: () => false,
  prefetchSentence: (...args: unknown[]) => prefetchSentence(...args),
  readerStack: () => '',
}));
const peekKanji = vi.fn();
const fetchKanji = vi.fn();
vi.mock('~/utils/kanjiLookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/utils/kanjiLookup')>()),
  peekKanji: (...a: unknown[]) => peekKanji(...a),
  fetchKanji: (...a: unknown[]) => fetchKanji(...a),
}));

// The vocabulary profile, so a test can turn Smart Search on and watch what mining records. Off by default.
const vocab = vi.hoisted(() => ({ enabled: { value: false }, markWord: vi.fn() }));
vi.mock('~/composables/useVocabulary', async () => {
  const { ref: vueRef, computed } = await import('vue');
  const enabled = vueRef(false);
  vocab.enabled = enabled;
  return {
    useVocabulary: () => ({
      isEnabled: computed(() => enabled.value),
      markWord: vocab.markWord,
      sessionOverrides: vueRef({}),
      level: vueRef(null),
      wordStates: vueRef({}),
      loadWordState: vi.fn(),
    }),
  };
});

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('en') }));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => new Intl.NumberFormat('en').format(n) }));
const routerPush = vi.fn();
vi.stubGlobal('useRouter', () => ({ push: routerPush }));
vi.stubGlobal('useLocalePath', () => (p: unknown) => (typeof p === 'string' ? p : JSON.stringify(p)));
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
vi.stubGlobal('useNuxtApp', () => ({ $i18n: { t: (k: string) => k } }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }));
vi.stubGlobal('useHiraganaVisibility', () => ({ showHiragana: ref(true), furiganaMode: ref('visible') }));
vi.stubGlobal('useTranslationLanguages', () => ({
  languages: ref(['EN']),
  dictionaryGlossLanguages: ref(['en']),
}));
vi.stubGlobal('useTranslationVisibility', () => ({ englishMode: ref('visible'), spanishMode: ref('visible') }));
vi.stubGlobal('useDictionaryLinks', () => ({
  presets: [],
  enabledDictionaries: ref([]),
  isDictionaryEnabled: () => false,
  setDictionaryEnabled: vi.fn(),
}));
import { useDropdownState } from '~/composables/useDropdownState';
// The REAL shared-overlay state: the card's open/closed condition is held in it,
// and a stub whose methods do nothing leaves the flag permanently false -- the
// card never opens and every assertion about it passes by never rendering.
vi.stubGlobal('useDropdownState', useDropdownState);
vi.stubGlobal('onViewportWidthChange', vi.fn());
vi.stubGlobal('userStore', () => ({ isLoggedIn: true, preferences: {} }));
const fakeWordMining = (ready = false) => ({
  minedNoteId: ref<number | null>(null),
  minedCardState: ref<string | null>(null),
  mining: ref(false),
  canConfigureMine: ref(ready),
  canMine: ref(ready),
  mineBlockedReason: ref(null),
  mineReady: ref(ready),
  mapsDefinition: ref(false),
  probeMined: vi.fn(),
  clearMined: vi.fn(),
  openMinedNote: vi.fn(),
  mineSentence: vi.fn(),
});
const unconfiguredWordMining = () => fakeWordMining();
vi.stubGlobal('useWordMining', unconfiguredWordMining);

// The card's own composables, registered REAL for the same reason the two
// modules below are: they hold the card's state, and a stub would leave the
// component wired to nothing while every assertion passed.
import { useCardPlacement } from '~/composables/useCardPlacement';
import { useHeadwordAudio } from '~/composables/useHeadwordAudio';
import { useDictionarySelection } from '~/composables/useDictionarySelection';
import { useCardTrail } from '~/composables/useCardTrail';
import { useCandidateChips } from '~/composables/useCandidateChips';
import { useWordCardContent } from '~/composables/useWordCardContent';
import { useWordLookup } from '~/composables/useWordLookup';
vi.stubGlobal('useCardPlacement', useCardPlacement);
vi.stubGlobal('useHeadwordAudio', useHeadwordAudio);
vi.stubGlobal('useDictionarySelection', useDictionarySelection);
vi.stubGlobal('useCardTrail', useCardTrail);
vi.stubGlobal('useCandidateChips', useCandidateChips);
vi.stubGlobal('useWordCardContent', useWordCardContent);
vi.stubGlobal('useWordLookup', useWordLookup);

import * as wordCard from '~/utils/wordCard';
import * as wordPopup from '~/utils/wordPopup';
// The card's own decisions are auto-imported from these two modules and are unit
// tested there. Registered REAL rather than faked: a stub would only prove the
// stub was called, and the wiring is the thing under test here.
for (const [name, value] of [...Object.entries(wordCard), ...Object.entries(wordPopup)]) {
  vi.stubGlobal(name, value);
}

import SegmentTokenText from './SegmentTokenText.vue';

/**
 * A token as the tokenizer hands one over -- SHORT keys (`s`/`d`/`r`/`b`/`e`/`p`),
 * which is what the corpus stores and what `enrichTokens` reads.
 */
let offset = 0;
function token(surface: string, over: Record<string, unknown> = {}) {
  const b = offset;
  offset += surface.length;
  return { s: surface, d: surface, r: surface, b, e: offset, p: '名詞', ...over };
}

/**
 * A dictionary candidate. Senses hang off `entries`, one per dictionary -- which is
 * where `cardSenses` reads them from, and what carries the part of speech the
 * chips disambiguate by.
 */
function candidate(name: string, pos = 'noun', over: Record<string, unknown> = {}) {
  return {
    id: name,
    name: false,
    headword: name,
    reading: name,
    entries: [
      {
        dictionary: 'jmdict',
        dictionaryName: 'JMdict',
        // Parts of speech reach the card as sense TAGS, filtered by category.
        senses: [{ glosses: [{ text: 'a gloss' }], tags: [{ category: 'partOfSpeech', label: pos, code: pos }] }],
      },
    ],
    ...over,
  };
}

const mounted: { unmount: () => void }[] = [];

function render(tokens: unknown[], result?: unknown) {
  const wrapper = mount(SegmentTokenText, {
    props: { tokens, result } as never,
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        SearchDropdownContainer: { template: '<div><slot /><slot name="content" /></div>' },
        SearchDropdownMainButton: { template: '<button><slot /></button>' },
        SearchDropdownItem: {
          props: ['text'],
          emits: ['click'],
          template: '<button @click="$emit(\'click\')">{{ text }}</button>',
        },
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a><slot /></a>' },
      },
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}

const clickableTokens = (w: ReturnType<typeof render>) => w.findAll('.token[role="button"]');
/** Searched on the DOCUMENT, not the wrapper: the card is placed on the page
 *  rather than inside the sentence it belongs to. */
const cardEl = () => document.querySelector('.token-tooltip');

beforeEach(() => {
  vi.clearAllMocks();
  offset = 0;
  peekWord.mockReturnValue(undefined);
  fetchWord.mockResolvedValue({ candidates: [], reason: null, nameOnly: false });
  peekKanji.mockReturnValue(undefined);
  fetchKanji.mockResolvedValue({ card: null, reason: 'missing' });
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe('which tokens a reader can press', () => {
  test('renders every token of the sentence', () => {
    const wrapper = render([token('私'), token('は'), token('猫')]);

    expect(wrapper.text()).toContain('私');
    expect(wrapper.text()).toContain('猫');
  });

  test('splits the colour inside one token without splitting its reading or lookup target', () => {
    const matchSpans = [
      { b: 0, e: 2, kind: 'word' },
      { b: 0, e: 5, kind: 'grammar' },
    ];
    const wrapper = render([token('食べている', { f: [{ t: '食', r: 'た' }, { t: 'べている' }] })], {
      segment: { textJa: { matchSpans } },
    });
    expect(wrapper.findAll('.token')).toHaveLength(1);
    expect(wrapper.get('ruby rt').text()).toBe('た');
    expect(
      wrapper
        .findAll('.nd-word-hit')
        .map((el) => el.text())
        .join(''),
    ).toBe('食べ');
    expect(
      wrapper
        .findAll('.nd-grammar-hit')
        .map((el) => el.text())
        .join(''),
    ).toBe('食べている');
  });

  test('shows the search match and unfamiliar vocabulary together', async () => {
    const wrapper = render([token('勇気'), token('を'), token('出して')], {
      segment: { comprehension: { unknownTokens: [{ idx: 2, wordId: 42, word: '出す' }] } },
    });
    await wrapper.setProps({ highlight: '<em>勇気</em>を出して' });
    expect(wrapper.get('.token--match').text()).toBe('勇気');
    expect(wrapper.get('.token--unknown').text()).toBe('出して');
  });

  test('a word is pressable', () => {
    expect(clickableTokens(render([token('猫')]))).toHaveLength(1);
  });

  test('punctuation is not, because there is nothing to look up', () => {
    const wrapper = render([token('猫'), token('。', { p: '補助記号' })]);

    expect(clickableTokens(wrapper)).toHaveLength(1);
  });
});

describe('opening the card', () => {
  test('a press opens it on that word', async () => {
    peekWord.mockReturnValue({ candidates: [candidate('猫')], reason: null, nameOnly: false });
    const wrapper = render([token('猫')]);

    await clickableTokens(wrapper)[0]!.trigger('click');
    await nextTick();

    expect(cardEl()).toBeTruthy();
    expect(cardEl()?.textContent).toContain('猫');
  });

  test('pressing the same word again closes it', async () => {
    peekWord.mockReturnValue({ candidates: [candidate('猫')], reason: null, nameOnly: false });
    const wrapper = render([token('猫')]);

    await clickableTokens(wrapper)[0]!.trigger('click');
    await nextTick();
    await clickableTokens(wrapper)[0]!.trigger('click');
    await nextTick();
    await nextTick();

    expect(cardEl()).toBeNull();
  });

  test('a cached answer opens filled in, with no "looking up" flash', async () => {
    // Synchronously and with no intermediate state: a word the reader has seen
    // before must not blink through a loading line for a frame.
    peekWord.mockReturnValue({ candidates: [candidate('猫')], reason: null, nameOnly: false });
    const wrapper = render([token('猫')]);

    await clickableTokens(wrapper)[0]!.trigger('click');

    expect(cardEl()?.textContent).not.toContain('looking');
    expect(fetchWord).not.toHaveBeenCalled();
  });

  test('local notes only look up a word on activation and display its pitch', async () => {
    const wrapper = render([token('猫')]);
    await wrapper.setProps({ disablePrefetch: true });
    const word = clickableTokens(wrapper)[0]!;
    vi.useFakeTimers();
    try {
      await word.trigger('mouseenter');
      await word.trigger('focus');
      await word.trigger('pointerdown', { pointerType: 'mouse', isPrimary: true, button: 0 });
      await vi.advanceTimersByTimeAsync(300);
      expect(fetchWord).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    peekWord.mockReturnValue({
      candidates: [candidate('猫', 'noun', { reading: 'ねこ', pitch: [{ downstep: 1 }] })],
      reason: null,
      nameOnly: false,
    });
    await word.trigger('click');
    expect(cardEl()?.querySelector('.token-tooltip__pitch')).toBeTruthy();
  });

  test('an uncached word is asked for', async () => {
    const wrapper = render([token('猫')]);

    await clickableTokens(wrapper)[0]!.trigger('click');
    await nextTick();

    expect(fetchWord).toHaveBeenCalled();
  });
});

describe('telling two candidates apart', () => {
  /** Opens the card on a token whose lookup returns `list`. */
  async function openWith(list: unknown[]) {
    peekWord.mockReturnValue({ candidates: list, reason: null, nameOnly: false });
    const wrapper = render([token('あれ')]);
    await clickableTokens(wrapper)[0]!.trigger('click');
    await nextTick();
    return wrapper;
  }

  const chips = () => [...document.querySelectorAll('.token-tooltip__chip-candidate')];

  test('a single candidate needs no chips at all', async () => {
    await openWith([candidate('猫')]);

    expect(chips()).toHaveLength(0);
  });

  test('several candidates each get a chip to switch between them', async () => {
    await openWith([candidate('有れ'), candidate('我')]);

    expect(chips().map((c) => c.textContent?.trim())).toEqual(['有れ', '我']);
  });

  // NOT covered here: the part-of-speech INITIAL that separates two chips
  // printed the same. It comes from `candidatePartOfSpeech`, which reads sense
  // tags through the reader's gloss-language preference -- so exercising it
  // needs a fixture that reproduces the stored tag shape faithfully enough to be
  // testing the fixture rather than the card. That decision is unit tested in
  // `wordCard.test.ts`, on the real shape; what is pinned here is the wiring
  // around it -- that duplicates get chips, and that picking one switches the
  // word the card is about.

  test('candidates printed differently carry no part of speech', async () => {
    // A label on all of them is noise charged to the many for the sake of the
    // few; every other chip is already distinct.
    await openWith([candidate('有れ'), candidate('我')]);

    for (const label of chips().map((c) => c.textContent?.trim() ?? '')) {
      expect(label.length).toBeLessThanOrEqual(2);
    }
  });

  test('picking a chip switches the word the card is about', async () => {
    await openWith([candidate('有れ'), candidate('我')]);

    (chips()[1] as HTMLElement).click();
    await nextTick();

    expect(document.querySelector('.token-tooltip__word')?.textContent).toContain('我');
  });
});

describe('mining the form the sentence uses', () => {
  /** One fake per `useWordMining` call, in the card's order: the headword, the sentence's form, its kana. */
  let instances: { word: () => string; mining: ReturnType<typeof fakeWordMining> }[] = [];
  const result = { segment: { textJa: { content: '食べた' } } };
  const DICTIONARY = 0;
  const KANA = 2;
  const SURFACE = 1;

  beforeEach(() => {
    instances = [];
    vi.stubGlobal('useWordMining', (_result: unknown, word: () => string) => {
      const mining = fakeWordMining(true);
      instances.push({ word, mining });
      return mining;
    });
  });

  afterEach(() => {
    vi.stubGlobal('useWordMining', unconfiguredWordMining);
  });

  const tabeta = () => {
    peekWord.mockReturnValue({
      candidates: [candidate('食べる', 'verb', { reading: 'たべる' })],
      reason: null,
      nameOnly: false,
    });
    return render([token('食べた', { d: '食べる', r: 'タベタ' })], result);
  };

  test('offers one "+" per form, as Yomitan does per card format: the word, its kana and the sentence form', async () => {
    const wrapper = tabeta();
    await clickableTokens(wrapper)[0]!.trigger('click');
    await nextTick();

    expect(instances[DICTIONARY]!.word()).toBe('食べる');
    expect(instances[KANA]!.word()).toBe('たべる');
    expect(instances[SURFACE]!.word()).toBe('食べた');
    for (const key of ['dictionary', 'kana', 'surface']) {
      expect(document.querySelector(`[data-testid="word-mine-${key}"] svg`)).toBeTruthy();
    }

    document.querySelector<HTMLButtonElement>('[data-testid="word-mine-surface"]')!.click();
    expect(instances[SURFACE]!.mining.mineSentence).toHaveBeenCalled();
    expect(instances[DICTIONARY]!.mining.mineSentence).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>('[data-testid="word-mine-kana"]')!.click();
    expect(instances[KANA]!.mining.mineSentence).toHaveBeenCalled();
  });

  test('records the mined word as `new` only after Anki confirms the export', async () => {
    vocab.enabled.value = true;
    try {
      peekWord.mockReturnValue({
        candidates: [candidate('食べる', 'verb', { reading: 'たべる', dictionary: 'jmdict', sourceId: '1358280' })],
        reason: null,
        nameOnly: false,
      });
      const wrapper = render([token('食べた', { d: '食べる', r: 'タベタ' })], result);
      await clickableTokens(wrapper)[0]!.trigger('click');
      await nextTick();

      // Anki refused (closed, no card to fill, duplicate): nothing is recorded.
      instances[DICTIONARY]!.mining.mineSentence.mockResolvedValueOnce(false);
      document.querySelector<HTMLButtonElement>('[data-testid="word-mine-dictionary"]')!.click();
      await vi.waitFor(() => expect(instances[DICTIONARY]!.mining.mineSentence).toHaveBeenCalledTimes(1));
      await nextTick();
      expect(vocab.markWord).not.toHaveBeenCalled();

      instances[DICTIONARY]!.mining.mineSentence.mockResolvedValueOnce(true);
      document.querySelector<HTMLButtonElement>('[data-testid="word-mine-dictionary"]')!.click();
      await vi.waitFor(() =>
        expect(vocab.markWord).toHaveBeenCalledWith(1358280, 'new', 'anki-export', { onlyIfUnknown: true }),
      );
    } finally {
      vocab.enabled.value = false;
    }
  });

  test('every form is checked against Anki when the card opens', async () => {
    const wrapper = tabeta();
    await clickableTokens(wrapper)[0]!.trigger('click');

    for (const i of [DICTIONARY, KANA, SURFACE]) expect(instances[i]!.mining.probeMined).toHaveBeenCalled();
  });

  test('a kana word in its dictionary form gets only the one "+"', async () => {
    peekWord.mockReturnValue({ candidates: [candidate('ねこ')], reason: null, nameOnly: false });
    const wrapper = render([token('ねこ')], result);

    await clickableTokens(wrapper)[0]!.trigger('click');
    await nextTick();

    expect(document.querySelector('[data-testid="word-mine-dictionary"]')).toBeTruthy();
    expect(document.querySelector('[data-testid="word-mine-kana"]')).toBeNull();
    expect(document.querySelector('[data-testid="word-mine-surface"]')).toBeNull();
    expect(instances[KANA]!.word()).toBe('');
    expect(instances[SURFACE]!.word()).toBe('');
  });

  test('a form already in Anki overwrites on "+" and opens its note below, tinted by its cards', async () => {
    const wrapper = tabeta();
    await clickableTokens(wrapper)[0]!.trigger('click');
    instances[SURFACE]!.mining.minedNoteId.value = 42;
    instances[SURFACE]!.mining.minedCardState.value = 'learning';
    await nextTick();

    expect(document.querySelector('[data-testid="word-mine-surface"] path')?.getAttribute('d')).toBe(mdiPlusBox);
    const view = document.querySelector<HTMLButtonElement>('[data-testid="word-mine-view-surface"]');
    expect(view?.classList.contains('is-learning')).toBe(true);
    view!.click();
    expect(instances[SURFACE]!.mining.openMinedNote).toHaveBeenCalled();
  });
});

describe('the kanji the headword is written with', () => {
  const HON = {
    character: '本',
    strokeCount: 5,
    grade: 1,
    frequency: 10,
    jlpt: 5,
    kanken: '10級',
    radical: { glyph: '⽊', number: 75, reading: 'き', meaning: 'tree, wood', character: '木' },
    readings: [
      {
        kind: 'on',
        reading: 'ホン',
        examples: [
          {
            id: 'jmdict:1522150',
            headword: '本当',
            reading: 'ほんとう',
            furigana: [
              { text: '本', ruby: 'ほん' },
              { text: '当', ruby: 'とう' },
            ],
          },
        ],
      },
      { kind: 'kun', reading: 'もと', examples: [] },
    ],
    meanings: ['book', 'origin'],
    meaningsLanguage: 'en',
    components: [
      { character: '木', hasCard: true, meaning: 'tree' },
      { character: 'ノ', hasCard: false, meaning: null },
    ],
    strokes: ['M1,1', 'M2,2', 'M3,3', 'M4,4', 'M5,5'],
    strokeNumbers: [
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
      [5, 5],
    ],
    words: Array.from({ length: 10 }, (_, i) => ({
      id: `jmdict:${i}`,
      headword: i === 0 ? '日本' : `本${i}`,
      reading: i === 0 ? 'にほん' : null,
      frequency: 40 + i,
      gloss: i === 0 ? 'Japan' : null,
    })),
    sameRadical: [{ character: '林', reading: 'リン', meaning: 'grove', grade: 1 }],
    sameRadicalCount: 647,
    containedIn: [],
    containedInCount: 0,
  };

  async function openOnHonto() {
    peekWord.mockReturnValue({ candidates: [candidate('本当')], reason: null, nameOnly: false });
    peekKanji.mockReturnValue({ card: HON });
    const wrapper = render([token('本当')]);
    await clickableTokens(wrapper)[0]!.trigger('click');
    await nextTick();
    return wrapper;
  }

  const chips = () => [...document.querySelectorAll<HTMLButtonElement>('.token-tooltip__kanji-link')];
  const head = () => document.querySelector('.token-tooltip__word')?.textContent?.trim();

  test('each kanji gets a chip, and none of them leaves the site', async () => {
    await openOnHonto();

    expect(chips().map((chip) => chip.textContent)).toEqual(['本', '当']);
    expect(document.querySelector('.token-tooltip__kanji a')).toBeNull();
  });

  test('a chip opens that kanji inside the card, and back returns to the word', async () => {
    await openOnHonto();

    chips()[0]!.click();
    await nextTick();
    await nextTick();

    expect(head()).toBe('本');
    expect(cardEl()?.textContent).toContain('book, origin');
    expect(cardEl()?.textContent).toContain('日本');
    expect(document.querySelectorAll('.kanji-strokes__ink path')).toHaveLength(5);
    expect(peekKanji).toHaveBeenCalledWith('本', 'en');

    document.querySelector<HTMLButtonElement>('[data-testid="word-back"]')!.click();
    await nextTick();
    await nextTick();

    expect(head()).toBe('本当');
    expect(document.querySelector('.kanji-view')).toBeNull();
  });

  test('a part with a card of its own opens too; a stroke shape does not', async () => {
    await openOnHonto();
    chips()[0]!.click();
    await nextTick();
    await nextTick();

    const parts = [...document.querySelectorAll('.kanji-view__part')];
    expect(parts.map((part) => [part.textContent, part.tagName])).toEqual([
      ['木tree', 'BUTTON'],
      ['ノ', 'SPAN'],
    ]);

    (parts[0] as HTMLButtonElement).click();
    await nextTick();
    await nextTick();
    expect(peekKanji).toHaveBeenLastCalledWith('木', 'en');
  });

  async function openHon() {
    const wrapper = await openOnHonto();
    chips()[0]!.click();
    await nextTick();
    await nextTick();
    return wrapper;
  }

  test('each reading lists the words it is heard in, and one with none is marked rare', async () => {
    await openHon();

    const readings = [...document.querySelectorAll('[data-testid="kanji-reading"]')];
    expect(readings.map((reading) => reading.textContent)).toEqual(['ホン', 'もと']);
    expect(readings[1]!.classList.contains('is-rare')).toBe(true);
    // The on/kun label is written once per group.
    expect(
      [...document.querySelectorAll('.kanji-view__readings .kanji-view__label')].map((l) => l.textContent),
    ).toEqual(['tokenTooltip.kanjiOn', 'tokenTooltip.kanjiKun']);

    peekWord.mockReturnValue({ candidates: [candidate('本当')], reason: null, nameOnly: false });
    const example = document.querySelector<HTMLButtonElement>('.kanji-view__example')!;
    // With ruby over each kanji, like the headword of a word card.
    expect([...example.querySelectorAll('rt')].map((rt) => rt.textContent)).toEqual(['ほん', 'とう']);
    expect(example.getAttribute('aria-label')).toBe('本当 (ほんとう)');
    example.click();
    await nextTick();
    await nextTick();
    expect(head()).toBe('本当');
  });

  test('the radical and the kanji filed under it open in the card', async () => {
    await openHon();

    expect(document.querySelector('[data-testid="kanji-radical"]')?.textContent).toContain('tree, wood');
    document.querySelector<HTMLButtonElement>('[data-testid="kanji-radical"] button')!.click();
    await nextTick();
    expect(peekKanji).toHaveBeenLastCalledWith('木', 'en');

    document.querySelector<HTMLButtonElement>('[data-testid="word-back"]')!.click();
    await nextTick();
    await nextTick();
    document.querySelector<HTMLButtonElement>('[data-testid="kanji-same-radical"] button')!.click();
    await nextTick();
    expect(peekKanji).toHaveBeenLastCalledWith('林', 'en');
  });

  test('the word list shows six and expands to all', async () => {
    await openHon();
    const words = () => document.querySelectorAll('[data-testid="kanji-word"]').length;

    expect(words()).toBe(6);
    document.querySelector<HTMLButtonElement>('[data-testid="kanji-more-words"]')!.click();
    await nextTick();
    expect(words()).toBe(10);
  });

  test('the kanji page opens from the footer, and from the "+N" at the end of a related list', async () => {
    await openHon();
    routerPush.mockClear();

    document.querySelector<HTMLButtonElement>('[data-testid="kanji-page"]')!.click();
    await nextTick();
    expect(routerPush).toHaveBeenLastCalledWith(`/kanji/${encodeURIComponent('本')}`);
    expect(cardEl()).toBeNull();

    await openHon();
    const more = document.querySelector<HTMLButtonElement>('[data-testid="kanji-related-more"]')!;
    expect(more.textContent).toBe('+646');
    more.click();
    await nextTick();
    expect(routerPush).toHaveBeenLastCalledWith(`/kanji/${encodeURIComponent('本')}`);
  });

  test('stroke numbers come with the strokes', async () => {
    await openHon();

    expect(document.querySelectorAll('.kanji-strokes__numbers text')).toHaveLength(5);
  });

  test('its sentences link searches inside words for the kanji', async () => {
    const wrapper = await openOnHonto();
    chips()[0]!.click();
    await nextTick();
    await nextTick();

    document.querySelector<HTMLButtonElement>('[data-testid="kanji-sentences"]')!.click();
    await nextTick();

    expect(wrapper.emitted('token-click')).toEqual([['本', { contains: true }]]);
  });

  test('a word from its list opens in the card', async () => {
    await openOnHonto();
    chips()[0]!.click();
    await nextTick();
    await nextTick();
    peekWord.mockReturnValue({ candidates: [candidate('日本')], reason: null, nameOnly: false });

    document.querySelector<HTMLButtonElement>('[data-testid="kanji-word"]')!.click();
    await nextTick();
    await nextTick();

    expect(head()).toBe('日本');
    expect(document.querySelector('.kanji-view')).toBeNull();
  });
});

describe('speculative word lookups', () => {
  test('skips a passing pointer and cancels the timer on unmount', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = render([token('猫')]);
      const el = clickableTokens(wrapper)[0]!;
      await el.trigger('mouseenter');
      await vi.advanceTimersByTimeAsync(25);
      await el.trigger('mouseleave');
      await vi.advanceTimersByTimeAsync(150);
      expect(fetchWord).not.toHaveBeenCalled();
      await el.trigger('mouseenter');
      await vi.advanceTimersByTimeAsync(80);
      expect(fetchWord).toHaveBeenCalledTimes(1);
      await el.trigger('mouseenter');
      wrapper.unmount();
      mounted.pop();
      await vi.advanceTimersByTimeAsync(150);
      expect(fetchWord).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a scrolling touch can cancel before requesting a word', async () => {
    vi.useFakeTimers();
    try {
      const el = clickableTokens(render([token('猫')]))[0]!;
      const press = () => el.trigger('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0 });
      await press();
      await vi.advanceTimersByTimeAsync(20);
      await el.trigger('pointercancel');
      await vi.advanceTimersByTimeAsync(100);
      expect(fetchWord).not.toHaveBeenCalled();
      await press();
      await vi.advanceTimersByTimeAsync(55);
      expect(fetchWord).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('all dictionary sources appear together on the first render', async () => {
    const entries = Array.from({ length: 10 }, (_, index) => ({
      dictionary: 'dict-' + index,
      dictionaryName: 'Dictionary ' + index,
      senses: [{ definitions: [{ lang: 'en', text: 'meaning ' + index }] }],
    }));
    peekWord.mockReturnValue({ candidates: [candidate('猫', 'noun', { entries })] });
    await clickableTokens(render([token('猫')]))[0]!.trigger('click');
    expect(cardEl()?.querySelectorAll('.token-tooltip__source-row')).toHaveLength(10);
    expect(cardEl()?.textContent).toContain('meaning 9');
    expect(fetchWord).not.toHaveBeenCalled();
  });
});

describe('remote sentence prediction', () => {
  const segment = { segment: { textJa: { content: '猫と犬' } } };
  test('a passing cursor does nothing, a resting one warms content words, playback and clicks also trigger it', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = render([token('猫'), token('と', { kind: 'function' }), token('犬')], segment);
      const root = wrapper.get('.token-text');
      await root.trigger('pointerenter', { pointerType: 'mouse' });
      await vi.advanceTimersByTimeAsync(100);
      await root.trigger('pointerleave');
      await vi.advanceTimersByTimeAsync(100);
      expect(prefetchSentence).not.toHaveBeenCalled();
      await root.trigger('pointerenter', { pointerType: 'mouse' });
      await vi.advanceTimersByTimeAsync(155);
      expect(prefetchSentence.mock.calls[0]![0].map((word: { lemma: string }) => word.lemma)).toEqual(['猫', '犬']);
      await wrapper.setProps({ playing: true });
      await clickableTokens(wrapper)[0]!.trigger('click');
      expect(prefetchSentence).toHaveBeenCalledTimes(3);
      const signal = prefetchSentence.mock.calls[0]![2];
      wrapper.unmount();
      mounted.pop();
      expect(signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  test('never sends surrounding text for local or opted-out content', async () => {
    for (const result of [undefined, segment]) {
      const wrapper = render([token('猫'), token('犬')], result);
      await wrapper.setProps({ disablePrefetch: Boolean(result), playing: true });
      await clickableTokens(wrapper)[0]!.trigger('click');
    }
    expect(prefetchSentence).not.toHaveBeenCalled();
  });
});
