// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { CARD_HEALTH_EXAMPLE_BATCH_SIZE as batchSize } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import CardHealthChecks from './CardHealthChecks.vue';

const executeAction = vi.fn();
const renderedCards = vi.fn();
const previewModel = vi.fn(() => 'Lapis');
const retrieveMediaDataUrl = vi.fn(async () => 'data:image/jpeg;base64,AAAA');
vi.mock('~/stores/anki', () => ({
  ankiStore: () => ({
    activeProfile: {
      id: 'one',
      serverAddress: 'http://localhost:8765',
      model: 'Lapis',
      key: 'Word',
      fields: [
        { key: 'Word', value: '{word}' },
        { key: 'Sentence', value: '{sentence-jp}' },
        { key: 'Picture', value: '{image}' },
        { key: 'Audio', value: '{word-audio}' },
      ],
    },
    executeAction,
    getNoteSnapshot: async (noteId: number) => ({
      noteId,
      renderedCards: renderedCards(),
      modelName: previewModel(),
      tags: [],
      fields: {
        Word: '鼓動',
        Sentence: '心臓の鼓動が聞こえる。',
        Picture: '<img src="local.jpg">',
      },
    }),
    retrieveMediaDataUrl,
  }),
}));
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('useLocalePath', () => (v: string) => v);
const request = vi.fn();
vi.stubGlobal('$fetch', request);
// `request` stands for the sentence endpoint only; the vocabulary sets have their own tests.
const loadVocabulary = vi.hoisted(() =>
  vi.fn(
    async (): Promise<import('~/utils/cardHealthVocabulary').CardHealthVocabulary> => ({ analysis: 'v1', sets: null }),
  ),
);
vi.mock('~/utils/cardHealthVocabulary', async (original) => ({
  ...(await original<typeof import('~/utils/cardHealthVocabulary')>()),
  loadCardHealthVocabulary: loadVocabulary,
}));

function render(view = 'cards', preference: 'manual' | 'default' = 'manual') {
  localStorage.clear();
  if (preference === 'manual') {
    localStorage.setItem(
      'nd:health:1:["1","one","Lapis"]:difficulty:http://localhost:8765',
      JSON.stringify({ automatic: false }),
    );
  }
  vi.clearAllMocks();
  executeAction.mockImplementation(async (action: string) => {
    if (action === 'getMediaFilesNames') return { result: null, error: 'Unavailable' };
    if (action === 'multi')
      return {
        result: [{ Basic: { Front: '{{Word}}', Back: '{{FrontSide}}<br>{{Sentence}}{{Picture}}' } }, { css: '' }],
      };
    if (action === 'findNotes') return { result: [101] };
    return {
      result: [
        {
          noteId: 101,
          modelName: 'Lapis',
          fields: {
            Word: { value: '鼓動' },
            Sentence: { value: '心臓の鼓動が聞こえる。' },
            Picture: { value: '<br>' },
            Audio: { value: '[sound:file.mp3]' },
          },
        },
      ],
    };
  });
  return mount(CardHealthChecks, {
    props: { account: '1', canCheckDifficulty: true, decks: 'deck:Mining', known: 10, mobile: false, view },
    global: {
      stubs: {
        UiBaseIcon: true,
        NuxtLink: true,
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        // The /search-style menu, reduced to a native select: these tests are about the values, not the menu.
        UiSelectMenu: {
          props: ['modelValue', 'options', 'testId'],
          emits: ['update:modelValue'],
          template:
            '<select :data-testid="testId" :value="String(modelValue)" @change="$emit(\'update:modelValue\', options[$event.target.selectedIndex].value)"><option v-for="o in options" :key="String(o.value)" :value="String(o.value)">{{ o.label }}</option></select>',
        },
      },
    },
  });
}

test('checks the configured scope locally and opens a flagged note by id', async () => {
  const page = render();
  await flushPromises();
  expect(executeAction).toHaveBeenCalledWith('findNotes', { query: '(deck:Mining) "note:Lapis"' }, expect.anything());
  expect(request).not.toHaveBeenCalled();
  expect(page.text()).toContain('cardHealth.unavailable');
  expect(page.text()).not.toContain('deck:Mining');
  expect(page.text()).not.toContain('Lapis');
  expect(page.find('[data-testid=scan]').exists()).toBe(false);
  expect(page.text()).not.toContain('cardHealth.sentenceAudio');
  expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(1);
  const sentence = page.get('[data-note="101"] [data-testid=row-sentence]');
  expect(sentence.get('.underline').text()).toBe('鼓動');
  expect(sentence.text()).toContain('心臓の鼓動が聞こえる。');
  await page.get('[data-note="101"]').trigger('click');
  await flushPromises();
  expect(page.get('[data-note="101"]').text()).toContain('cardHealth.image');
  expect(page.get('[data-testid="health-preview"]').text()).toContain('cardHealth.image');
  expect(page.get('iframe').attributes('sandbox')).toBe('');
  expect(page.get('iframe').attributes('srcdoc')).toContain('心臓の鼓動が聞こえる。');
  await page
    .findAll('button')
    .find((b) => b.text().includes('accountSettings.anki.cardFront'))!
    .trigger('click');
  expect(page.get('iframe').attributes('srcdoc')).toContain('鼓動');
  expect(page.get('iframe').attributes('srcdoc')).not.toContain('心臓の鼓動が聞こえる。');
  expect(page.text()).toContain('鼓動');
  await page
    .findAll('button')
    .find((b) => b.text().includes('mining.leeches.openInAnki'))!
    .trigger('click');
  expect(page.emitted('open')).toEqual([[101]]);
  page.unmount();
});

test('automatic checks default to on per profile and reuse unchanged examples', async () => {
  const page = render('settings', 'default');
  expect(page.text()).toContain('cardHealth.privacy');
  expect(page.get<HTMLSelectElement>('[data-testid=difficulty-threshold]').element.value).toBe('3');
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce({ results: [{ present: true, unknown: ['心臓', '聞こえる', '音'] }] });
  expect(page.get('[data-testid=auto-difficulty]').attributes('aria-checked')).toBe('true');
  await flushPromises();
  expect(page.emitted('showIssues')).toBeUndefined();
  expect(request.mock.calls[0]?.[1].body).toEqual({ examples: [{ word: '鼓動', sentence: '心臓の鼓動が聞こえる。' }] });
  await page.setProps({ view: 'difficult' });
  expect(page.get('[data-note="101"]').text()).toContain('+3 · 心臓、聞こえる、音');
  await page.setProps({ refresh: 1 });
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(1);
  await page.setProps({ view: 'settings' });
  await page.get('[data-testid=difficulty-threshold]').setValue('4');
  expect(page.emitted('difficult')?.at(-1)).toEqual([0]);
  await page.setProps({ account: 'another', offline: true });
  await flushPromises();
  expect(page.get('[data-testid=auto-difficulty]').attributes('aria-checked')).toBe('true');
  expect(page.get<HTMLSelectElement>('[data-testid=difficulty-threshold]').element.value).toBe('3');
  await page.setProps({ account: '1', offline: true });
  expect(page.get('[data-testid=auto-difficulty]').attributes('aria-checked')).toBe('true');
  expect(page.get<HTMLSelectElement>('[data-testid=difficulty-threshold]').element.value).toBe('4');
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce({ results: [{ present: true, unknown: ['心臓', '聞こえる', '音'] }] });
  await page.setProps({ offline: false });
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(2);
  await page.get('[data-testid=auto-difficulty]').trigger('click');
  await page.setProps({ account: 'another', offline: true });
  await page.setProps({ account: '1' });
  expect(page.get('[data-testid=auto-difficulty]').attributes('aria-checked')).toBe('false');
  await page.setProps({ refresh: 2, vocabularyRevision: 2, view: 'cards', offline: false });
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(2);
  page.unmount();
});

test('automatic scans send only changed examples and respect cancellation without changing preferences', async () => {
  const page = render('settings');
  const result = { present: true, unknown: ['犬', '猫', '鳥'] };
  request.mockResolvedValueOnce({ results: [result] });
  await page.get('[data-testid=auto-difficulty]').trigger('click');
  await flushPromises();
  executeAction.mockImplementation(async (action: string) => {
    if (action === 'findNotes') return { result: [101, 102] };
    if (action === 'getMediaFilesNames') return { result: [] };
    return {
      result: [101, 102].map((noteId) => ({
        noteId,
        modelName: 'Lapis',
        fields: {
          Word: { value: '鼓動' },
          Sentence: { value: noteId === 101 ? '心臓の鼓動が聞こえる。' : '鼓動を感じる。' },
        },
      })),
    };
  });
  request.mockImplementationOnce(() => new Promise(() => {}));
  await page.setProps({ view: 'difficult', refresh: 1 });
  await flushPromises();
  expect(request.mock.calls[1]?.[1].body.examples).toEqual([{ word: '鼓動', sentence: '鼓動を感じる。' }]);
  await page.get('[data-testid=sentence-results] button').trigger('click');
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(2);
  await page.setProps({ view: 'settings' });
  expect(page.get('[data-testid=auto-difficulty]').attributes('aria-checked')).toBe('true');
  page.unmount();
});

test('distinguishes an unrun difficulty check from zero matches and retains the filter', async () => {
  const page = render('settings');
  expect(page.find('[data-testid=difficulty-settings]').exists()).toBe(true);
  await page.setProps({ view: 'difficult' });
  await flushPromises();
  expect(page.emitted('difficult')?.at(-1)).toEqual([null]);
  expect(request).not.toHaveBeenCalled();
  expect(page.text()).toContain('cardHealth.privacy');
  request.mockResolvedValueOnce({ results: [{ present: true, unknown: ['心臓'] }] });
  await page.get('[data-testid=check-sentences]').trigger('click');
  await flushPromises();
  expect(page.emitted('difficult')?.at(-1)).toEqual([0]);
  expect(page.get('[data-testid=sentence-results]').text()).toContain('cardHealth.sentenceResults');
  expect(page.find('[data-testid=leeches-list]').exists()).toBe(false);
  await page.setProps({ view: 'issues' });
  expect(page.find('[data-note="101"]').exists()).toBe(true);
  page.unmount();
});

test.each([
  [503, 'cardHealth.analysisFailed'],
  [429, 'errors.rateLimited'],
  [422, 'cardHealth.needVocabulary'],
  [undefined, 'cardHealth.analysisFailed'],
] as const)(
  'a failed check (%s) explains the error and can be retried in Difficult sentences',
  async (status, message) => {
    const page = render('settings');
    await page.setProps({ view: 'difficult' });
    await flushPromises();
    request.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status }));
    await page.get('[data-testid=check-sentences]').trigger('click');
    await flushPromises();
    await page.setProps({ view: 'difficult' });
    expect(page.emitted('difficult')?.at(-1)).toEqual([null]);
    expect(page.get('[data-testid=sentence-results] [role=alert]').text()).toBe(message);
    expect(page.get('[data-testid=check-sentences]').text()).toBe('searchErrors.retry');
    expect(page.text()).toContain('cardHealth.unchecked');
    request.mockResolvedValueOnce({ results: [{ present: true, unknown: ['心臓', '聞こえる', '音'] }] });
    await page.get('[data-testid=check-sentences]').trigger('click');
    await flushPromises();
    expect(page.emitted('difficult')?.at(-1)).toEqual([1]);
    expect(page.find('[data-testid=sentence-results] [role=alert]').exists()).toBe(false);
    expect(page.get('[data-note="101"]').text()).toContain('心臓、聞こえる');
    await page.setProps({ vocabularyRevision: 2 });
    await flushPromises();
    expect(page.emitted('difficult')?.at(-1)).toEqual([null]);
    expect(request).toHaveBeenCalledTimes(2);
    page.unmount();
  },
);

test('keeps completed batches and retries only unverified or changed sentences', async () => {
  const page = render('settings');
  const ids = Array.from({ length: batchSize + 1 }, (_, i) => i + 1);
  let edited = false;
  executeAction.mockImplementation(async (action: string, params: { notes: number[] }) => {
    if (action === 'findNotes') return { result: ids };
    if (action === 'getMediaFilesNames') return { result: [] };
    if (action === 'notesInfo')
      return {
        result: params.notes.map((noteId) => ({
          noteId,
          modelName: 'Lapis',
          fields: {
            Word: { value: '語' + noteId },
            Sentence: { value: edited && noteId === 3 ? '語3の新しい例文' : '語' + noteId + 'の例文' },
          },
        })),
      };
    return { result: [] };
  });
  await page.setProps({ view: 'difficult' });
  await flushPromises();
  const match = { present: true, unknown: ['心臓', '聞こえる', '音'] };
  request.mockResolvedValueOnce({ results: Array(batchSize).fill(match) }).mockRejectedValueOnce(new Error('timeout'));
  await page.get('[data-testid=check-sentences]').trigger('click');
  await flushPromises();
  await page.setProps({ view: 'difficult' });
  expect(page.emitted('difficult')?.at(-1)).toEqual([batchSize]);
  expect(page.text()).toContain('cardHealth.unchecked');
  edited = true;
  await page.setProps({ refresh: 1 });
  await flushPromises();
  expect(page.emitted('difficult')?.at(-1)).toEqual([batchSize - 1]);
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce({ results: [match, match] });
  await page.get('[data-testid=check-sentences]').trigger('click');
  await flushPromises();
  expect(request.mock.calls[2]?.[1].body.examples).toEqual([
    { word: '語3', sentence: '語3の新しい例文' },
    { word: '語' + (batchSize + 1), sentence: '語' + (batchSize + 1) + 'の例文' },
  ]);
  expect(page.emitted('difficult')?.at(-1)).toEqual([batchSize + 1]);
  expect(page.text()).not.toContain('cardHealth.unchecked');
  page.unmount();
});

test('runs directly from the difficulty tab only on request and filters locally', async () => {
  const page = render('difficult');
  await flushPromises();
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce({ results: [{ present: true, unknown: ['心臓', '聞こえる', '音'] }] });
  await page.get('[data-testid=check-sentences]').trigger('click');
  await flushPromises();
  expect(page.get('[data-note="101"]').text()).toContain('心臓、聞こえる');
  expect(page.find('[data-testid=sentence-results] select').exists()).toBe(false);
  await page.setProps({ view: 'settings' });
  await page.get('[data-testid=difficulty-threshold]').setValue('4');
  await page.setProps({ view: 'difficult' });
  expect(page.find('[data-testid=leeches-list]').exists()).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
  // Cleanup offers difficult sentences as one more filter.
  await page.setProps({ view: 'issues' });
  await page.get('[data-testid=issue-difficult]').trigger('click');
  expect(page.find('[data-testid=sentence-results]').exists()).toBe(true);
  page.unmount();
});

test('groups issues per note, filters duplicates and loads media for the selected note', async () => {
  const page = render('settings');
  const base = executeAction.getMockImplementation()!;
  executeAction.mockImplementation(async (action: string, params: object) => {
    if (action === 'findNotes') return { result: [101, 102] };
    if (action === 'notesInfo')
      return {
        result: [101, 102].map((noteId) => ({
          noteId,
          modelName: 'Lapis',
          fields: {
            Word: { value: '鼓動' },
            Sentence: { value: noteId === 102 ? '特別な例文' : '' },
            Picture: { value: noteId === 102 ? '<img src="local.jpg">' : '' },
            Audio: { value: '' },
          },
        })),
      };
    return base(action, params);
  });
  await page.setProps({ view: 'cards' });
  await flushPromises();
  expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(2);
  expect(page.emitted('issues')).toEqual([[2]]);
  expect(page.find('[data-testid=issue-breakdown]').exists()).toBe(false);
  await page.setProps({ view: 'issues' });
  expect(page.get('[data-testid=issue-image]').text()).toContain('1');
  expect(page.get('[data-testid=issue-duplicates]').text()).toContain('2');
  await page.get('[data-testid=issue-image]').trigger('click');
  expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(1);
  expect(page.find('[data-note="101"]').exists()).toBe(true);
  expect(page.get('[data-note="101"] [data-testid=row-meta]').text()).toContain('cardHealth.image');
  const status = page.get('[data-note="101"] [data-testid=status-details]');
  expect(status.text()).not.toContain('cardHealth.wordAudio');
  expect(status.text()).toMatch(/\+\d+/);
  await status.trigger('click');
  expect(page.get('[data-testid=all-statuses]').text()).toContain('cardHealth.wordAudio');
  await page.get('[data-testid=filter-issue-wordAudio]').trigger('click');
  await flushPromises();
  expect(page.emitted('showIssues')?.at(-1)).toEqual(['issues']);

  expect(page.find('[data-testid=health-preview]').exists()).toBe(false);
  expect(page.get('[data-testid=issue-wordAudio]').attributes('aria-pressed')).toBe('true');
  await page.get('[data-testid=issue-all]').trigger('click');
  expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(2);
  await page.get('[data-testid=issue-duplicates]').trigger('click');
  expect(page.get('[data-note="101"] [data-testid=row-meta]').text()).toContain('cardHealth.duplicates');
  expect(page.get('[data-testid=issue-duplicates]').attributes('aria-pressed')).toBe('true');
  await flushPromises();
  expect(retrieveMediaDataUrl).toHaveBeenCalledTimes(1);
  await page.get('input[type=search]').setValue('特別');
  expect(page.findAll('[data-testid=leeches-list] > li[data-note]')).toHaveLength(1);
  await page.get('[data-note="102"]').trigger('click');
  await flushPromises();
  expect(page.get('iframe').attributes('srcdoc')).toContain('data:image/jpeg;base64,AAAA');
  await page
    .findAll('button')
    .find((b) => b.text().includes('mining.leeches.openInAnki'))!
    .trigger('click');
  expect(page.emitted('open')).toEqual([[102]]);
  page.unmount();
});

test('reads lapses only for visible notes and distinguishes zero from unavailable history', async () => {
  const page = render('settings');
  const ids = Array.from({ length: 21 }, (_, i) => i + 1);
  const cardBatches: number[][] = [];
  executeAction.mockImplementation(async (action: string, params: { notes: number[]; cards: number[] }) => {
    if (action === 'findNotes') return { result: ids };
    if (action === 'notesInfo')
      return {
        result: params.notes.map((noteId) => ({
          noteId,
          modelName: 'Lapis',
          fields: { Word: { value: '語' + noteId } },
          cards: [noteId],
        })),
      };
    if (action === 'cardsInfo') {
      cardBatches.push(params.cards);
      return {
        result: params.cards.map((note) => ({
          note,
          cardId: note,
          lapses: note === 2 ? undefined : note - 1,
        })),
      };
    }
    return { result: [] };
  });
  await page.setProps({ view: 'cards' });
  await flushPromises();
  expect(cardBatches).toEqual([ids.slice(0, 20)]);
  expect(page.get('[data-note="1"]').attributes('data-lapses')).toBe('0');
  expect(page.get('[data-note="2"]').attributes('data-lapses')).toBe('');
  await page.get('button[aria-label="mining.leeches.next"]').trigger('click');
  await flushPromises();
  expect(cardBatches[1]).toEqual([21]);
  expect(page.get('[data-note="21"]').attributes('data-lapses')).toBe('20');
  await page.get('button[aria-label="mining.leeches.prevWord"]').trigger('click');
  await flushPromises();
  expect(cardBatches).toHaveLength(2);
  expect(page.get('[data-note="1"]').attributes('data-lapses')).toBe('0');
  page.unmount();
});

test('opens Issues directly and shows a confirmed empty result only after the local scan', async () => {
  const page = render('settings');
  const base = executeAction.getMockImplementation()!;
  executeAction.mockImplementation(async (action: string, params: object) => {
    if (action === 'getMediaFilesNames') return { result: ['picture.jpg', 'file.mp3'] };
    if (action === 'notesInfo')
      return {
        result: [
          {
            noteId: 101,
            modelName: 'Lapis',
            fields: {
              Word: { value: '鼓動' },
              Sentence: { value: '心臓の鼓動が聞こえる。' },
              Picture: { value: '<img src="picture.jpg">' },
              Audio: { value: '[sound:file.mp3]' },
            },
          },
        ],
      };
    return base(action, params);
  });
  await page.setProps({ view: 'issues' });
  await flushPromises();
  expect(page.emitted('issues')).toEqual([[0]]);
  expect(page.emitted('total')).toEqual([[1]]);
  expect(page.text()).toContain('cardHealth.noIssues');
  expect(page.find('[data-testid=leeches-list]').exists()).toBe(false);
  await page.setProps({ view: 'cards' });
  expect(page.find('[data-note="101"]').exists()).toBe(true);
  expect(executeAction.mock.calls.filter(([action]) => action === 'findNotes')).toHaveLength(1);
  expect(request).not.toHaveBeenCalled();
  page.unmount();
});

test('automatic scans reuse recent snapshots and fetch stale fields again on refresh', async () => {
  const page = render('settings');
  await page.setProps({
    view: 'issues',
    snapshotTime: Date.now(),
    reviews: [{ id: 101, status: 'leeches', word: '鼓動', lapses: 9 }],
    snapshots: {
      101: {
        noteId: 101,
        modelName: 'Lapis',
        fields: { Word: '鼓動', Sentence: '最近の例文', Picture: '' },
        cards: [1],
        suspendedCardIds: [],
        tags: ['leech'],
      },
    },
  });
  await flushPromises();
  expect(page.get('[data-note="101"]').text()).toContain('最近の例文');
  expect(executeAction.mock.calls.some(([action]) => action === 'notesInfo')).toBe(false);
  await page.setProps({ view: 'cards', snapshotTime: 0, refresh: 1 });
  await flushPromises();
  expect(executeAction).toHaveBeenCalledWith('notesInfo', { notes: [101] }, expect.anything());
  expect(page.get('[data-note="101"]').text()).toContain('心臓の鼓動が聞こえる。');
  page.unmount();
});

test('settings respect the profile mappings without a second field picker', () => {
  const page = render('settings');
  expect(page.text()).not.toContain('cardHealth.integrity');
  expect(page.text()).not.toContain('cardHealth.required');
  expect(page.text()).not.toContain('cardHealth.sentenceAudio');
  expect(page.find('input[type=checkbox]').exists()).toBe(false);
  expect(page.text()).toContain('cardHealth.wordAudio');
  expect(page.text()).toContain('cardHealth.duplicates');
  expect(page.text()).toContain('cardHealth.missing');
  expect(page.find('[data-testid=check-sentences]').exists()).toBe(false);
  page.unmount();
});

test('keeps free checks available alongside the Plus difficulty setting', async () => {
  const page = render('settings', 'default');
  await page.setProps({ canCheckDifficulty: false });
  await flushPromises();
  expect(page.find('[data-testid=difficulty-plus]').exists()).toBe(true);
  const switches = page.findAll('[role=switch]').map((b) => b.text());
  expect(switches.some((label) => label.includes('cardHealth.difficult'))).toBe(false);
  expect(switches.some((label) => label.includes('cardHealth.offTarget'))).toBe(true);
  expect(request).not.toHaveBeenCalled();
  page.unmount();
});

test('uses the actual cards and ordinals returned by Anki without reinterpreting rendered fields', async () => {
  const page = render();
  await flushPromises();
  previewModel.mockReturnValueOnce('Other model');
  renderedCards.mockReturnValueOnce([
    {
      cardId: 42,
      ord: 1,
      question: 'Native {{Word}}',
      answer:
        '<style>.card2{color:red}</style><strong>Native answer</strong><img src="detail%20pic.png">[anki:play:a:0]' +
        '<div id="sentence_field"><a class="hint">SentenceFurigana</a><div class="hint" style="display:none">例文</div></div>' +
        '<script>displayHintedSentence();</script>' +
        '<svg><path d="M0 0" onclick="bad()"/></svg><script>bad()</script><img src="../private.jpg">',
      css: '.card2{color:red}',
    },
    { cardId: 43, ord: 4, question: 'Fifth question', answer: 'Fifth answer' },
  ]);
  await page.get('[data-note="101"]').trigger('click');
  await flushPromises();
  const panel = page.get('[data-testid="health-preview"]');
  const html = () => panel.get('iframe').attributes('srcdoc') ?? '';
  expect(panel.text()).toContain('Other model');
  expect(executeAction).toHaveBeenCalledWith(
    'multi',
    expect.objectContaining({
      actions: expect.arrayContaining([expect.objectContaining({ params: { modelName: 'Other model' } })]),
    }),
    expect.anything(),
  );
  expect(html()).toContain('Native answer');
  expect(html()).toContain('例文');
  expect(html()).not.toContain('SentenceFurigana');
  expect(html()).not.toContain('displayHintedSentence');
  expect(html()).toContain('card card2');
  expect(html().match(/color:red/g)).toHaveLength(1);
  expect(html()).toContain('data:image/jpeg;base64,AAAA');
  expect(html()).toContain('replay-button soundLink');
  expect(html()).toContain('M0 0');
  expect(html()).not.toContain('bad()');
  expect(html()).not.toContain('../private');
  expect(retrieveMediaDataUrl).toHaveBeenCalledWith('detail pic.png', expect.anything());
  await panel.get('button[aria-pressed="false"]').trigger('click');
  expect(html()).toContain('Native {{Word}}');
  await panel.get('select').setValue('1');
  expect(html()).toContain('Fifth question');
  expect(html()).toContain('card card5');
  expect(request).not.toHaveBeenCalled();
});

test('editing a single note updates its difficulty without another collection scan', async () => {
  const page = render('difficult', 'default');
  request.mockResolvedValueOnce({ results: [{ present: true, unknown: ['一', '二', '三'] }] });
  await flushPromises();
  expect(page.emitted('difficult')?.at(-1)).toEqual([1]);
  executeAction.mockClear();
  request.mockResolvedValueOnce({ results: [{ present: true, unknown: [] }] });
  const changedNote = {
    noteId: 101,
    modelName: 'Lapis',
    cards: [1],
    suspendedCardIds: [],
    tags: [],
    fields: { Word: '鼓動', Sentence: '鼓動を感じる。' },
  };
  await page.setProps({ changedNote });
  await flushPromises();
  expect(request.mock.calls[1]?.[1].body.examples).toEqual([{ word: '鼓動', sentence: '鼓動を感じる。' }]);
  expect(page.emitted('difficult')?.at(-1)).toEqual([0]);
  await page.setProps({ changedNote: { ...changedNote } });
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(2);
  expect(executeAction.mock.calls.some(([action]) => action === 'findNotes')).toBe(false);
  page.unmount();
});

test('reads a synced report on mobile and reuses matching analyses on a new computer until the vocabulary changes', async () => {
  request.mockResolvedValue({ results: [{ present: true, unknown: ['a', 'b', 'c'] }] });
  const desktop = render('settings');
  await desktop.setProps({ vocabularyRevision: 8, view: 'difficult' });
  await flushPromises();
  await desktop.get('[data-testid=check-sentences]').trigger('click');
  await flushPromises();
  const report = desktop.emitted('report')!.at(-1)![0] as import('~/utils/cardHealthSync').HealthReport;
  expect(report.rows[0]).toMatchObject({ present: true, word: '鼓動', unknown: ['a', 'b', 'c'] });
  expect(report.rows[0]).not.toHaveProperty('wordAudio');
  desktop.unmount();
  const mobile = render('settings');
  await mobile.setProps({
    accountReport: report,
    mobile: true,
    offline: true,
    vocabularyRevision: 8,
    view: 'difficult',
  });
  await flushPromises();
  expect(mobile.text()).toContain('心臓の鼓動が聞こえる。');
  expect(executeAction).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  mobile.unmount();
  const second = render('settings');
  await second.setProps({ accountReport: report, vocabularyRevision: 8, view: 'difficult' });
  await flushPromises();
  expect(request).not.toHaveBeenCalled();
  expect(second.text()).toContain('鼓動');
  await second.setProps({ vocabularyRevision: 9 });
  await flushPromises();
  await flushPromises();
  await second.get('[data-testid=check-sentences]').trigger('click');
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(1);
  second.unmount();
});

test('a vocabulary change recounts unknown words from the analyses without sending a sentence again', async () => {
  const sets = (revision: number, known: number[]) => ({
    analysis: 'v1',
    sets: { revision, known: new Set(known), ignored: new Set<number>() },
  });
  loadVocabulary.mockResolvedValue(sets(1, []));
  request.mockResolvedValueOnce({
    analysis: 'v1',
    results: [
      {
        present: true,
        unknown: ['心臓', '聞こえる', '音'],
        tokens: [
          [1, '心臓'],
          [2, '聞こえる'],
          [3, '音'],
        ],
      },
    ],
  });
  const page = render('difficult', 'default');
  await page.setProps({ vocabularyRevision: 1 });
  await flushPromises();
  expect(page.emitted('difficult')?.at(-1)).toEqual([1]);
  loadVocabulary.mockResolvedValue(sets(2, [1, 2, 3]));
  await page.setProps({ vocabularyRevision: 2 });
  await flushPromises();
  expect(page.emitted('difficult')?.at(-1)).toEqual([0]);
  expect(request).toHaveBeenCalledTimes(1);
  loadVocabulary.mockResolvedValue({ analysis: 'v1', sets: null });
  page.unmount();
});

test('orders cards to rescue by urgency, then by lapses', async () => {
  const page = render('attention');
  await page.setProps({
    reviews: [
      { id: 201, status: 'leeches', word: '一', lapses: 30, urgency: 3 },
      { id: 202, status: 'risk', word: '二', lapses: 7, urgency: 0 },
      { id: 203, status: 'leeches', word: '三', lapses: 12, urgency: 1 },
      { id: 204, status: 'risk', word: '四', lapses: 9, urgency: 1 },
      { id: 205, status: 'leeches', word: '五', lapses: 40 },
    ],
  });
  await flushPromises();
  const order = () =>
    page.findAll('[data-testid=leeches-list] > li[data-note]').map((row) => row.attributes('data-note'));
  expect(order()).toEqual(['202', '203', '204', '201', '205']);
  // Each row says why it is listed.
  const badges = (id: number) =>
    ['row-status', 'row-due', 'row-failed'].filter((key) =>
      page.find(`[data-note="${id}"] [data-testid=${key}]`).exists(),
    );
  expect(badges(202)).toEqual(['row-status', 'row-due', 'row-failed']);
  expect(badges(203)).toEqual(['row-status', 'row-due']);
  expect(badges(201)).toEqual(['row-status']);
  await page.get('[data-testid=order-filter]').setValue('most');
  expect(order()).toEqual(['205', '201', '203', '204', '202']);
  page.unmount();
});

test('lists only due cards in the due filter and drops a rescue until it fails again', async () => {
  const page = render('due');
  const now = Date.now();
  await page.setProps({
    reviews: [
      { id: 301, status: 'leeches', word: '一', lapses: 30, urgency: 3 },
      { id: 302, status: 'risk', word: '二', lapses: 7, urgency: 0 },
      { id: 303, status: 'leeches', word: '三', lapses: 12, urgency: 1 },
      { id: 304, status: 'leeches', word: '四', lapses: 12, urgency: 1, updatedAt: now },
      {
        id: 305,
        status: 'risk',
        word: '五',
        lapses: 9,
        urgency: 1,
        updatedAt: now,
        followUp: { since: now, total: 2, passed: 1, latestFailed: true, before: [], recent: [true, false] },
      },
    ],
  });
  await flushPromises();
  const ids = () =>
    page.findAll('[data-testid=leeches-list] > li[data-note]').map((row) => row.attributes('data-note'));
  expect(ids().sort()).toEqual(['302', '303', '305']);
  expect(page.emitted('due')?.at(-1)).toEqual([3]);
  await page.setProps({ view: 'attention' });
  await flushPromises();
  expect(ids().sort()).toEqual(['301', '302', '303', '305']);
  expect(page.emitted('attention')?.at(-1)).toEqual([4]);
  page.unmount();
});
