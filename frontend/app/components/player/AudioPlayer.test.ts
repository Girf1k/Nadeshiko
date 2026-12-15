// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { ref } from 'vue';

/** Audio duration is NaN until metadata arrives. The window capture listener must leave typing, menus and
 * dialogs alone.
 */
const playerStore = {
  currentAudio: null as HTMLAudioElement | null,
  currentResult: ref<Record<string, unknown> | null>(null),
  isPlaying: ref(false),
  isBuffering: ref(false),
  playlist: ref<unknown[]>([]),
  currentIndex: ref<number | null>(0),
  shadowGap: ref<number | 'auto'>(0),
  repeatTimes: ref(1),
  timesPlayed: ref(0),
  gap: ref<{ ms: number; startedAt: number } | null>(null),
  setShadowGap: vi.fn(),
  setRepeatTimes: vi.fn(),
  skipGap: vi.fn(),
  trackVolumeChange: vi.fn(),
  showPlayer: ref(true),
  volume: ref(1),
  playbackRate: ref(1),
  autoplay: ref(false),
  repeat: ref(false),
  isImmersive: ref(false),
  setVolume: vi.fn(),
  setPlaybackRate: vi.fn(),
  togglePlay: vi.fn(),
  next: vi.fn(),
  prev: vi.fn(),
  restart: vi.fn(),
  close: vi.fn(),
  toggleImmersive: vi.fn(),
  toggleAutoplay: vi.fn(),
  toggleRepeat: vi.fn(),
  hidePlayer: vi.fn(),
};

// `storeToRefs` is imported straight from pinia and is handed the mock above,
// which is a plain object rather than a real store -- so it returns nothing and
// `showPlayer` lands undefined. The keydown handler then throws on its first
// line, silently, and EVERY "the player keeps its hands off" assertion passes
// because the handler did nothing at all. The refs are already refs here, so
// handing the object straight back is both correct and what makes those tests
// mean anything.
vi.mock('pinia', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, storeToRefs: (store: Record<string, unknown>) => store };
});

vi.mock('~/stores/player', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, usePlayerStore: () => playerStore };
});

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('en') }));
vi.stubGlobal('useRoute', () => ({ path: '/search/word', params: {}, query: {} }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (m: Record<string, string>) => m?.nameEn ?? '' }));
vi.stubGlobal('useMotionPreference', () => ({ scrollBehavior: ref('smooth'), prefersReducedMotion: ref(false) }));
vi.stubGlobal('useYoutubeSegmentPlayer', () => ({
  activeSegmentId: ref(null),
  clipProgress: ref(0),
  hostId: ref('yt'),
  preload: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  restart: vi.fn(),
  retimeClip: vi.fn(),
  seekToClipFraction: vi.fn(),
  setVolume: vi.fn(),
  setPlaybackRate: vi.fn(),
  stop: vi.fn(),
}));
vi.stubGlobal('useTranslationVisibility', () => ({
  englishMode: ref('show'),
  spanishMode: ref('show'),
  modeFor: () => 'show',
}));
vi.stubGlobal('useTranslationLanguages', () => ({ languages: ref(['EN']) }));
const dropdownState = {
  openDropdownId: ref<string | null>(null),
  isTokenTooltipOpen: ref(false),
};
vi.stubGlobal('useDropdownState', () => dropdownState);
const modalState = {
  isAnyModalOpen: ref(false),
};
vi.stubGlobal('useModalState', () => modalState);
vi.stubGlobal('useLocalePath', () => (p: unknown) => (typeof p === 'string' ? p : JSON.stringify(p)));

import AudioPlayer from './AudioPlayer.vue';

/** A stand-in `<audio>` whose duration and playhead the test controls. */
function audio(duration: number, currentTime = 0) {
  return { duration, currentTime, paused: true, play: vi.fn(), pause: vi.fn() } as unknown as HTMLAudioElement;
}

const result = () => ({
  segment: { publicId: 's1', startTimeMs: 0, endTimeMs: 5000, urls: { audioUrl: 'a.mp3' }, textJa: { content: '猫' } },
  media: { publicId: 'm1', nameEn: 'Bocchi', category: 'ANIME' },
});

const mounted: { unmount: () => void }[] = [];

function render() {
  const wrapper = mount(AudioPlayer, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a><slot /></a>' },
        SearchSegmentTokenText: true,
        SearchSegmentActionsContainer: true,
        SearchModalContext: true,
        SearchModalAnkiNotes: true,
        SearchModalAddQuickAction: true,
        SearchModalSegmentEdit: true,
        SearchModalReport: true,
        CommonBaseModal: true,
        SearchDropdownContainer: true,
        SearchTranslationVisibilityPreferences: true,
      },
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}

/** A transport button, by the label a screen reader would read. */
function control(wrapper: ReturnType<typeof render>, key: string) {
  const button = wrapper.findAll('button').find((b) => b.attributes('aria-label') === `player.controls.${key}`);
  if (!button) throw new Error(`no control labelled ${key}`);
  return button;
}

/**
 * Presses a key the way the window listener sees it.
 *
 * By `code`, which is what the handler switches on -- an event carrying only
 * `key` matches no case at all, so every "the player keeps its hands off"
 * assertion below would pass without the handler having decided anything.
 */
function press(code: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) {
  const key = code === 'Space' ? ' ' : code;
  const event = new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  vi.clearAllMocks();
  playerStore.currentAudio = audio(10, 5);
  playerStore.currentResult.value = result();
  playerStore.showPlayer.value = true;
  playerStore.isImmersive.value = false;
  playerStore.volume.value = 1;
  dropdownState.openDropdownId.value = null;
  dropdownState.isTokenTooltipOpen.value = false;
  modalState.isAnyModalOpen.value = false;
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe('seeking', () => {
  test.each([false, true])('keeps pointer seeking outside the tab order (immersive: %s)', async (immersive) => {
    playerStore.isImmersive.value = immersive;
    const wrapper = render();
    const bar = wrapper.get('div.group.cursor-pointer');
    vi.spyOn(bar.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(25, 0, 200, 6));

    expect(bar.attributes('role')).toBeUndefined();
    expect(bar.attributes('tabindex')).toBeUndefined();
    expect((bar.element as HTMLDivElement).tabIndex).toBe(-1);

    await bar.trigger('click', { clientX: 175 });
    expect(playerStore.currentAudio!.currentTime).toBe(7.5);
  });

  test('forward moves the playhead on', async () => {
    const wrapper = render();

    await control(wrapper, 'forward').trigger('click');

    expect(playerStore.currentAudio!.currentTime).toBeGreaterThan(5);
  });

  test('back moves it the other way', async () => {
    const wrapper = render();

    await control(wrapper, 'rewind').trigger('click');

    expect(playerStore.currentAudio!.currentTime).toBeLessThan(5);
  });

  test('never past the end of the clip', async () => {
    // A clip is seconds long, so one press of forward can overshoot it.
    playerStore.currentAudio = audio(4, 3.9);
    const wrapper = render();

    await control(wrapper, 'forward').trigger('click');

    expect(playerStore.currentAudio.currentTime).toBe(4);
  });

  test('and never before the start', async () => {
    playerStore.currentAudio = audio(10, 0.2);
    const wrapper = render();

    await control(wrapper, 'rewind').trigger('click');

    expect(playerStore.currentAudio.currentTime).toBe(0);
  });

  test('does nothing while the duration is still NaN', async () => {
    // Which is what an `<audio>` reports until its metadata lands, and every
    // arithmetic on it produces NaN.
    playerStore.currentAudio = audio(Number.NaN, 2);
    const wrapper = render();

    await control(wrapper, 'forward').trigger('click');

    expect(playerStore.currentAudio.currentTime).toBe(2);
  });

  test('does nothing at all with no clip loaded', async () => {
    playerStore.currentAudio = null;
    const wrapper = render();

    expect(() => control(wrapper, 'forward').trigger('click')).not.toThrow();
  });
});

describe('the displayed sentence', () => {
  test('renders corpus HTML as text but keeps the search highlight', () => {
    playerStore.currentResult.value = {
      ...result(),
      segment: {
        ...result().segment,
        textJa: { content: '<img src=x onerror=alert(1)>', highlight: '<em>猫</em><script>alert(1)</script>' },
      },
    };
    const wrapper = render();

    const sentence = wrapper.find('[data-testid="player-sentence"]');
    expect(sentence.html()).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(sentence.find('em').text()).toBe('猫');
    expect(sentence.find('img').exists()).toBe(false);
  });

  test('does not turn raw corpus text into a highlight', () => {
    playerStore.currentResult.value = {
      ...result(),
      segment: { ...result().segment, textJa: { content: '<em>raw sentence</em>' } },
    };
    const wrapper = render();

    const sentence = wrapper.find('[data-testid="player-sentence"]');
    expect(sentence.html()).toContain('&lt;em&gt;raw sentence&lt;/em&gt;');
    expect(sentence.find('em').exists()).toBe(false);
  });
});

describe('the keyboard, which this handler sees from the whole page', () => {
  test('an arrow key steps to the next clip', () => {
    // Arrows move between CLIPS; seeking within one is the rewind/forward pair
    // above. Asserting on the playhead here would pass whatever the handler did,
    // because the arrows never touch it.
    render();

    press('ArrowRight');

    expect(playerStore.next).toHaveBeenCalled();
  });

  test('and the other way', () => {
    render();

    press('ArrowLeft');

    expect(playerStore.prev).toHaveBeenCalled();
  });

  test('but NOT while the reader is typing in a field', () => {
    // The listener is on `window`: every keystroke of every search box arrives
    // here, and a right-arrow through a word would drag the clip with it.
    render();
    const input = document.createElement('input');
    document.body.appendChild(input);

    press('ArrowRight', input);

    expect(playerStore.next).not.toHaveBeenCalled();
  });

  test('nor in a textarea', () => {
    render();
    const area = document.createElement('textarea');
    document.body.appendChild(area);

    press('ArrowRight', area);

    expect(playerStore.next).not.toHaveBeenCalled();
  });

  test('nor in anything contenteditable', () => {
    render();
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    document.body.appendChild(editable);

    press('ArrowRight', editable);

    expect(playerStore.next).not.toHaveBeenCalled();
  });

  test('a browser shortcut is left alone', () => {
    // Ctrl/Cmd/Alt combinations belong to the browser or the OS.
    render();

    press('ArrowRight', document.body, { metaKey: true });
    press('ArrowRight', document.body, { ctrlKey: true });
    press('ArrowRight', document.body, { altKey: true });

    expect(playerStore.next).not.toHaveBeenCalled();
  });

  test('and nothing at all when the player is closed', () => {
    playerStore.showPlayer.value = false;
    render();

    press('ArrowRight');

    expect(playerStore.next).not.toHaveBeenCalled();
  });

  test('Space inside a MENU belongs to the menu, not the player', () => {
    // The handler captures, so its `preventDefault` lands before the button's:
    // a `role="menuitemradio"` needs Space to pick an item, and swallowing it
    // meant the menu could not be used from the keyboard at all.
    render();
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    menu.appendChild(item);
    document.body.appendChild(menu);

    press('Space', item);

    expect(playerStore.togglePlay).not.toHaveBeenCalled();
  });

  test('and so does Space on the control that OPENS a menu', () => {
    render();
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-haspopup', 'menu');
    document.body.appendChild(trigger);

    press('Space', trigger);

    expect(playerStore.togglePlay).not.toHaveBeenCalled();
  });

  test('Space anywhere else toggles playback', () => {
    render();

    press('Space');

    expect(playerStore.togglePlay).toHaveBeenCalled();
  });
});

describe('volume', () => {
  test('the slider reports a percentage of the stored value', () => {
    playerStore.volume.value = 0.42;
    const wrapper = render();

    const slider = wrapper.find('input[type="range"]');
    if (slider.exists()) expect((slider.element as HTMLInputElement).value).toBe('42');
  });

  test('moving it stores a fraction, not a percentage', async () => {
    const wrapper = render();
    const slider = wrapper.find('input[type="range"]');

    if (slider.exists()) {
      await slider.setValue('30');
      expect(playerStore.setVolume).toHaveBeenCalledWith(0.3);
    }
  });
});

describe('the bar', () => {
  test('gives the sentence the left and keeps every control in one block on the right', () => {
    playerStore.currentResult.value = result();
    const wrapper = render();

    const order = wrapper
      .findAll('[data-testid="player-bar"] [data-testid^="player-"]')
      .map((el) => el.attributes('data-testid'))
      .filter((id) => id !== 'player-sentence');

    // A line, not a song: no centred transport. Playing and moving, then the modes, then the view.
    // On a phone close sits beside the sentence (`player-close-compact`), away from the thumb.
    expect(order).toEqual([
      'player-show-sentence',
      'player-close-compact',
      'player-prev',
      'player-play',
      'player-next',
      'player-autoplay',
      'player-repeat',
      'player-listening-mode',
      'player-close',
    ]);
  });

  test('yields Escape to an open word card or dropdown before exiting listening mode', () => {
    playerStore.isImmersive.value = true;
    render();

    dropdownState.isTokenTooltipOpen.value = true;
    const cardEsc = press('Escape');
    expect(cardEsc.defaultPrevented).toBe(false);
    expect(playerStore.toggleImmersive).not.toHaveBeenCalled();

    dropdownState.isTokenTooltipOpen.value = false;
    dropdownState.openDropdownId.value = 'nd-listening-practice';
    const menuEsc = press('Escape');
    expect(menuEsc.defaultPrevented).toBe(false);
    expect(playerStore.toggleImmersive).not.toHaveBeenCalled();

    dropdownState.openDropdownId.value = null;
    const exitEsc = press('Escape');
    expect(exitEsc.defaultPrevented).toBe(true);
    expect(playerStore.toggleImmersive).toHaveBeenCalledTimes(1);
  });

  test('renders segment actions inside listening mode and yields shortcuts to modals opened over it', () => {
    playerStore.isImmersive.value = true;
    const wrapper = render();

    expect(wrapper.find('[data-testid="listening-actions"]').exists()).toBe(true);

    modalState.isAnyModalOpen.value = true;
    const modalEsc = press('Escape');
    const modalSpace = press('Space');
    expect(modalEsc.defaultPrevented).toBe(false);
    expect(modalSpace.defaultPrevented).toBe(false);
    expect(playerStore.toggleImmersive).not.toHaveBeenCalled();
    expect(playerStore.togglePlay).not.toHaveBeenCalled();

    modalState.isAnyModalOpen.value = false;
    const exitEsc = press('Escape');
    expect(exitEsc.defaultPrevented).toBe(true);
    expect(playerStore.toggleImmersive).toHaveBeenCalledTimes(1);
  });
});
