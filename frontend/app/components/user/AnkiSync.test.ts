// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import TagInput from '~/components/ui/TagInput.vue';
import SelectMenu from '~/components/ui/SelectMenu.vue';

/** Autosave must preserve existing field templates and mappings when Anki stops answering. */
const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

const updateActiveProfile = vi.fn();
const loadAnkiData = vi.fn();
const getAllModelFieldNames = vi.fn();
const activeProfile = ref<Record<string, unknown> | null>(null);
const connectFailure = ref<string | null>(null);

const store = {
  executeAction: vi.fn().mockResolvedValue(null),
  get activeProfile() {
    return activeProfile.value;
  },
  get connectFailure() {
    return connectFailure.value;
  },
  // Non-empty: the profile card is
  // `v-if="profiles.length > 0"`, and `onMounted` creates one when it is empty.
  profiles: [{ id: 'p1', name: 'Default' }] as unknown[],
  availableDecks: ['Mining', 'Default'],
  availableModels: ['Lapis', 'Basic'],
  getAllTags: vi.fn().mockResolvedValue([]),
  updateActiveProfile,
  loadAnkiData,
  getAllModelFieldNames,
  setActiveProfile: vi.fn(),
  createProfile: vi.fn(),
  // Called from `onMounted` before anything else; a store without them throws
  // there and the form is never seeded from the profile at all.
  migrateFromLocalStorage: vi.fn().mockResolvedValue(undefined),
  mostCommonModelInDeck: vi.fn().mockResolvedValue(null),
  renameProfile: vi.fn(),
  deleteProfile: vi.fn(),
};

vi.stubGlobal('ankiStore', () => store);
vi.stubGlobal('userStore', () => ({ isLoggedIn: true, preferences: {} }));
vi.stubGlobal('useI18n', () => ({ t: (k: string) => k }));
vi.stubGlobal('useDropdownState', () => ({ closeAllDropdowns: vi.fn(), openDropdownId: ref(null) }));
vi.stubGlobal('useEnterSubmit', () => ({}));
vi.stubGlobal('copyToClipboard', vi.fn().mockResolvedValue(true));
vi.stubGlobal('useToastError', vi.fn());
const toastSuccess = vi.fn();
vi.stubGlobal('useToastSuccess', toastSuccess);
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
vi.stubGlobal(
  '$fetch',
  vi.fn().mockResolvedValue({ dictionaries: [], builtin: { id: 'jmdict', enabled: true, position: 0 } }),
);

import AnkiSync from './AnkiSync.vue';

function profile(over: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    name: 'Default',
    deck: 'Mining',
    model: 'Lapis',
    key: 'Expression',
    fields: [{ key: 'Expression', value: '{word}' }],
    serverAddress: 'http://127.0.0.1:8765',
    openBrowserOnExport: true,
    ...over,
  };
}

const mounted: { unmount: () => void }[] = [];

async function render(attachToDocument = false) {
  const wrapper = mount(AnkiSync, {
    attachTo: attachToDocument ? document.body : undefined,
    global: {
      components: { UiTagInput: TagInput, UiSelectMenu: SelectMenu },
      mocks: { $t: (k: string) => k },
      stubs: {
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        SearchDropdownContainer: { template: '<div><slot /><slot name="content" /></div>' },
        SearchDropdownMainButton: { props: ['testId'], template: '<button :data-testid="testId"><slot /></button>' },
        SearchDropdownContent: { template: '<div><slot /></div>' },
        SearchDropdownItem: {
          props: ['text'],
          emits: ['click'],
          template: '<button type="button" class="menu-item" @click="$emit(\'click\')">{{ text }}</button>',
        },
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a><slot /></a>' },
      },
    },
  });
  mounted.push(wrapper);
  // `onMounted` is async and seeds the form at the end of it.
  await vi.runOnlyPendingTimersAsync();
  await nextTick();
  return wrapper;
}

const fieldInputs = (w: Awaited<ReturnType<typeof render>>) =>
  w.findAll('[data-testid="anki-field-value"]').map((n) => (n.element as HTMLInputElement).value);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  activeProfile.value = profile();
  connectFailure.value = null;
  updateActiveProfile.mockResolvedValue({});
  loadAnkiData.mockResolvedValue(undefined);
  getAllModelFieldNames.mockResolvedValue(['Expression', 'Meaning']);
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  vi.useRealTimers();
});

describe('loading the reader’s profile into the form', () => {
  test('shows the deck, note type and field mapping they saved', async () => {
    const wrapper = await render();

    expect(wrapper.get('[data-testid="anki-deck-select"]').attributes('data-value')).toBe('Mining');
    expect(wrapper.get('[data-testid="anki-model-select"]').attributes('data-value')).toBe('Lapis');
    expect(fieldInputs(wrapper)).toEqual(['{word}']);
  });

  test('a profile with no server address falls back to the local default', async () => {
    activeProfile.value = profile({ serverAddress: null });
    const wrapper = await render();

    // `v-model` values are not serialised into `html()`; read the element.
    expect((wrapper.find('input.nd-input').element as HTMLInputElement).value).toBe('http://127.0.0.1:8765');
  });

  test('opening the browser on export defaults to ON, and only `false` turns it off', async () => {
    // `?? true` would leave an explicit `false` intact but a missing value on;
    // the distinction is `!== false`, and it is what a profile saved before the
    // option existed relies on.
    activeProfile.value = profile({ openBrowserOnExport: undefined });
    expect(((await render()).find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true);

    activeProfile.value = profile({ openBrowserOnExport: false });
    expect(((await render()).find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false);
  });

  test('shows each profile tag as its own chip', async () => {
    activeProfile.value = profile({ tags: ['mining', 'anime'] });
    const wrapper = await render();

    const chips = wrapper
      .get('[data-testid="anki-tags"]')
      .findAll('span > span')
      .map((chip) => chip.text());
    expect(chips).toEqual(['mining', 'anime']);
  });
});

describe('Anki settings layout', () => {
  test('keeps the active profile alongside the section controls and outside the page heading', async () => {
    const wrapper = await render();
    const profileButton = wrapper.get('[data-testid="anki-profile-toggle"]');
    expect(profileButton.text()).toContain('Default');
    expect(wrapper.get('header').text()).not.toContain('Default');
    expect(wrapper.get('nav').element.parentElement?.contains(profileButton.element)).toBe(true);
  });

  test('switches sections without losing the field search or saving the profile', async () => {
    activeProfile.value = profile({ fields: [{ key: 'Expression', value: '{word}' }] });
    const wrapper = await render(true);
    const [fields, options, style] = wrapper.findAll('nav button');
    const search = wrapper.get('[data-testid="anki-field-search"]');
    const volume = wrapper.get('[data-testid="anki-export-volume"]');
    expect(fields!.attributes('aria-pressed')).toBe('true');
    expect(volume.isVisible()).toBe(false);
    await search.setValue('expr');
    await options!.trigger('click');
    expect(volume.isVisible()).toBe(true);
    expect(search.isVisible()).toBe(false);
    await style!.trigger('click');
    expect(wrapper.get('pre').isVisible()).toBe(true);
    expect(volume.isVisible()).toBe(false);
    await fields!.trigger('click');
    expect(search.isVisible()).toBe(true);
    expect((search.element as HTMLInputElement).value).toBe('expr');
    expect(wrapper.get('pre').isVisible()).toBe(false);
    await vi.advanceTimersByTimeAsync(400);
    expect(updateActiveProfile).not.toHaveBeenCalled();
  });

  test('collapses a healthy connection and allows editing the server address on demand', async () => {
    const wrapper = await render();
    const toggle = wrapper.get('[data-testid="anki-connection-toggle"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('[data-testid="anki-address"]').isVisible()).toBe(true);
  });

  test('shows connection settings immediately when Anki is unavailable', async () => {
    loadAnkiData.mockRejectedValueOnce(new Error('offline'));
    const wrapper = await render();
    expect(wrapper.get('[data-testid="anki-connection-toggle"]').attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('[data-testid="anki-test-connection"]').isVisible()).toBe(true);
    await wrapper.get('[data-testid="anki-connection-toggle"]').trigger('click');
    expect(wrapper.get('[data-testid="anki-connection-toggle"]').attributes('aria-expanded')).toBe('false');
  });

  test('showing only mapped fields respects search and keeps empty fields in the profile', async () => {
    activeProfile.value = profile({
      fields: [
        { key: 'Expression', value: '{word}' },
        { key: 'Notes', value: '' },
      ],
    });
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-mapped-only"]').setValue(true);
    expect(fieldInputs(wrapper)).toEqual(['{word}']);
    await wrapper.get('[data-testid="anki-field-search"]').setValue('notes');
    expect(fieldInputs(wrapper)).toEqual([]);
    await wrapper.get('[data-testid="anki-mapped-only"]').setValue(false);
    expect(fieldInputs(wrapper)).toEqual(['']);
    await vi.advanceTimersByTimeAsync(400);
    expect(updateActiveProfile).not.toHaveBeenCalled();
  });

  test('editing a filtered field saves every mapping and clearing the search restores the list', async () => {
    activeProfile.value = profile({
      fields: [
        { key: 'Expression', value: '{word}' },
        { key: 'Meaning', value: '' },
      ],
    });
    const wrapper = await render();
    const search = wrapper.get('[data-testid="anki-field-search"]');
    await search.setValue('mean');
    expect(fieldInputs(wrapper)).toEqual(['']);
    await wrapper.get('[data-testid="anki-field-value"]').setValue('{definition}');
    await vi.advanceTimersByTimeAsync(400);
    expect(updateActiveProfile).toHaveBeenCalledWith({
      fields: [
        { key: 'Expression', value: '{word}' },
        { key: 'Meaning', value: '{definition}' },
      ],
    });
    await search.setValue('');
    expect(fieldInputs(wrapper)).toEqual(['{word}', '{definition}']);
  });
});

describe('Anki template editor', () => {
  test('pairs a dictionary recording with the audio and image of the matching safe clip', async () => {
    const { loadCardSample } = await import('~/utils/ankiCardSample');
    vi.mocked($fetch)
      .mockResolvedValueOnce({
        candidates: [{ id: '1', headword: '猫', reading: 'ねこ', pitch: [{ downstep: 1, audioUrl: 'cat.mp3' }] }],
      })
      .mockResolvedValueOnce({
        segments: [
          { contentRating: 'SAFE', textJa: { content: '犬' }, urls: { audioUrl: 'dog.mp3' } },
          { contentRating: 'SAFE', textJa: { content: '猫だ' }, urls: { audioUrl: 'line.mp3', imageUrl: 'cat.webp' } },
        ],
      });
    const result = await loadCardSample('猫', 'en', new AbortController().signal);
    expect(result?.values['sentence-jp']).toBe('猫だ');
    expect(result?.audio).toEqual({ 'word-audio': 'cat.mp3', 'sentence-audio': 'line.mp3' });
    expect(result?.image).toBe('cat.webp');
  });

  test('switches sample recordings locally and stops when changing words or closing the panel', async () => {
    const play = vi.fn().mockResolvedValue(undefined);
    const pause = vi.fn();
    const audio = vi.spyOn(window, 'Audio').mockImplementation(function FakeAudio() {
      return { play, pause } as unknown as HTMLAudioElement;
    });
    const examples = await import('~/utils/ankiCardSample');
    const load = vi.spyOn(examples, 'loadCardSample').mockImplementation(async (query) => ({
      values: { word: query },
      image: '',
      audio: { 'word-audio': 'word.mp3', 'sentence-audio': 'sentence.mp3' },
    }));
    try {
      activeProfile.value = profile({
        fields: [{ key: 'Expression', value: '{word}<br>{word-audio}<br>{sentence-audio}' }],
      });
      const wrapper = await render();
      await wrapper.get('[data-testid="anki-preview-toggle"]').trigger('click');
      await vi.advanceTimersByTimeAsync(10);
      const preview = wrapper.get('[data-testid="anki-preview"]');
      await preview.get('[data-testid="anki-word-audio"]').trigger('click');
      expect(audio).toHaveBeenCalledWith('word.mp3');
      await preview.get('[data-testid="anki-sentence-audio"]').trigger('click');
      expect(audio).toHaveBeenCalledWith('sentence.mp3');
      expect(pause).toHaveBeenCalledTimes(1);
      await preview.get('input').setValue('猫');
      await preview.get('form').trigger('submit');
      await vi.advanceTimersByTimeAsync(400);
      expect(preview.text()).toContain('猫');
      expect(pause).toHaveBeenCalledTimes(2);
      await preview.get('[data-testid="anki-word-audio"]').trigger('click');
      await wrapper.get('[data-testid="anki-preview-toggle"]').trigger('click');
      expect(pause).toHaveBeenCalledTimes(3);
      expect(updateActiveProfile).not.toHaveBeenCalled();
    } finally {
      audio.mockRestore();
      load.mockRestore();
    }
  });

  test('provides a dark canvas when a night template sets only the foreground', async () => {
    document.documentElement.classList.add('dark');
    try {
      store.executeAction.mockResolvedValueOnce({
        result: [
          { 'Mining Card': { Front: '{{Expression}}', Back: '{{FrontSide}}' } },
          { css: '.night_mode { color: white; }' },
        ],
      });
      const wrapper = await render();
      await wrapper.get('[data-testid="anki-preview-toggle"]').trigger('click');
      await vi.advanceTimersByTimeAsync(10);
      const html = wrapper.get('[data-testid="anki-preview"] iframe').attributes('srcdoc');
      expect(html).toContain('--canvas:#2c2c2c');
      expect(html).toContain('body.nightMode{background-color:var(--canvas)');
      expect(html).toContain('勇気');
    } finally {
      document.documentElement.classList.remove('dark');
    }
  });

  test('renders both sides with the model CSS, without saving or executing card scripts', async () => {
    store.executeAction.mockResolvedValueOnce({
      result: [
        {
          result: {
            Reading: {
              Front: '<b>{{Expression}}</b><script>bad()</script>',
              Back: '{{FrontSide}}<hr>{{#Expression}}{{Deck}}{{/Expression}}',
            },
            Writing: { Front: 'second', Back: 'answer' },
          },
        },
        { result: { css: '.card {color: blue}' } },
      ],
    });
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-preview-toggle"]').trigger('click');
    await vi.advanceTimersByTimeAsync(10);
    const preview = wrapper.get('[data-testid="anki-preview"]');
    const frame = preview.get('iframe');
    expect(frame.attributes('sandbox')).toBe('');
    expect(frame.attributes('srcdoc')).toContain('<b>勇気</b>');
    expect(frame.attributes('srcdoc')).toContain('.card {color: blue}');
    expect(frame.attributes('srcdoc')).not.toContain('<script>');
    await preview.get('button[aria-pressed="false"]').trigger('click');
    expect(frame.attributes('srcdoc')).toContain('<b>勇気</b><hr>Mining');
    expect(updateActiveProfile).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="anki-field-value"]').setValue('{word-reading}');
    expect(frame.attributes('srcdoc')).toContain('ゆうき');
    await preview.findAll('.menu-item')[1]!.trigger('click');
    expect(frame.attributes('srcdoc')).toContain('second');
    expect(store.executeAction).toHaveBeenCalledTimes(1);
  });

  test('removing a marker preserves custom content and the other mappings', async () => {
    const meaning = { key: 'Meaning', value: 'custom: {definition:jmdict}' };
    activeProfile.value = profile({ fields: [{ key: 'Expression', value: '{word}<br>{sentence-jp}' }, meaning] });
    const wrapper = await render();
    const markers = wrapper.findAll('[data-testid="anki-marker"]');
    expect(markers).toHaveLength(3);
    await markers[0]!.get('button').trigger('click');
    await vi.advanceTimersByTimeAsync(400);
    expect(updateActiveProfile).toHaveBeenCalledWith({
      fields: [{ key: 'Expression', value: '{sentence-jp}' }, meaning],
    });
  });

  test('preview follows edits across filters and keeps template markup inert', async () => {
    activeProfile.value = profile({
      fields: [
        { key: 'Expression', value: '{word}' },
        { key: 'Meaning', value: '{word-reading}' },
      ],
    });
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-preview-toggle"]').trigger('click');
    const preview = wrapper.get('[data-testid="anki-preview"]');
    expect(preview.text()).toContain('勇気');
    await wrapper.get('[data-testid="anki-field-search"]').setValue('exp');
    await vi.advanceTimersByTimeAsync(400);
    expect(updateActiveProfile).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="anki-field-value"]').setValue('<script>alert(1)</script>{sentence-jp}');
    expect(preview.text()).toContain('気持ちを伝える');
    expect(preview.text()).toContain('ゆうき');
    expect(preview.find('script').exists()).toBe(false);
  });
});

describe('the key field warning', () => {
  test('warns when no key field is chosen, because exports cannot find a card', async () => {
    activeProfile.value = profile({ key: null });
    const wrapper = await render();

    expect(wrapper.find('[data-testid="anki-key-field-warning"]').exists()).toBe(true);
  });

  test('a key field of only whitespace counts as none', async () => {
    activeProfile.value = profile({ key: '   ' });

    expect((await render()).find('[data-testid="anki-key-field-warning"]').exists()).toBe(true);
  });

  test('and none once one is chosen', async () => {
    expect((await render()).find('[data-testid="anki-key-field-warning"]').exists()).toBe(false);
  });
});

describe('autosaving', () => {
  test('waits for a pause before writing, rather than saving every keystroke', async () => {
    const wrapper = await render();

    await wrapper.get('[data-testid="anki-field-value"]').setValue('{word}{reading}');
    expect(updateActiveProfile).not.toHaveBeenCalled();

    vi.advanceTimersByTime(400);
    await nextTick();

    expect(updateActiveProfile).toHaveBeenCalledTimes(1);
  });

  test('coalesces several edits into one write', async () => {
    const wrapper = await render();

    await wrapper.get('[data-testid="anki-field-value"]').setValue('a');
    vi.advanceTimersByTime(200);
    await wrapper.get('[data-testid="anki-field-value"]').setValue('ab');
    vi.advanceTimersByTime(400);
    await nextTick();

    expect(updateActiveProfile).toHaveBeenCalledTimes(1);
  });

  test('shows a success toast after saving, without inline save messages', async () => {
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-field-value"]').setValue('x');
    expect(toastSuccess).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(toastSuccess).toHaveBeenCalledExactlyOnceWith('accountSettings.anki.saved');
    expect(wrapper.find('[data-testid="anki-save-status"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="anki-address-save-status"]').exists()).toBe(false);
  });

  test('a FAILED autosave is toasted, because nothing else would tell them', async () => {
    // There is no Save button whose spinner could stall; silence here means the
    // field mapping was lost with no sign at all.
    updateActiveProfile.mockRejectedValue(new Error('down'));
    const wrapper = await render();

    await wrapper.get('[data-testid="anki-field-value"]').setValue('x');
    vi.advanceTimersByTime(400);
    await vi.runOnlyPendingTimersAsync();
    await nextTick();

    expect(handleApiError).toHaveBeenCalledWith(
      'anki:profile-save-failed',
      expect.anything(),
      expect.objectContaining({ toastKey: 'accountSettings.anki.profileSaveError' }),
    );
  });
});

describe('adding a placeholder to a field', () => {
  test('searches across groups, handles Yomitan keywords and inserts native codes with Enter', async () => {
    const wrapper = await render();
    const picker = wrapper.get('[data-testid="anki-marker-picker"]');
    const search = picker.get('input');
    await search.setValue('glossary');
    await search.trigger('keydown', { key: 'Enter' });
    expect(fieldInputs(wrapper)[0]).toBe('{word}<br>{definition}');
    await search.setValue('{sentence-audio}');
    await search.trigger('keydown', { key: 'Enter' });
    expect(fieldInputs(wrapper)[0]).toBe('{word}<br>{definition}<br>{sentence-audio}');
    await search.setValue('no-such-marker');
    expect(picker.findAll('[role="option"]')).toHaveLength(0);
    await search.trigger('keydown', { key: 'Enter' });
    expect(fieldInputs(wrapper)[0]).toBe('{word}<br>{definition}<br>{sentence-audio}');
  });

  test('ADDS to what is already there rather than replacing it', async () => {
    // It used to replace, which made the menu a one-of-these picker and put a
    // silent ceiling on what a field could say: there was no way to build
    // `{definition:a}<br>{definition:b}` except by typing both by hand.
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-category-sentence"]').trigger('click');
    await wrapper.get('[data-marker="sentence-jp"]').trigger('click');
    await nextTick();

    expect(fieldInputs(wrapper)[0]).toBe('{word}<br>{sentence-jp}');
  });

  test('an empty field takes the placeholder alone, with no separator', async () => {
    activeProfile.value = profile({ fields: [{ key: 'Expression', value: '' }] });
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-category-sentence"]').trigger('click');
    await wrapper.get('[data-marker="sentence-jp"]').trigger('click');
    await nextTick();

    expect(fieldInputs(wrapper)[0]).toBe('{sentence-jp}');
  });
});

describe('when Anki cannot be reached', () => {
  test('shows the specific reason rather than generic advice', async () => {
    connectFailure.value = 'permission_denied';
    loadAnkiData.mockRejectedValue(Object.assign(new Error('nope'), { reason: 'permission_denied' }));
    const wrapper = await render();

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('connect'))
      ?.trigger('click');
    await vi.runOnlyPendingTimersAsync();
    await nextTick();

    expect(wrapper.text()).toContain('connectFailure.permission_denied.title');
  });
});

describe('saved configuration while offline', () => {
  test('keeps saved selections and templates visible, locks editing, and unlocks after reconnecting', async () => {
    loadAnkiData.mockRejectedValueOnce(new Error('Anki is closed'));
    const wrapper = await render();

    expect(wrapper.get('[data-testid="anki-deck-select"]').attributes('data-value')).toBe('Mining');
    expect(wrapper.get('[data-testid="anki-model-select"]').attributes('data-value')).toBe('Lapis');
    expect(wrapper.get('[data-testid="anki-key-field-select"]').attributes('data-value')).toBe('Expression');
    expect(fieldInputs(wrapper)).toEqual(['{word}']);
    expect((wrapper.get('[data-testid="anki-config"]').element as HTMLFieldSetElement).disabled).toBe(true);
    expect(
      wrapper
        .findAll('button')
        .find((button) => button.text() === 'accountSettings.anki.renameProfile')
        ?.attributes('disabled'),
    ).toBeDefined();
    expect(
      wrapper
        .findAll('button')
        .find((button) => button.text() === 'accountSettings.anki.newProfile')
        ?.attributes('disabled'),
    ).toBeDefined();
    expect(wrapper.text()).not.toContain('accountSettings.anki.noFieldsFound');
    expect(wrapper.text()).not.toContain('accountSettings.anki.fieldComposeHelp');
    expect(updateActiveProfile).not.toHaveBeenCalled();

    await wrapper.get('[data-testid="anki-test-connection"]').trigger('click');
    await vi.runOnlyPendingTimersAsync();
    await nextTick();

    expect((wrapper.get('[data-testid="anki-config"]').element as HTMLFieldSetElement).disabled).toBe(false);
    expect(fieldInputs(wrapper)).toEqual(['{word}']);
    await wrapper.get('[data-testid="anki-field-value"]').setValue('{word-reading}');
    await vi.advanceTimersByTimeAsync(400);
    expect(updateActiveProfile).toHaveBeenCalledWith({ fields: [{ key: 'Expression', value: '{word-reading}' }] });
  });

  test('does not autosave edits queued before a failed reconnection', async () => {
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-field-value"]').setValue('{word-reading}');
    loadAnkiData.mockRejectedValueOnce(new Error('Anki stopped'));
    await wrapper.get('[data-testid="anki-test-connection"]').trigger('click');
    await vi.advanceTimersByTimeAsync(400);
    expect(updateActiveProfile).not.toHaveBeenCalled();
  });
});

describe('repairing the connection address', () => {
  test('autosaves a new address while offline without changing the field mapping', async () => {
    loadAnkiData.mockRejectedValueOnce(new Error('Anki is closed'));
    const wrapper = await render();
    expect(wrapper.get('[data-testid="anki-address"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="anki-address"]').setValue('http://127.0.0.1:8766');
    await vi.advanceTimersByTimeAsync(5000);
    expect(updateActiveProfile).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="anki-address"]').trigger('blur');
    await vi.advanceTimersByTimeAsync(1999);
    expect(updateActiveProfile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(updateActiveProfile).toHaveBeenCalledWith({ serverAddress: 'http://127.0.0.1:8766' });
    expect(toastSuccess).toHaveBeenCalledWith('accountSettings.anki.saved');
    expect(fieldInputs(wrapper)).toEqual(['{word}']);
    expect((wrapper.get('[data-testid="anki-config"]').element as HTMLFieldSetElement).disabled).toBe(true);
  });

  test('testing saves an address still waiting for autosave before attempting the connection', async () => {
    loadAnkiData.mockRejectedValueOnce(new Error('Anki is closed'));
    const wrapper = await render();
    const address = 'http://127.0.0.1:8766';
    updateActiveProfile.mockImplementation(async (data) => {
      activeProfile.value = { ...activeProfile.value, ...data };
    });
    loadAnkiData.mockImplementationOnce(async () => {
      expect(activeProfile.value?.serverAddress).toBe(address);
    });
    await wrapper.get('[data-testid="anki-address"]').setValue(address);
    await wrapper.get('[data-testid="anki-test-connection"]').trigger('click');
    await vi.runOnlyPendingTimersAsync();
    await nextTick();
    expect(updateActiveProfile).toHaveBeenCalledExactlyOnceWith({ serverAddress: address });
    expect((wrapper.get('[data-testid="anki-config"]').element as HTMLFieldSetElement).disabled).toBe(false);
  });
});

describe('typing the connection address', () => {
  test('waits until blur, cancels on refocus, and keeps the input enabled while saving', async () => {
    const wrapper = await render(true);
    const address = wrapper.get('[data-testid="anki-address"]');
    const input = address.element as HTMLInputElement;
    input.focus();
    await address.setValue('http://127.0.0.1:8766');
    await vi.advanceTimersByTimeAsync(5000);
    expect(updateActiveProfile).not.toHaveBeenCalled();
    input.blur();
    await vi.advanceTimersByTimeAsync(1000);
    input.focus();
    await vi.advanceTimersByTimeAsync(5000);
    expect(updateActiveProfile).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);

    let finishSave!: () => void;
    updateActiveProfile.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
    );
    input.blur();
    await vi.advanceTimersByTimeAsync(1999);
    expect(updateActiveProfile).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(updateActiveProfile).toHaveBeenCalledWith({ serverAddress: 'http://127.0.0.1:8766' });
    input.focus();
    expect(input.disabled).toBe(false);
    expect(document.activeElement).toBe(input);
    finishSave();
    await nextTick();
    expect(document.activeElement).toBe(input);
  });
});

describe('Safari mixed-content warning', () => {
  const originalUserAgent = navigator.userAgent;

  const setUserAgent = (ua: string) => {
    Object.defineProperty(window.navigator, 'userAgent', {
      value: ua,
      configurable: true,
    });
  };

  afterEach(() => {
    setUserAgent(originalUserAgent);
  });

  test('warns Safari users when AnkiConnect uses plain HTTP and hides once switched to HTTPS or connected', async () => {
    setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15',
    );
    loadAnkiData.mockRejectedValueOnce(new Error('Load failed'));
    const wrapper = await render();

    expect(wrapper.find('[data-testid="anki-safari-warning"]').exists()).toBe(true);

    await wrapper.get('[data-testid="anki-address"]').setValue('https://localhost:8766');
    await nextTick();
    expect(wrapper.find('[data-testid="anki-safari-warning"]').exists()).toBe(false);
  });

  test('does not show the Safari warning in non-Safari browsers', async () => {
    setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    );
    loadAnkiData.mockRejectedValueOnce(new Error('Failed to fetch'));
    const wrapper = await render();

    expect(wrapper.find('[data-testid="anki-safari-warning"]').exists()).toBe(false);
  });
});

describe('saved Anki selections that no longer exist', () => {
  test('warns about a missing deck and note type after connecting', async () => {
    activeProfile.value = profile({ deck: 'Removed deck', model: 'Removed model' });
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-test-connection"]').trigger('click');
    await vi.runOnlyPendingTimersAsync();
    expect(wrapper.find('[data-testid="anki-missing-deck-warning"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="anki-missing-model-warning"]').exists()).toBe(true);
    expect(updateActiveProfile).not.toHaveBeenCalled();
  });

  test('does not warn when the saved selections exist', async () => {
    const wrapper = await render();
    await wrapper.get('[data-testid="anki-test-connection"]').trigger('click');
    await vi.runOnlyPendingTimersAsync();
    expect(wrapper.find('[data-testid="anki-missing-deck-warning"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="anki-missing-model-warning"]').exists()).toBe(false);
  });
});
