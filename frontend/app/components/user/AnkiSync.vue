<script setup lang="ts">
import {
  mdiBookOpenVariant,
  mdiChartLine,
  mdiCheck,
  mdiClose,
  mdiEye,
  mdiChevronDown,
  mdiMagnify,
  mdiRefresh,
  mdiContentCopy,
  mdiDelete,
  mdiFormatColorHighlight,
  mdiImage,
  mdiNumeric,
  mdiPencil,
  mdiPlus,
  mdiText,
  mdiVolumeHigh,
  mdiStop,
} from '@mdi/js';
import AnkiMarkerPicker from './AnkiMarkerPicker.vue';
import { useTimeoutFn } from '@vueuse/core';
import type { AnkiConnectFailure, AnkiProfile } from '@/stores/anki';
import { isAnkiUnavailable, parseAnkiTags } from '@/stores/anki';
import { isHttpAnkiAddress, isMobileBrowser, isSafariBrowser } from '~/utils/ankiAddress';
import AnkiCardPreview from './AnkiCardPreview.vue';
import { escapeCardText, readCardDesign } from '~/utils/ankiCardPreview';
import { ANKI_CARD_CSS } from '~/utils/ankiWord';
import { loadCardSample, type PreviewAudio, type CardSample } from '~/utils/ankiCardSample';
import { exportGain, EXPORT_VOLUMES, type ExportVolume } from '~/utils/media';
import { copyToClipboard } from '~/utils/media';
import { handleApiError } from '~/utils/apiError';

const { t, locale } = useI18n();
const fieldId = useId();

const store = ankiStore();
const isError = ref(false);
const isLoading = ref(false);
const isSuccess = ref(false);
const isSaving = ref(false);
const isSafari = ref(false);
const isMobile = ref(false);

const deckOptions = ref<string[]>([]);
const modelOptions = ref<string[]>([]);
const fieldOptions = ref<{ key: string; value: string }[]>([]);
const selectedDeck = ref('');
const selectedModel = ref('');
const modelKey = ref<string | null>(null);
const ankiconnectAddress = ref('http://127.0.0.1:8765');
const openBrowserOnExport = ref(true);
/** The profile's extra tags, added to every exported note. */
const tags = ref<string[]>([]);
/** The collection's existing tags, offered while typing a new one. */
const tagOptions = ref<string[]>([]);
const exportVolume = ref<ExportVolume>(100);

const connectionExpanded = ref(false);
const previewOpen = ref(false);
const fieldsPanel = ref<HTMLElement | null>(null);
const activeSection = ref<'fields' | 'export' | 'style'>('fields');
const mappedOnly = ref(false);
const editingKey = ref<string | null>(null);
const fieldSearch = ref('');
const mappedCount = computed(() => fieldOptions.value.filter((field) => field.value.trim()).length);
const showNameModal = ref(false);
const nameModalInput = ref('');
const nameModalMode = ref<'create' | 'rename'>('create');

let suppressWatchers = false;

const activeProfileId = computed(() => store.activeProfile?.id ?? null);
const canEditProfile = computed(
  () => isSuccess.value && !isLoading.value && store.connectReachable !== false && !store.connectFailure,
);
const needsConnection = computed(
  () => !isLoading.value && (isError.value || !!store.connectFailure || store.connectReachable === false),
);
watch(needsConnection, (failed) => {
  if (failed) connectionExpanded.value = true;
}, { immediate: true });
watch([activeProfileId, selectedModel], () => {
  fieldSearch.value = '';
  mappedOnly.value = false;
  editingKey.value = null;
});

const displayedDecks = computed(() => [...new Set([selectedDeck.value, ...deckOptions.value].filter(Boolean))]);
const displayedKeys = computed(() => [
  ...new Set([modelKey.value, ...fieldOptions.value.map((field) => field.key)].filter((key): key is string => !!key)),
]);
const displayedModels = computed(() => [...new Set([selectedModel.value, ...modelOptions.value].filter(Boolean))]);
const hasKeyField = computed(() => !!modelKey.value?.trim());
const missingDeck = computed(
  () => isSuccess.value && !!selectedDeck.value && !deckOptions.value.includes(selectedDeck.value),
);
const missingModel = computed(
  () => isSuccess.value && !!selectedModel.value && !modelOptions.value.includes(selectedModel.value),
);

const loadFromActiveProfile = () => {
  const profile = store.activeProfile;
  if (!profile) return;

  selectedDeck.value = profile.deck ?? '';
  selectedModel.value = profile.model ?? '';
  fieldOptions.value = profile.fields?.map((f) => ({ ...f })) ?? [];
  modelKey.value = profile.key ?? null;
  ankiconnectAddress.value = profile.serverAddress ?? 'http://127.0.0.1:8765';
  openBrowserOnExport.value = profile.openBrowserOnExport !== false;
  tags.value = [...(profile.tags ?? [])];
  exportVolume.value = profile.exportVolume ?? 100;
};

let pendingSaveData: Partial<AnkiProfile> = {};

// `useTimeoutFn` cancels the pending write on unmount, which is what we want
// here: a save that lands after the user navigated away would write whatever
// the form held mid-edit, with nothing left on screen to report a failure.
const { start: scheduleSave, stop: cancelSave } = useTimeoutFn(
  async () => {
    const toSave = { ...pendingSaveData };
    if (!canEditProfile.value) {
      pendingSaveData = {};
      return;
    }
    pendingSaveData = {};
    if (Object.keys(toSave).length === 0) return;
    isSaving.value = true;
    try {
      await store.updateActiveProfile(toSave);
      useToastSuccess(t('accountSettings.anki.saved'));
    } catch (error) {
      // Autosave: the user gets no other signal that their field mapping was lost.
      handleApiError('anki:profile-save-failed', error, { toastKey: 'accountSettings.anki.profileSaveError' });
    } finally {
      isSaving.value = false;
    }
  },
  400,
  { immediate: false },
);

// Only blur starts the address timer; returning to the input cancels it.
const { start: scheduleAddressSave, stop: cancelAddressSave } = useTimeoutFn(
  async () => {
    if (!store.activeProfile || ankiconnectAddress.value === store.activeProfile.serverAddress) return;
    isSaving.value = true;
    try {
      await store.updateActiveProfile({ serverAddress: ankiconnectAddress.value });
      useToastSuccess(t('accountSettings.anki.saved'));
    } catch (error) {
      handleApiError('anki:profile-save-failed', error, { toastKey: 'accountSettings.anki.profileSaveError' });
    } finally {
      isSaving.value = false;
    }
  },
  2000,
  { immediate: false },
);

const debouncedSave = (data: Partial<AnkiProfile>) => {
  if (suppressWatchers || !canEditProfile.value) return;
  Object.assign(pendingSaveData, data);
  scheduleSave();
};

/** Append with <br> because Anki fields are HTML; preserve templates already typed or assembled from other
 * placeholders.
 */
const appendFieldPlaceholder = (fieldName: string, placeholder: string) => {
  if (!canEditProfile.value) return;
  const field = fieldOptions.value.find((field) => field.key === fieldName);
  if (!field) return;
  field.value = field.value ? `${field.value}<br>${placeholder}` : placeholder;
};

const ankiCardCss = ANKI_CARD_CSS;
const copyCardCss = () => copyToClipboard(ankiCardCss);

const switchProfile = async (profileId: string) => {
  cancelAddressSave();
  cancelSave();
  pendingSaveData = {};
  suppressWatchers = true;
  store.setActiveProfileId(profileId);
  loadFromActiveProfile();
  await nextTick();
  suppressWatchers = false;
  await fetchAndLoad();
};

const openCreateModal = () => {
  if (!canEditProfile.value) return;
  nameModalInput.value = '';
  nameModalMode.value = 'create';
  showNameModal.value = true;
};

const openRenameModal = () => {
  if (!canEditProfile.value) return;
  nameModalInput.value = store.activeProfile?.name ?? '';
  nameModalMode.value = 'rename';
  showNameModal.value = true;
};

const confirmNameModal = async () => {
  if (!canEditProfile.value) return;
  const trimmed = nameModalInput.value.trim();
  if (!trimmed) return;
  showNameModal.value = false;

  if (nameModalMode.value === 'create') {
    isSaving.value = true;
    suppressWatchers = true;
    try {
      const profile = await store.createProfile(trimmed);
      useToastSuccess(t('accountSettings.anki.saved'));
      store.setActiveProfileId(profile.id);
      loadFromActiveProfile();
      await nextTick();
      await fetchAndLoad();
    } catch (error) {
      handleApiError('anki:profile-create-failed', error, { toastKey: 'accountSettings.anki.profileSaveError' });
    } finally {
      suppressWatchers = false;
      isSaving.value = false;
    }
  } else {
    isSaving.value = true;
    try {
      await store.updateActiveProfile({ name: trimmed });
      useToastSuccess(t('accountSettings.anki.saved'));
    } catch (error) {
      handleApiError('anki:profile-rename-failed', error, { toastKey: 'accountSettings.anki.profileSaveError' });
    } finally {
      isSaving.value = false;
    }
  }
};

// Profile names are routinely Japanese, so Enter may be confirming an IME
// conversion rather than submitting -- see #399.
const nameModalEnterSubmit = useEnterSubmit(confirmNameModal);

const deleteCurrentProfile = async () => {
  if (!canEditProfile.value) return;
  const active = store.activeProfile;
  if (!active) return;

  isSaving.value = true;
  suppressWatchers = true;
  try {
    await store.deleteProfile(active.id);
    useToastSuccess(t('accountSettings.anki.saved'));
    loadFromActiveProfile();
    await nextTick();
    if (store.activeProfile) {
      await fetchAndLoad();
    }
  } catch (error) {
    handleApiError('anki:profile-delete-failed', error, { toastKey: 'accountSettings.anki.profileSaveError' });
  } finally {
    suppressWatchers = false;
    isSaving.value = false;
  }
};

/**
 * The reader's custom Yomitan term dictionaries (plus built-in JMdict), for the `{definition:<slug>}` picker.
 *
 * Failure (including 404 when custom dictionaries are switched off) is silent and leaves the list empty, which
 * hides the dictionary tab: a reader with no custom dictionaries has nothing extra to name.
 */
type UserDictionaryOption = { slug: string; name: string };
const userDictionaries = ref<UserDictionaryOption[]>([]);


// Keep the dropdown and the visual labels on the same vocabulary. Legacy templates
// can still contain {word-reading} even though new ones offer both scripts.
const placeholders = computed(() => [
  { name: 'sentence-jp', label: t('searchpage.main.buttons.jpsentence'), icon: mdiText, group: 'sentence' },
  { name: 'content_jp_highlight', label: t('searchpage.main.buttons.jpsentencehighlight'), icon: mdiFormatColorHighlight, group: 'sentence' },
  { name: 'sentence-furigana', label: t('searchpage.main.buttons.sentencefurigana'), icon: mdiText, group: 'sentence' },
  { name: 'sentence-en', label: t('searchpage.main.buttons.ensentence'), icon: mdiText, group: 'sentence' },
  { name: 'sentence-es', label: t('searchpage.main.buttons.essentence'), icon: mdiText, group: 'sentence' },
  { name: 'sentence-audio', label: t('accountSettings.anki.sentenceAudio'), icon: mdiVolumeHigh, group: 'sentence' },
  { name: 'image', label: t('accountSettings.anki.sentenceImage'), icon: mdiImage, group: 'sentence' },
  { name: 'sentence-info', label: t('searchpage.main.buttons.info'), icon: mdiText, group: 'sentence' },
  { name: 'word', label: t('searchpage.main.buttons.word'), icon: mdiText, group: 'word' },
  { name: 'word-reading-hiragana', label: t('searchpage.main.buttons.wordreadinghiragana'), icon: mdiText, group: 'word' },
  { name: 'word-reading-katakana', label: t('searchpage.main.buttons.wordreadingkatakana'), icon: mdiText, group: 'word' },
  { name: 'word-furigana', label: t('searchpage.main.buttons.wordfurigana'), icon: mdiText, group: 'word' },
  { name: 'word-surface', label: t('searchpage.main.buttons.wordsurface'), icon: mdiText, group: 'word' },
  { name: 'word-dictionary', label: t('searchpage.main.buttons.worddictionary'), icon: mdiText, group: 'word' },
  { name: 'word-audio', label: t('searchpage.main.buttons.wordaudio'), icon: mdiVolumeHigh, group: 'word' },
  { name: 'definition', label: t('searchpage.main.buttons.definition'), icon: mdiBookOpenVariant, group: 'word' },
  { name: 'definition-first', label: t('searchpage.main.buttons.definitionFirst'), icon: mdiBookOpenVariant, group: 'word' },
  { name: 'word-pitch', label: t('searchpage.main.buttons.wordpitch'), icon: mdiChartLine, group: 'word' },
  { name: 'word-pitch-num', label: t('searchpage.main.buttons.wordpitchnum'), icon: mdiNumeric, group: 'word' },
  { name: 'word-pitch-categories', label: t('searchpage.main.buttons.wordpitchcategories'), icon: mdiChartLine, group: 'word' },
  { name: 'word-frequency', label: t('searchpage.main.buttons.wordfrequency'), icon: mdiNumeric, group: 'word' },
  { name: 'word-jlpt', label: t('searchpage.main.buttons.wordjlpt'), icon: mdiNumeric, group: 'word' },
  { name: 'word-info', label: t('searchpage.main.buttons.wordinfo'), icon: mdiText, group: 'word' },
]);
const placeholderByName = computed(() => {
  const lookup = new Map(placeholders.value.map((entry) => [entry.name, entry]));
  const reading = lookup.get('word-reading-hiragana');
  if (reading) lookup.set('word-reading', { ...reading, label: t('accountSettings.anki.reading') });
  for (const dictionary of userDictionaries.value) {
    const name = `definition:${dictionary.slug}`;
    lookup.set(name, {name, label: dictionary.name, icon: mdiBookOpenVariant, group: 'word'});
  }
  return lookup;
});

const sample = ref<CardSample | null>(null);
const exampleValues = computed<Record<string, string>>(() => sample.value?.values ?? ({
  word: '勇気',
  'word-reading': 'ゆうき',
  'word-reading-hiragana': 'ゆうき',
  'word-reading-katakana': 'ユウキ',
  'word-dictionary': '勇気',
  'word-surface': '勇気',
  'word-info': '勇気 ・ ゆうき',
  'sentence-jp': '気持ちを伝える勇気なんてない',
  'sentence-en': 'I don’t have the courage to say how I feel.',
  'sentence-es': 'No tengo el valor de decirle lo que siento.',
  'sentence-info': 'I Cannot Reach You',
  definition: t('accountSettings.anki.sampleDefinition'),
  'definition-first': t('accountSettings.anki.sampleDefinition'),
  'word-pitch': 'ゆうき [1]',
  'word-pitch-num': '1',
  'word-pitch-categories': '頭高',
  'word-frequency': '2,350',
  'word-jlpt': 'N3',
}));

function fieldParts(value: string) {
  return value.split(/(\{(?:definition:[^}]+|[\w-]+)\}|<br\s*\/?>)/gi).filter(Boolean).map((raw) => {
    const name = raw.startsWith('{') && raw.endsWith('}') ? raw.slice(1,-1) : '';
    const definition = name.startsWith('definition:');
    const marker = placeholderByName.value.get(name) ?? (definition
      ? { label: name.slice('definition:'.length), icon: mdiBookOpenVariant, group: 'word' }
      : undefined);
    const lineBreak = /^<br\s*\/?>$/i.test(raw);
    const value = definition && !sample.value ? exampleValues.value.definition : exampleValues.value[name];
    return {raw, name, marker, lineBreak, sample: value};
  });
}

const fieldRows = computed(() => fieldOptions.value.map(field => ({field, parts: fieldParts(field.value)})));
const previewRows = computed(() => fieldRows.value.filter(({parts}) => parts.some(part => part.marker || part.name === 'empty')));

const design = ref<ReturnType<typeof readCardDesign>>(null);
const loadingDesign = ref(false);
const cardIndex = ref(0);
const showBack = ref(false);

watch([previewOpen, selectedModel, activeProfileId, canEditProfile, () => store.activeProfile?.serverAddress], async (_, __, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  design.value = null;
  loadingDesign.value = false;
  cardIndex.value = 0;
  showBack.value = false;
  if (!previewOpen.value || !canEditProfile.value || !selectedModel.value || missingModel.value) return;
  loadingDesign.value = true;
  try {
    const actions = ['modelTemplates', 'modelStyling'].map(action => ({
      action, version: 6, params: { modelName: selectedModel.value },
    }));
    const response = await store.executeAction('multi', { actions }, { silent: true });
    if (!cancelled) design.value = readCardDesign(response);
  } finally {
    if (!cancelled) loadingDesign.value = false;
  }
});

const exampleQuery = ref('勇気');
const sampleBusy = ref(false);
const sampleError = ref(false);
const audioError = ref(false);
const playing = ref<PreviewAudio | null>(null);
const audioMarkers = computed(() => (['word-audio', 'sentence-audio'] as const).filter(name =>
  previewRows.value.some(row => row.parts.some(part => part.name === name))));
let player: HTMLAudioElement | null = null;
let sampleRequest: AbortController | null = null;

function stopSampleAudio() {
  player?.pause();
  player = null;
  playing.value = null;
  audioError.value = false;
}

function toggleSampleAudio(name: PreviewAudio) {
  const url = sample.value?.audio[name];
  const stopping = playing.value === name;
  stopSampleAudio();
  if (stopping || !url) return;
  const audio = new Audio(url);
  player = audio;
  audio.volume = exportGain(exportVolume.value);
  playing.value = name;
  const finish = (failed: boolean) => {
    if (player !== audio) return;
    stopSampleAudio();
    audioError.value = failed;
  };
  audio.onended = () => finish(false);
  audio.onerror = () => finish(true);
  void audio.play().catch(() => finish(true));
}

async function tryExample() {
  const query = exampleQuery.value.trim();
  if (!query) return;
  stopSampleAudio();
  sampleRequest?.abort();
  const request = new AbortController();
  sampleRequest = request;
  sampleBusy.value = true;
  sampleError.value = false;
  try {
    const result = await loadCardSample(query, locale?.value ?? 'en', request.signal);
    if (request.signal.aborted) return;
    if (result) sample.value = result;
    else sampleError.value = true;
  } catch {
    if (!request.signal.aborted) sampleError.value = true;
  } finally {
    if (!request.signal.aborted) sampleBusy.value = false;
  }
}

function closeSample() {
  sampleRequest?.abort();
  sampleBusy.value = false;
  stopSampleAudio();
}
onBeforeUnmount(closeSample);
watch(previewOpen, open => {
  if (!open) closeSample();
});
watch([previewOpen, () => audioMarkers.value.length > 0], ([open, needsAudio]) => {
  if (open && needsAudio && !sample.value && !sampleBusy.value && exampleQuery.value === '勇気') void tryExample();
});
watch(audioMarkers, markers => {
  if (playing.value && !markers.includes(playing.value)) stopSampleAudio();
});
watch([activeSection, cardIndex, showBack, activeProfileId, selectedModel], stopSampleAudio);
watch(exportVolume, volume => {
  if (player) player.volume = exportGain(volume);
});

function plainSample(value = '') {
  const fragment = document.createElement('template');
  fragment.innerHTML = value;
  return fragment.content.textContent;
}

function sampleMarkup(part: ReturnType<typeof fieldParts>[number]) {
  if (part.name === 'word-audio' || part.name === 'sentence-audio') {
    return sample.value?.audio[part.name] ? '[anki:play:q:0]' : '';
  }
  if (sample.value && part.marker) {
    if (part.name === 'image') return sample.value.image ? `<img src="${escapeCardText(sample.value.image)}" alt="">` : '';
    // The formatted dictionary HTML stays inside the sandboxed Anki document.
    if (part.name.startsWith('definition') || ['word-info','word-pitch','content_jp_highlight'].includes(part.name)) return part.sample ?? '';
    return escapeCardText(part.sample ?? '');
  }
  switch (part.name) {
    case 'image': return '<img src="/assets/supporters/smart/confess.webp" alt="勇気">';
    case 'content_jp_highlight': return '気持ちを伝える<b>勇気</b>なんてない';
    case 'sentence-furigana': return '<ruby>気持<rt>きも</rt></ruby>ちを<ruby>伝<rt>つた</rt></ruby>える<ruby>勇気<rt>ゆうき</rt></ruby>なんてない';
    case 'word-furigana': return '<ruby>勇気<rt>ゆうき</rt></ruby>';
    case 'empty': return '';
    default: return part.marker ? escapeCardText(part.sample ?? '') : part.raw;
  }
}

const previewCard = computed(() => design.value?.cards[cardIndex.value]);
const previewValues = computed(() => {
  const values = new Map([
    ['Type', escapeCardText(selectedModel.value)],
    ['Deck', escapeCardText(selectedDeck.value)],
    ['Subdeck', escapeCardText(selectedDeck.value.split('::').pop() ?? '')],
    ['Tags', escapeCardText(tags.value.join(' '))],
  ]);
  for (const {field, parts} of previewRows.value) values.set(field.key, parts.map(sampleMarkup).join(''));
  return values;
});

function removeMarker(field: {value: string}, index: number) {
  if (!canEditProfile.value) return;
  const parts = fieldParts(field.value);
  if (!parts[index]?.marker) return;
  // Remove just one adjacent separator inserted by appendFieldPlaceholder.
  if (parts[index - 1]?.raw === '<br>') parts.splice(index - 1, 2);
  else parts.splice(index, parts[index + 1]?.raw === '<br>' ? 2 : 1);
  field.value = parts.map(part => part.raw).join('');
}

const visibleFields = computed(() => {
  const query = fieldSearch.value.trim().toLowerCase();
  // Keep a field mounted while the user replaces its entire value.
  return fieldRows.value.filter(({ field }) =>
    (!mappedOnly.value || field.value.trim() || editingKey.value === field.key) &&
    field.key.toLowerCase().includes(query),
  );
});

const { closeAllDropdowns } = useDropdownState();

async function loadUserDictionaries() {
  try {
    const data = await $fetch<{
      dictionaries?: Array<{ stackId: string; title: string; hasTerms: boolean; enabled: boolean; status: string }>;
      builtin?: { id: string; enabled: boolean; position: number };
    }>('/v1/user/dictionaries');
    const custom = (data.dictionaries ?? [])
      .filter((dict) => dict.hasTerms && dict.enabled && dict.status === 'ready')
      .map((dict): UserDictionaryOption => ({ slug: dict.stackId, name: dict.title }));
    if (custom.length === 0) {
      userDictionaries.value = [];
      return;
    }
    const list = [...custom];
    if (data.builtin?.enabled) {
      const pos = Math.max(0, Math.min(data.builtin.position, list.length));
      list.splice(pos, 0, { slug: data.builtin.id, name: t('accountSettings.dictionaries.builtinTitle') });
    }
    userDictionaries.value = list;
  } catch {
    userDictionaries.value = [];
  }
}

onMounted(async () => {
  isSafari.value = isSafariBrowser(navigator.userAgent);
  isMobile.value = isMobileBrowser(navigator.userAgent);
  await store.migrateFromLocalStorage();
  if (store.profiles.length === 0) {
    await store.createProfile(t('accountSettings.anki.defaultProfile'));
  }
  suppressWatchers = true;
  loadFromActiveProfile();
  await nextTick();
  suppressWatchers = false;
  await fetchAndLoad();
  // Base this on usable space after the mining sidebar, not the viewport.
  if (canEditProfile.value && fieldOptions.value.length && (fieldsPanel.value?.clientWidth ?? 0) >= 920) {
    previewOpen.value = true;
  }
  // Not awaited with the rest: the picker is an extra, and a slow or disabled
  // custom-dictionaries endpoint must not hold up the fields table.
  void loadUserDictionaries();
});

/**
 * The diagnosis, and the reason this panel is worth more than the toast it
 * replaced.
 *
 * `connectFailure` is `null` on the paths that fail before anything is attempted
 * (no active profile), so `unreachable` is the fallback -- it is the reason that
 * generic advice fits, which is exactly what an unknown failure needs.
 */
const failureReason = computed<AnkiConnectFailure>(() => store.connectFailure ?? 'unreachable');
/** On a phone or tablet nothing answers at the AnkiConnect address: the add-on runs on the reader's computer. */
const failureKey = computed(() =>
  isMobile.value && (failureReason.value === 'unreachable' || failureReason.value === 'connect_error')
    ? 'mobile'
    : failureReason.value,
);
const failureTitle = computed(() => t(`accountSettings.anki.connectFailure.${failureKey.value}.title`));
const failureBody = computed(() => t(`accountSettings.anki.connectFailure.${failureKey.value}.body`));
const showGenericTips = computed(() => failureKey.value === 'unreachable');
const showSafariNotice = computed(
  () =>
    isSafari.value &&
    !isSuccess.value &&
    isHttpAnkiAddress(ankiconnectAddress.value) &&
    store.connectFailure !== 'blocked_by_csp',
);

const fetchAndLoad = async () => {
  cancelAddressSave();
  if (!store.activeProfile) return;

  isError.value = false;
  isSuccess.value = false;
  isLoading.value = true;
  try {
    // Retry can be clicked before the address debounce fires. Persist it first
    // because AnkiConnect requests read the address from the saved profile.
    if (ankiconnectAddress.value !== store.activeProfile.serverAddress) {
      cancelSave();
      pendingSaveData = {};
      await store.updateActiveProfile({ serverAddress: ankiconnectAddress.value });
      useToastSuccess(t('accountSettings.anki.saved'));
    }
    await store.loadAnkiData();
    deckOptions.value = store.availableDecks;
    modelOptions.value = store.availableModels;
    isSuccess.value = true;
    void store.getAllTags().then((names) => {
      tagOptions.value = names ?? [];
    });
  } catch (error) {
    // AnkiConnect runs on the user's own machine; `isError` already renders the
    // "can't reach Anki" panel with setup instructions, so no toast on top of it.
    isError.value = true;
    // Expected Anki unavailability is already diagnosed by anki_connection_tested and the inline panel. Report
    // other store failures, not a locally closed or unreachable Anki instance.
    if (!isAnkiUnavailable(error)) {
      handleApiError('anki:connect-load-failed', error, { toastKey: false });
    }
  } finally {
    isLoading.value = false;
  }
};

watch(selectedModel, async (newValue, oldValue) => {
  if (suppressWatchers || !canEditProfile.value) return;
  if (newValue !== oldValue) {
    try {
      const data = await store.getAllModelFieldNames(newValue);

      // No answer is not an empty note type. Keep field mappings and do not persist the model on lookup
      // failure; executeAction reports some failures by returning rather than throwing.
      if (!data) {
        isSuccess.value = false;
        isError.value = true;
        return;
      }

      if (!canEditProfile.value || selectedModel.value !== newValue) return;
      const newFields = data.map((field: string) => {
        const existingField = fieldOptions.value.find((f) => f.key === field);
        return {
          key: field,
          value: existingField ? existingField.value : '',
        };
      });
      fieldOptions.value = newFields;
      debouncedSave({ model: newValue, fields: fieldOptions.value });
    } catch (error) {
      handleApiError('anki:model-fields-load-failed', error, {
        toastKey: 'accountSettings.anki.fieldLoadError',
        context: { 'anki.model': newValue },
      });
    }
  }
});

/** Suggest a model only during initial deck setup; changing an existing model can erase field mappings.
 * suppressWatchers also prevents profile hydration from probing Anki or choosing an unrequested model.
 */
watch(selectedDeck, async (newValue) => {
  debouncedSave({ deck: newValue || undefined });

  if (suppressWatchers || !canEditProfile.value || !newValue || selectedModel.value) return;

  const suggested = await store.mostCommonModelInDeck(newValue);

  // Re-checked after the await: the reader may have picked a model themselves
  // while Anki was answering, or moved on to a different deck entirely, and
  // either way the answer in hand is no longer about what is on screen.
  if (!canEditProfile.value || !suggested || selectedModel.value || selectedDeck.value !== newValue) return;
  if (!modelOptions.value.includes(suggested)) return;

  selectedModel.value = suggested;
});

watch(modelKey, (newValue) => {
  debouncedSave({ key: newValue ?? undefined });
});

watch(
  fieldOptions,
  (newValue) => {
    debouncedSave({ fields: [...newValue] });
  },
  { deep: true },
);

watch(openBrowserOnExport, (newValue) => {
  debouncedSave({ openBrowserOnExport: newValue });
});

watch(tags, (newValue) => {
  debouncedSave({ tags: parseAnkiTags(newValue.join(' ')) });
});

watch(exportVolume, (newValue) => {
  debouncedSave({ exportVolume: newValue });
});

watch(canEditProfile, (editable) => {
  if (editable) return;
  cancelSave();
  closeAllDropdowns();
  pendingSaveData = {};
  showNameModal.value = false;
});
</script>
<template>
  <div class="anki min-w-0">
    <header class="mb-5">
      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 class="text-2xl font-semibold tracking-tight text-ink">{{ $t('accountSettings.tabs.sync') }}</h1>
        <button
          type="button"
          class="nd-btn ms-auto"
          data-testid="anki-connection-toggle"
          :aria-expanded="connectionExpanded"
          :aria-controls="`${fieldId}-connection`"
          :disabled="isLoading"
          :title="canEditProfile ? $t('accountSettings.anki.successMessage') : $t('accountSettings.anki.syncStatus')"
          @click="connectionExpanded = !connectionExpanded"
        >
          <UiBaseIcon v-if="isLoading" :path="mdiRefresh" size="15" class="animate-spin" />
          <span v-else class="size-2 rounded-full" :class="canEditProfile ? 'bg-emerald-400' : 'bg-ink-faint'" />
          <span aria-live="polite">
            {{ isLoading ? $t('accountSettings.anki.loading') : canEditProfile ? $t('mining.leeches.ankiOnline') : $t('mining.leeches.ankiOffline') }}
          </span>
          <UiBaseIcon :path="mdiChevronDown" size="16" :class="{ 'rotate-180': connectionExpanded }" />
        </button>
      </div>
      <div v-show="connectionExpanded" :id="`${fieldId}-connection`" class="nd-settings-card mt-3 !mb-0 space-y-3 !p-4">

        <div>
          <label :for="`${fieldId}-ankiconnectAddress`" class="block mb-2 text-sm font-medium text-ink">{{ $t('accountSettings.anki.serverAddressLabel') }}</label>
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input :id="`${fieldId}-ankiconnectAddress`" v-model="ankiconnectAddress" data-testid="anki-address" :disabled="isLoading"
              @focus="cancelAddressSave" @blur="scheduleAddressSave"
              class="nd-input min-w-0 sm:flex-1" />
            <button type="button" class="nd-btn shrink-0" data-testid="anki-test-connection" :disabled="isLoading || isSaving" @click="fetchAndLoad">
              {{ $t('accountSettings.anki.testConnection') }}
            </button>
          </div>
        </div>
        <UiCallout
          v-if="showSafariNotice"
          variant="warning"
          :title="$t('accountSettings.anki.safariHttpWarningTitle')"
          data-testid="anki-safari-warning"
          role="alert">
          <p>{{ $t('accountSettings.anki.safariHttpWarningMessage') }}</p>
        </UiCallout>

        <UiCallout
          v-if="needsConnection"
          variant="warning"
          :title="failureTitle"
          role="alert">
          <p>{{ failureBody }}</p>
          <!--
            The three generic tips only for `unreachable`. Every other reason
            names its own fix above, and listing "make sure Anki is running"
            under "Anki is running and is waiting for you" is how this panel
            used to send people looking in the wrong place.
          -->
          <ol v-if="showGenericTips" class="mt-2 ps-5 list-disc">
            <li>
              {{ $t('accountSettings.anki.troubleshootingTips.ankiRunning') }}
              <a class="underline font-medium text-white" href="https://ankiweb.net/shared/info/2055492159">AnkiConnect</a>
            </li>
            <li>
              {{ $t('accountSettings.anki.troubleshootingTips.webCors') }}
            </li>
            <li>
              {{ $t('accountSettings.anki.troubleshootingTips.adBlock') }}
            </li>
          </ol>
        </UiCallout>

      </div>
    </header>

    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
      <nav class="anki-tabs nd-settings-segments flex-wrap" :aria-label="$t('accountSettings.tabs.sync')">
        <button v-if="store.activeProfile" id="anki-fields-title" type="button" :aria-pressed="activeSection === 'fields'" @click="activeSection = 'fields'">
          {{ $t('accountSettings.anki.noteFields') }}
          <span v-if="fieldOptions.length" class="ms-1 rounded bg-surface-lift px-1.5 tabular-nums" data-testid="anki-field-count"
            :aria-label="$t('accountSettings.anki.mappedCount', { n: mappedCount, total: fieldOptions.length })"
            :title="$t('accountSettings.anki.mappedCount', { n: mappedCount, total: fieldOptions.length })">
            {{ mappedCount }}/{{ fieldOptions.length }}
          </span>
        </button>
        <button v-if="store.activeProfile" type="button" :aria-pressed="activeSection === 'export'" @click="activeSection = 'export'">
          {{ $t('accountSettings.anki.exportOptions') }}
        </button>
        <button type="button" :aria-pressed="activeSection === 'style' || !store.activeProfile" @click="activeSection = 'style'">
          {{ $t('accountSettings.anki.cardStylingTitle') }}
        </button>
      </nav>
      <SearchDropdownContainer v-if="store.profiles.length" dropdown-id="anki-profile" root-class="relative inline-flex min-w-0 max-w-full ms-auto"
        dropdown-container-class="absolute end-0 top-full z-50 mt-1 w-56 max-w-[60vw]">
        <template #default="{ isOpen, toggle, dropdownId }">
          <button :id="dropdownId" type="button" data-testid="anki-profile-toggle"
            class="nd-btn !h-9 min-w-0 max-w-full"
            :aria-expanded="isOpen" :disabled="isSaving || isLoading" @click="toggle">
            <span class="shrink-0 font-normal text-ink-muted">{{ $t('accountSettings.anki.profile') }}</span>
            <span class="max-w-40 truncate">{{ store.activeProfile?.name ?? '—' }}</span>
            <UiBaseIcon :path="mdiChevronDown" size="16" class="shrink-0" :class="{ 'rotate-180': isOpen }" />
          </button>
        </template>
        <template #content>
          <div class="max-h-48 overflow-y-auto">
            <button v-for="profile in store.profiles" :key="profile.id" type="button"
              class="nd-menu-item justify-between" :class="{ 'is-selected': profile.id === activeProfileId }"
              :aria-pressed="profile.id === activeProfileId" :disabled="isSaving || isLoading"
              @click="profile.id !== activeProfileId && switchProfile(profile.id)">
              <span class="truncate" :title="profile.name">{{ profile.name }}</span>
              <UiBaseIcon v-if="profile.id === activeProfileId" :path="mdiCheck" size="16" class="shrink-0" />
            </button>
          </div>
          <div class="mt-1.5 border-t border-line-subtle pt-1.5">
            <button type="button" class="nd-menu-item" :disabled="isSaving || !canEditProfile" @click="openCreateModal">
              <UiBaseIcon :path="mdiPlus" size="16" />
              {{ $t('accountSettings.anki.newProfile') }}
            </button>
            <button type="button" class="nd-menu-item" :disabled="isSaving || !canEditProfile" @click="openRenameModal">
              <UiBaseIcon :path="mdiPencil" size="16" />
              {{ $t('accountSettings.anki.renameProfile') }}
            </button>
            <button v-if="store.profiles.length > 1" type="button" class="nd-menu-item is-danger"
              :disabled="isSaving || !canEditProfile" @click="deleteCurrentProfile">
              <UiBaseIcon :path="mdiDelete" size="16" />
              {{ $t('accountSettings.anki.deleteProfile') }}
            </button>
          </div>
        </template>
      </SearchDropdownContainer>
    </div>

    <fieldset v-if="store.activeProfile" v-show="activeSection !== 'style'" :disabled="!canEditProfile" class="min-w-0" data-testid="anki-config">
      <legend class="sr-only">{{ $t('accountSettings.anki.ankiConfig') }}</legend>
      <div :class="{ 'nd-settings-group': activeSection === 'export' }">
        <div v-show="activeSection === 'fields'" class="anki-destination grid gap-3 pb-1">
          <div class="min-w-0">
            <label :for="`${fieldId}-selectedDeck`" class="mb-1.5 block text-xs font-medium text-ink-muted">{{ $t('accountSettings.anki.deckLabel') }}</label>
            <select :id="`${fieldId}-selectedDeck`" v-model="selectedDeck" data-testid="anki-deck-select"
              class="nd-select !h-9 w-full min-w-0 truncate">
              <option value="">{{ $t('accountSettings.anki.selectDeck') }}</option>
              <option v-for="(option, index) in displayedDecks" :key="index" :value="option">
                {{ option }}
              </option>
            </select>
            <p
              v-if="missingDeck"
              data-testid="anki-missing-deck-warning"
              role="alert"
              class="mt-1.5 text-sm text-amber-800 dark:text-amber-200">
              {{ $t('accountSettings.anki.missingDeckWarning', { deck: selectedDeck }) }}
            </p>
          </div>
          <div class="min-w-0">
            <label :for="`${fieldId}-selectedModel`" class="mb-1.5 block text-xs font-medium text-ink-muted">{{ $t('accountSettings.anki.modelLabel') }}</label>
            <select :id="`${fieldId}-selectedModel`" v-model="selectedModel" data-testid="anki-model-select"
              class="nd-select !h-9 w-full min-w-0 truncate">
              <option value="">{{ $t('accountSettings.anki.selectModel') }}</option>
              <option v-for="(option, index) in displayedModels" :key="index" :value="option">
                {{ option }}
              </option>
            </select>
            <p
              v-if="missingModel"
              data-testid="anki-missing-model-warning"
              role="alert"
              class="mt-1.5 text-sm text-amber-800 dark:text-amber-200">
              {{ $t('accountSettings.anki.missingModelWarning', { model: selectedModel }) }}
            </p>
          </div>
          <div class="min-w-0">
            <label :for="`${fieldId}-modelKey`" class="mb-1.5 block text-xs font-medium text-ink-muted">{{ $t('accountSettings.anki.keyFieldLabel') }}</label>
            <select :id="`${fieldId}-modelKey`" v-model="modelKey" data-testid="anki-key-field-select"
              class="nd-select !h-9 w-full min-w-0 truncate">
              <option :value="null">{{ $t('accountSettings.anki.selectKeyField') }}</option>
              <option v-for="(option, index) in displayedKeys" :key="index" :value="option">
                {{ option }}
              </option>
            </select>
          </div>
        </div>
        <UiCallout
          v-if="selectedModel && !hasKeyField && activeSection === 'fields'"
          variant="warning"
          :title="$t('accountSettings.anki.keyFieldRequiredTitle')"
          data-testid="anki-key-field-warning"
          role="alert"
          class="my-4">
          <p>{{ $t('accountSettings.anki.keyFieldRequiredMessage') }}</p>
        </UiCallout>
        <div v-show="activeSection === 'export'" class="nd-settings-item">
          <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(10rem,auto)]">
            <div class="min-w-0">
              <label :for="`${fieldId}-tags`" class="mb-1.5 block text-sm font-medium text-ink">{{ $t('accountSettings.anki.tagsLabel') }}</label>
              <UiTagInput :id="`${fieldId}-tags`" v-model="tags" data-testid="anki-tags" :disabled="!canEditProfile"
                :suggestions="tagOptions" :placeholder="$t('accountSettings.anki.tagsPlaceholder')"
                :remove-label="(tag: string) => $t('accountSettings.anki.removeTag', { tag })" />
            </div>
            <div class="min-w-0">
              <label :for="`${fieldId}-exportVolume`" class="mb-1.5 block text-sm font-medium text-ink">{{ $t('accountSettings.anki.exportVolumeLabel') }}</label>
              <select :id="`${fieldId}-exportVolume`" v-model.number="exportVolume" data-testid="anki-export-volume"
                :disabled="!canEditProfile" class="nd-select w-full min-w-0 truncate">
                <option v-for="volume in EXPORT_VOLUMES" :key="volume" :value="volume">{{ volume }}%</option>
              </select>
            </div>
          </div>
          <label class="mt-4 flex cursor-pointer items-center justify-between gap-4 text-sm text-ink">
            <input v-model="openBrowserOnExport" :disabled="!canEditProfile" type="checkbox" class="nd-settings-switch order-last" />
            {{ $t('accountSettings.anki.openBrowserOnExport') }}
          </label>
        </div>
      </div>
    </fieldset>


    <section v-if="store.activeProfile" v-show="activeSection === 'fields'" ref="fieldsPanel" aria-labelledby="anki-fields-title" class="note-fields min-w-0" :class="{ 'mt-3': !fieldOptions.length }">
      <div :class="{ 'preview-grid': previewOpen }">
        <div v-if="fieldOptions.length" class="field-tools flex flex-wrap items-center gap-2 bg-background py-3">
          <div class="relative min-w-0 flex-1 basis-48">
            <UiBaseIcon :path="mdiMagnify" size="16" class="pointer-events-none absolute start-3 top-2.5 text-ink-muted" />
            <input
              v-model="fieldSearch"
              type="search"
              data-testid="anki-field-search"
              class="nd-input !h-9 !rounded-full !ps-9 w-full"
              :placeholder="$t('accountSettings.anki.searchFields')"
              :aria-label="$t('accountSettings.anki.searchFields')"
            />
          </div>
          <label class="inline-flex shrink-0 cursor-pointer items-center gap-2 px-2 text-sm text-ink-muted hover:text-ink">
            <input v-model="mappedOnly" type="checkbox" data-testid="anki-mapped-only" class="nd-settings-switch" />
            {{ $t('accountSettings.anki.mappedOnly') }}
          </label>
          <button
            type="button"
            data-testid="anki-preview-toggle"
            class="nd-btn !h-9 shrink-0"
            :class="{ '!bg-surface-lift !text-ink': previewOpen }"
            :aria-expanded="previewOpen"
            aria-controls="anki-note-example"
            @click="previewOpen = !previewOpen"
          >
            <UiBaseIcon :path="mdiEye" size="16" />
            {{ $t('accountSettings.anki.preview') }}
          </button>
        </div>
        <aside v-if="previewOpen" id="anki-note-example" data-testid="anki-preview" class="note-example min-w-0 self-start">
          <div class="rounded-[0.875rem] border border-line-subtle bg-surface p-3">
            <div class="flex items-center justify-between gap-2">
              <select v-if="design && design.cards.length > 1" v-model.number="cardIndex" :aria-label="$t('accountSettings.anki.cardTemplate')"
                class="nd-select min-w-0 flex-1 truncate !h-8 !py-0 !ps-2 !pe-7 !text-xs" @change="showBack = false">
                <option v-for="(card, index) in design.cards" :key="card.name" :value="index">{{ card.name }}</option>
              </select>
              <h3 v-else class="min-w-0 truncate text-sm font-semibold text-ink">{{ design?.cards[0]?.name ?? $t('accountSettings.anki.preview') }}</h3>
              <button type="button" class="nd-btn ms-auto !size-7 !p-0" :aria-label="$t('adminLayout.close')" @click="previewOpen = false">
                <UiBaseIcon :path="mdiClose" size="16" />
              </button>
            </div>
            <form class="mt-3 flex min-w-0 items-center gap-2" @submit.prevent="tryExample">
              <div class="relative min-w-0 flex-1">
                <input v-model="exampleQuery" type="search" lang="ja" maxlength="64" data-testid="anki-example-query"
                  class="nd-input !h-8 !pe-9 !text-sm" :aria-label="$t('accountSettings.anki.tryWord')"
                  :placeholder="$t('accountSettings.anki.tryWord')" />
                <button type="submit" data-testid="anki-example-submit" :disabled="!exampleQuery.trim() || sampleBusy"
                  class="absolute end-0 top-0 flex size-8 cursor-pointer items-center justify-center text-ink-muted hover:text-brand"
                  :aria-label="$t('accountSettings.anki.tryWord')" :title="$t('accountSettings.anki.tryWord')">
                  <UiBaseIcon :path="sampleBusy ? mdiRefresh : mdiMagnify" :class="{ 'animate-spin': sampleBusy }" size="16" />
                </button>
              </div>
              <button v-for="name in audioMarkers" :key="name" type="button" :data-testid="'anki-' + name"
                class="nd-btn !h-8 !px-2 !text-xs" :aria-pressed="playing === name"
                :class="{ '!border-brand !text-brand': playing === name }"
                :disabled="sampleBusy || !sample?.audio[name]"
                :title="sample?.audio[name] ? placeholderByName.get(name)?.label : $t('accountSettings.anki.noRecording')"
                @click="toggleSampleAudio(name)">
                <UiBaseIcon :path="playing === name ? mdiStop : mdiVolumeHigh" size="15" />
                {{ name === 'word-audio' ? $t('accountSettings.anki.audioWord') : $t('accountSettings.anki.audioSentence') }}
              </button>
            </form>
            <p v-if="sampleError || audioError" role="status" class="mt-2 text-xs text-amber-700 dark:text-amber-300">
              {{ sampleError ? $t('accountSettings.anki.sampleMissing') : $t('accountSettings.anki.noRecording') }}
            </p>
            <p v-else-if="!sampleBusy && audioMarkers.some(name => !sample?.audio[name])" class="mt-2 text-xs text-ink-muted">
              {{ $t('accountSettings.anki.noRecording') }} · {{ audioMarkers.filter(name => !sample?.audio[name]).map(name => placeholderByName.get(name)?.label).join(', ') }}
            </p>
            <div v-if="loadingDesign" role="status" class="mt-4 text-sm text-ink-muted">{{ $t('accountSettings.anki.loadingTemplate') }}</div>
            <div v-else-if="design && previewCard" class="mt-3 space-y-3">
              <AnkiCardPreview v-model:back="showBack" :card="previewCard" :css="design.css"
                :values="previewValues" :ordinal="cardIndex + 1" />
              <p class="text-xs leading-relaxed text-ink-muted">{{ $t('accountSettings.anki.cardSample') }}</p>
            </div>
            <template v-else>
              <p class="mt-1 text-xs leading-relaxed text-ink-muted">{{ $t('accountSettings.anki.previewHint') }}</p>
              <dl v-if="previewRows.length" class="mt-4 space-y-4 rounded-lg bg-background p-4">
                <div v-for="{field, parts} in previewRows" :key="field.key" class="break-words">
                  <dt class="mb-1 text-xs font-medium text-ink-muted">{{ field.key }}</dt>
                  <dd class="text-sm leading-relaxed text-ink">
                    <template v-for="(part, index) in parts" :key="index">
                      <br v-if="part.lineBreak" />
                      <template v-else-if="part.name === 'image'">
                        <img v-if="!sample || sample.image" :src="sample ? sample.image : '/assets/supporters/smart/confess.webp'" alt=""
                          class="my-1 aspect-video w-full rounded-md object-cover" />
                      </template>
                      <span v-else-if="part.name === 'sentence-audio' || part.name === 'word-audio'" class="inline-flex items-center gap-1 text-xs text-ink-muted">
                        <UiBaseIcon :path="mdiVolumeHigh" size="15" />{{ part.marker?.label }}
                      </span>
                      <span v-else-if="sample && part.marker">{{ plainSample(part.sample) }}</span>
                      <span v-else-if="part.name === 'content_jp_highlight'" lang="ja">気持ちを伝える<strong class="text-brand">勇気</strong>なんてない</span>
                      <span v-else-if="part.name === 'sentence-furigana'" lang="ja"><ruby>気持<rt>きも</rt></ruby>ちを<ruby>伝<rt>つた</rt></ruby>える<ruby>勇気<rt>ゆうき</rt></ruby>なんてない</span>
                      <ruby v-else-if="part.name === 'word-furigana'" lang="ja">勇気<rt>ゆうき</rt></ruby>
                      <span v-else-if="part.name === 'empty'" class="text-ink-muted">—</span>
                      <span v-else-if="part.marker" :class="{ 'text-2xl font-semibold': part.name === 'word' }">{{ part.sample }}</span>
                      <span v-else>{{ part.raw }}</span>
                    </template>
                  </dd>
                </div>
              </dl>
              <p v-else class="mt-4 text-sm text-ink-muted">{{ $t('accountSettings.anki.previewEmpty') }}</p>
            </template>
          </div>
        </aside>
        <div class="nd-settings-group nd-settings-table-wrap min-w-0">
          <table v-if="visibleFields.length" class="nd-settings-table block w-full table-fixed md:table">
            <thead class="hidden md:table-header-group">
              <tr>
                <th scope="col" class="w-[30%] rounded-ss-lg">{{ $t('accountSettings.anki.fieldColumn') }}</th>
                <th scope="col" class="rounded-se-lg">{{ $t('accountSettings.anki.contentColumn') }}</th>
              </tr>
            </thead>
            <tbody class="block md:table-row-group">
              <tr
                v-for="{field: item, parts} in visibleFields"
                :key="item.key"
                data-testid="anki-field-row"
                :data-field="item.key"
                class="block border-b border-line-subtle last:border-0 md:table-row md:border-0"
              >
                <td class="block break-words font-medium max-md:!pe-0 max-md:!border-0 max-md:!pb-1 md:table-cell md:!py-1.5">
                  <span :class="item.value.trim() ? 'text-ink' : 'text-ink-muted'">{{ item.key }}</span>
                </td>
                <td class="block max-md:!border-0 max-md:!pt-0 md:table-cell md:!py-1.5">
                  <SearchDropdownContainer
                    :inert="!canEditProfile"
                    dropdownId="nd-dropdown-with-header"
                    rootClass="relative flex items-center min-w-0 rounded-lg border border-line-subtle bg-background hover:border-hairline focus-within:!border-brand"
                    teleport teleport-align="end"
                    :menu-style="{ maxWidth: 'calc(100vw - 2rem)' }"
                    dropdownContainerClass="w-[26rem]">
                    <template #default="{ isOpen, toggle }">
                      <div class="template-input relative min-w-0 flex-1">
                        <input v-model="item.value" data-testid="anki-field-value"
                          class="h-8 w-full rounded-s-lg border-0 bg-transparent ps-3 pe-1 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-ink-faint focus:ring-0"
                          :aria-label="item.key" :disabled="!canEditProfile" :spellcheck="false"
                          :placeholder="canEditProfile ? $t('accountSettings.anki.addContent') : '—'"
                          type="text" @focus="editingKey = item.key; isOpen || toggle()" @blur="editingKey = null" />
                        <div v-if="parts.some(part => part.marker)" class="marker-list pointer-events-none flex min-h-8 flex-wrap items-center gap-1.5 px-1.5 py-1">
                          <template v-for="(part, index) in parts" :key="index">
                            <span v-if="part.marker" :title="part.raw" data-testid="anki-marker"
                              class="inline-flex max-w-full items-center gap-1 rounded-md bg-ink/[0.08] py-0.5 ps-2 pe-1 text-xs font-medium text-ink">
                              <UiBaseIcon :path="part.marker.icon" size="14" class="shrink-0 text-ink-muted" />
                              <span class="truncate">{{ part.marker.label }}</span>
                              <button v-if="canEditProfile" type="button"
                                class="pointer-events-auto relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-muted hover:bg-ink/10 hover:text-ink"
                                :aria-label="$t('accountSettings.anki.removeMarker', { name: part.marker.label })"
                                @click.stop="removeMarker(item, index)">
                                <UiBaseIcon :path="mdiClose" size="13" />
                              </button>
                            </span>
                            <span v-else-if="!part.lineBreak" class="break-all font-mono text-xs text-ink-muted">{{ part.raw }}</span>
                          </template>
                        </div>
                      </div>
                      <SearchDropdownMainButton
                        dropdownId="nd-dropdown-with-header"
                        :aria-label="`${$t('accountSettings.anki.addContent')} · ${item.key}`"
                        dropdownButtonClass="flex items-center self-stretch px-2.5 rounded-e-lg text-ink-muted hover:text-ink focus:outline-none" />
                    </template>
                    <template #content>
                      <AnkiMarkerPicker
                        :entries="placeholders"
                        :dictionaries="userDictionaries"
                        :value="item.value"
                        @pick="appendFieldPlaceholder(item.key, '{' + $event + '}')"
                      />
                      </template>
                    </SearchDropdownContainer>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else-if="isLoading" role="status" class="p-6 text-center text-sm text-ink-muted">{{ $t('accountSettings.anki.loadingMessage') }}</p>
          <div v-else-if="fieldOptions.length" class="px-4 py-6 text-center text-sm text-ink-muted" role="status">
            {{ $t('accountSettings.anki.noFieldsFound') }}
            <button type="button" class="nd-btn ms-2 !h-8" @click="fieldSearch = ''; mappedOnly = false">{{ $t('accountSettings.anki.clearSearch') }}</button>
          </div>
          <div v-else class="p-6 text-center text-sm">
            <p class="font-medium text-ink">{{ $t('accountSettings.anki.noFieldsFound') }}</p>
            <p class="mt-1 text-ink-muted">{{ $t('accountSettings.anki.noFieldsMessage') }}</p>
          </div>
        </div>
      </div>
    </section>

    <section v-show="activeSection === 'style' || !store.activeProfile" class="nd-settings-group" :aria-label="$t('accountSettings.anki.cardStylingTitle')">
      <div class="nd-settings-item">
        <p class="mb-3 text-sm text-ink-muted">{{ $t('accountSettings.anki.cardStylingHelp') }}</p>
        <div class="relative">
          <pre
            class="max-h-64 overflow-auto rounded-lg bg-input-background p-3 text-xs text-ink whitespace-pre"><code>{{ ankiCardCss }}</code></pre>
          <button type="button" @click="copyCardCss"
            class="nd-btn absolute top-2 end-2 !h-8">
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path :d="mdiContentCopy" fill="currentColor" />
            </svg>
            {{ $t('searchpage.main.buttons.copyclipboard') }}
          </button>
        </div>
      </div>
    </section>

    <CommonBaseModal
      :open="showNameModal"
      z-index-class="z-50"
      overlay-class="items-center justify-center bg-fixed-black/60"
      panel-class="bg-background border border-hairline rounded-lg p-6 w-full max-w-sm shadow-xl"
      labelledby="nd-anki-profile-name-title"
      @close="showNameModal = false"
    >
      <h3 id="nd-anki-profile-name-title" class="text-lg font-semibold text-ink mb-4">
        {{ nameModalMode === 'create' ? $t('accountSettings.anki.newProfile') : $t('accountSettings.anki.renameProfile') }}
      </h3>
      <input
        v-model="nameModalInput"
        data-autofocus
        type="text"
        :placeholder="$t('accountSettings.anki.profileNamePlaceholder')"
        class="nd-input"
        v-on="nameModalEnterSubmit"
      />
      <div class="flex justify-end gap-2 mt-4">
        <button type="button"
          class="nd-btn"
          @click="showNameModal = false"
        >
          {{ $t('accountSettings.anki.modal.cancel') }}
        </button>
        <button type="button"
          class="nd-btn-accent"
          :disabled="!nameModalInput.trim()"
          @click="confirmNameModal"
        >
          {{ nameModalMode === 'create' ? $t('accountSettings.anki.newProfile') : $t('accountSettings.anki.modal.save') }}
        </button>
      </div>
    </CommonBaseModal>
  </div>
</template>

<style scoped>
/* The native input remains the click and keyboard target. Only its presentation
   changes, so mixed HTML and placeholders keep their exact saved value. */
.template-input:has(.marker-list) > input:not(:focus) {
  position: absolute;
  inset: 0;
  height: 100%;
  opacity: 0;
  cursor: text;
}

.template-input > input:focus + .marker-list {
  display: none;
}

.anki,
.note-fields {
  container-type: inline-size;
}

.anki-destination {
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 0.8fr);
}

@container (max-width: 40rem) {
  .anki-destination {
    grid-template-columns: minmax(0, 1fr);
  }
}

.preview-grid {
  display: grid;
  column-gap: 1rem;
  align-items: start;
}

.note-example {
  margin-bottom: 0.75rem;
  max-height: 75dvh;
  overflow-y: auto;
}

.anki-tabs > button {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}

@container (max-width: 38rem) {
  .anki-tabs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    align-items: stretch;
  }

  .anki-tabs > button {
    flex-wrap: wrap;
  }

  .field-tools > div {
    flex-basis: 100%;
  }
}

@container (min-width: 48rem) {
  .field-tools {
    position: sticky;
    top: 0;
    z-index: 20;
    padding-block: 0.75rem;
  }

  tr {
    scroll-margin-top: 4rem;
  }

  .preview-grid {
    grid-template-columns: minmax(0, 1fr) clamp(20rem, 37%, 34rem);
    grid-template-rows: auto 1fr;
  }

  .note-example {
    grid-column: 2;
    grid-row: 1 / span 2;
    position: sticky;
    margin-top: 0.75rem;
    top: 0.75rem;
    max-height: calc(100dvh - 6rem);
  }
}
</style>
