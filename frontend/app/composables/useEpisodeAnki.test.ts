import { beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type { PrepWord } from '~/utils/episodePrep';

const anki = reactive({
  activeProfile: null as Record<string, unknown> | null,
  executeAction: vi.fn(),
  addResultToAnki: vi.fn(),
});
const user = reactive({ isLoggedIn: true });
const capture = vi.fn();

vi.mock('~/stores/anki', () => ({ ankiStore: () => anki }));
vi.mock('~/stores/auth', () => ({ userStore: () => user }));
vi.stubGlobal('useI18n', () => ({ locale: ref('es') }));
vi.stubGlobal('useTranslationVisibility', () => ({ englishMode: ref('show'), spanishMode: ref('show') }));
vi.stubGlobal('useTranslationLanguages', () => ({ dictionaryGlossLanguages: ref(['es', 'en']) }));
vi.stubGlobal('usePostHog', () => ({ capture }));
const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);

const { useEpisodeAnki } = await import('./useEpisodeAnki');

const profile = (overrides: Record<string, unknown> = {}) => ({
  deck: 'Mining',
  model: 'Lapis',
  key: 'Expression',
  fields: [{ key: 'Expression', value: '{word}' }],
  ...overrides,
});

const word = (id: number, headword: string): PrepWord => ({
  id,
  headword,
  reading: null,
  furigana: null,
  gloss: null,
  frequency: null,
  name: false,
  kana: false,
  count: 1,
  times: [0],
  segments: [`seg${id}`],
  firstEpisode: 1,
  seriesEpisodes: 1,
});

const segment = {
  publicId: 'seg',
  mediaPublicId: 'media-1',
  textJa: { content: '告白した', highlight: '', tokens: [] },
  textEn: { content: '', highlight: '', isMachineTranslated: false },
  textEs: { content: '', highlight: '', isMachineTranslated: false },
  urls: { imageUrl: '', audioUrl: '', videoUrl: '' },
} as never;
const media = { publicId: 'media-1', nameEn: 'T', nameJa: 'T', nameRomaji: 'T' } as never;

beforeEach(() => {
  vi.clearAllMocks();
  user.isLoggedIn = true;
  anki.activeProfile = profile();
  anki.executeAction.mockResolvedValue({ result: [] });
  anki.addResultToAnki.mockResolvedValue(true);
  fetchMock.mockResolvedValue({ entry: null, others: [] });
});

describe('what keeps sending from working', () => {
  test('signed out, unconfigured, no key, or a key field a new note cannot be found by', () => {
    const { block } = useEpisodeAnki();
    expect(block.value).toBeNull();
    anki.activeProfile = profile({ fields: [{ key: 'Expression', value: '{sentence}' }] });
    expect(block.value).toBe('no-create');
    anki.activeProfile = profile({ key: '' });
    expect(block.value).toBe('no-key');
    anki.activeProfile = profile({ fields: [] });
    expect(block.value).toBe('not-configured');
    user.isLoggedIn = false;
    expect(block.value).toBe('signed-out');
  });
});

describe('sendWord', () => {
  test('creates a quiet note when the word has none', async () => {
    const { sendWord } = useEpisodeAnki();
    await expect(sendWord(word(1, '告白'), segment, media, true)).resolves.toBe('added');
    expect(anki.addResultToAnki).toHaveBeenCalledWith(
      expect.objectContaining({ segment: expect.objectContaining({ publicId: 'seg' }) }),
      expect.objectContaining({ create: true, quiet: true, method: 'episode_prep' }),
    );
  });

  test('leaves a word with a note alone, looking beyond the deck too', async () => {
    anki.executeAction.mockResolvedValueOnce({ result: [] }).mockResolvedValueOnce({ result: [42] });
    const { sendWord } = useEpisodeAnki();
    await expect(sendWord(word(1, '告白'), segment, media)).resolves.toBe('exists');
    expect(anki.addResultToAnki).not.toHaveBeenCalled();
  });

  test('says when Anki does not answer', async () => {
    anki.executeAction.mockResolvedValue(null);
    const { sendWord } = useEpisodeAnki();
    await expect(sendWord(word(1, '告白'), segment, media)).resolves.toBe('unreachable');
  });
});

describe('sendWords', () => {
  test('counts added, existing and failed words and reports each one in Anki', async () => {
    anki.executeAction.mockImplementation(async (_action: string, { query }: { query: string }) =>
      query.includes('嫉妬') ? { result: [7] } : { result: [] },
    );
    anki.addResultToAnki.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const onAdded = vi.fn();
    const { sendWords, progress } = useEpisodeAnki();
    const result = await sendWords(
      [word(1, '告白'), word(2, '嫉妬'), word(3, '敗北')],
      async () => segment,
      media,
      onAdded,
    );
    expect(result).toMatchObject({ done: 3, total: 3, added: 1, skipped: 1, failed: 1, stopped: false });
    expect(onAdded.mock.calls.map(([w]) => w.id)).toEqual([1, 2]);
    expect(progress.value).toEqual(result);
    expect(capture).toHaveBeenCalledWith('episode_prep_sent', expect.objectContaining({ batch: true, count: 1 }));
  });

  test('stops when Anki stops answering, and when asked', async () => {
    anki.executeAction.mockResolvedValue(null);
    const { sendWords } = useEpisodeAnki();
    const cut = await sendWords([word(1, 'a'), word(2, 'b')], async () => segment, media, vi.fn());
    expect(cut).toMatchObject({ done: 1, stopped: true });

    anki.executeAction.mockResolvedValue({ result: [] });
    const api = useEpisodeAnki();
    const run = api.sendWords(
      [word(1, 'a'), word(2, 'b'), word(3, 'c')],
      async () => {
        api.stop();
        return segment;
      },
      media,
      vi.fn(),
    );
    await expect(run).resolves.toMatchObject({ done: 1, stopped: true });
  });
});
