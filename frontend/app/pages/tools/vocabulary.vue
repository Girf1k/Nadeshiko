<script setup lang="ts">
import {
  mdiAlertCircleOutline,
  mdiArrowRight,
  mdiBookOpenPageVariantOutline,
  mdiChartBar,
  mdiCheck,
  mdiClose,
  mdiCloudUploadOutline,
  mdiConnection,
  mdiContentCopy,
  mdiCreationOutline,
  mdiDatabaseOutline,
  mdiDeleteOutline,
  mdiDownloadOutline,
  mdiFileDocumentOutline,
  mdiKeyOutline,
  mdiLayersOutline,
  mdiMagnify,
  mdiPlaylistCheck,
  mdiPlus,
  mdiRefresh,
  mdiSync,
  mdiTuneVariant,
  mdiUnfoldMoreHorizontal,
} from '@mdi/js';
import VocabularyPreferences from '~/components/user/VocabularyPreferences.vue';
import AdminUiBadge from '~/components/admin/ui/Badge.vue';
import AdminUiEmpty from '~/components/admin/ui/Empty.vue';
import AdminUiPagination from '~/components/admin/ui/Pagination.vue';
import SearchDropdownContainer from '~/components/search/dropdown/DropdownContainer.vue';
import { useVocabulary, type VocabStateName, type WordSetItem } from '~/composables/useVocabulary';
import { lowMatchPercent, pickWordField, sampleFieldNames } from '~/utils/ankiVocabField';

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const {
  overview,
  wordSets,
  unmatched,
  loading,
  working,
  ankiProgress,
  hasProfile,
  loadOverview,
  loadWordSets,
  loadUnmatched,
  setBootstrapRank,
  subscribeWordSet,
  markWord,
  markWordsBulk,
  importJitenFile,
  importTextList,
  importJpdb,
  importWaniKani,
  importFromAnkiConnect,
  saveAlias,
  dismissNonWordUnmatched,
  clearSource,
  resetAll,
} = useVocabulary();

type MainTab = 'words' | 'sets' | 'sources' | 'preferences';
type ImportSource = null | 'anki' | 'jpdb' | 'wanikani' | 'frequency' | 'jiten' | 'text';

const route = useRoute();
const router = useRouter();
function tabFor(value:unknown): MainTab {
  return value === 'preferences' || value === 'sets' || value === 'sources' ? value : 'words';
}
const activeTab = ref<MainTab>(tabFor(route.query.tab));
watch(() => route.query.tab, (tab) => {
  activeTab.value = tabFor(tab);
});
const activeImport = ref<ImportSource>(null);
const skippedOnboarding = ref(false);
const banner = ref<{ kind: 'ok' | 'err'; text: string } | null>(null);

// Modals
const showAddModal = ref(false);
const addModalTab = ref<'lookup' | 'import'>('lookup');
const showExportModal = ref(false);

// Show the focused first-time onboarding whenever the user has 0 words and hasn't skipped it.
const showOnboarding = computed(() => activeTab.value === 'words' && Boolean(overview.value) && !hasProfile.value && !skippedOnboarding.value);

const pageTitle = computed(() => {
  if (showOnboarding.value || activeTab.value === 'preferences') return t('accountSettings.tabs.vocabulary');
  if (activeTab.value === 'words') return t('vocabulary.tabs.myWords');
  if (activeTab.value === 'sets') return t('vocabulary.tabs.wordSets');
  return t('vocabulary.tabs.sources');
});

const totalWordsCount = computed(() => {
  const c = overview.value?.counts;
  if (!c) return 0;
  return c.known + c.learning + c.ignored;
});

const totalUnmatched = computed(() =>
  Object.values(overview.value?.unmatchedByReason ?? {}).reduce((sum, n) => sum + n, 0),
);

function formatSourceLabel(source: string, label?: string | null): string {
  if (label) return label;
  const map: Record<string, string> = {
    manual: t('vocabulary.sources.manual'),
    anki: 'Anki',
    jiten: 'Jiten',
    text: t('vocabulary.sources.text'),
    export: t('vocabulary.sources.export'),
    frequency: t('vocabulary.sources.frequency'),
    word_set: t('vocabulary.wordSets.title'),
    jpdb: 'JPDB',
    wanikani: 'WaniKani',
  };
  return map[source] ?? source;
}

const subscribedWordSets = computed(() => wordSets.value.filter((ws) => ws.subscriptionState !== null));

const lastAnkiSyncLabel = computed(() => {
  const raw = overview.value?.ankiConfig?.last_refresh_at;
  if (!raw) return null;
  const diffMin = Math.max(0, Math.round((Date.now() - Date.parse(raw)) / 60_000));
  if (diffMin < 2) return t('vocabulary.ankiDetect.syncedJustNow');
  if (diffMin < 60) return t('vocabulary.ankiDetect.syncedMinutesAgo', { n: diffMin });
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return t('vocabulary.ankiDetect.syncedHoursAgo', { n: diffHours });
  return t('vocabulary.ankiDetect.syncedDaysAgo', { n: Math.round(diffHours / 24) });
});

const currentOrigin = computed(() => (import.meta.client ? window.location.origin : 'https://nadeshiko.co'));
const copiedOrigin = ref(false);
async function copyOrigin() {
  if (!import.meta.client) return;
  try {
    await navigator.clipboard.writeText(`"${currentOrigin.value}"`);
    copiedOrigin.value = true;
    setTimeout(() => {
      copiedOrigin.value = false;
    }, 1800);
  } catch {
    // Ignore clipboard errors.
  }
}

// ============================================================
// TAB: SOURCES (AnkiConnect, Frequency, Jiten JSON, Text/TSV)
// ============================================================
const bootstrapSlider = ref(0);

const LEVEL_PRESETS = [
  { key: 'n5', rank: 800, setSlug: 'jlpt-n5' },
  { key: 'n4', rank: 1500, setSlug: 'jlpt-n4' },
  { key: 'n3', rank: 3500, setSlug: 'jlpt-n3' },
  { key: 'advanced', rank: 6000, setSlug: null },
] as const;

async function applyPreset(preset: (typeof LEVEL_PRESETS)[number]) {
  banner.value = null;
  bootstrapSlider.value = preset.rank;
  await setBootstrapRank(preset.rank);
  if (preset.setSlug) {
    const ws = wordSets.value.find((w) => w.slug === preset.setSlug);
    if (ws && ws.subscriptionState !== 'known') await subscribeWordSet(ws.id, 'known');
  }
  activeImport.value = null;
  activeTab.value = 'words';
  void loadMyWords();
  banner.value = { kind: 'ok', text: t('vocabulary.presets.applied', { n: formatNumber(preset.rank) }) };
}

async function applyCustomSlider() {
  banner.value = null;
  await setBootstrapRank(bootstrapSlider.value > 0 ? bootstrapSlider.value : null);
  void loadMyWords();
  banner.value = {
    kind: 'ok',
    text:
      bootstrapSlider.value > 0
        ? t('vocabulary.presets.applied', { n: formatNumber(bootstrapSlider.value) })
        : t('vocabulary.bootstrap.off'),
  };
}

async function onJitenUpload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  banner.value = null;
  const res = await importJitenFile(file);
  if (res) {
    activeImport.value = null;
    activeTab.value = 'words';
    void loadMyWords();
    banner.value = { kind: 'ok', text: t('vocabulary.importSummaryJiten', { matched: formatNumber(res.matched) }) };
  }
  input.value = '';
}

// Text / Anki .txt / CSV import
const textImportContent = ref('');
const textImportState = ref<'known' | 'learning' | 'ignored'>('known');
const textImportReplace = ref(false);

async function onTextFileUpload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  textImportContent.value = await file.text();
  input.value = '';
}

async function runTextImport() {
  if (!textImportContent.value.trim()) return;
  banner.value = null;
  const res = await importTextList({
    text: textImportContent.value,
    state: textImportState.value,
    replace: textImportReplace.value,
  });
  if (res) {
    activeImport.value = null;
    activeTab.value = 'words';
    void loadMyWords();
    banner.value = {
      kind: 'ok',
      text: t('vocabulary.importSummaryText', {
        matched: formatNumber(res.matched),
        unmatched: formatNumber(res.unmatched + res.ambiguous),
      }),
    };
    textImportContent.value = '';
  }
}

// JPDB import state
const jpdbApiKey = ref('');
const jpdbReviewsFile = ref<File | null>(null);

function onJpdbFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  jpdbReviewsFile.value = input.files?.[0] ?? null;
}

async function runJpdbImport() {
  if (!jpdbApiKey.value.trim() && !jpdbReviewsFile.value) return;
  banner.value = null;
  const res = await importJpdb({
    apiKey: jpdbApiKey.value.trim() || undefined,
    reviewsFile: jpdbReviewsFile.value,
  });
  if (res) {
    jpdbApiKey.value = '';
    jpdbReviewsFile.value = null;
    activeImport.value = null;
    activeTab.value = 'words';
    void loadMyWords();
    banner.value = {
      kind: 'ok',
      text: t('vocabulary.importSummaryJpdb', {
        matched: formatNumber(res.matched),
        unmatched: formatNumber(res.unmatched + res.ambiguous),
      }),
    };
  }
}

// WaniKani import state
const wanikaniApiKey = ref('');
const wanikaniMinKnownStage = ref(5);
const wanikaniIncludeLearning = ref(true);

async function runWaniKaniImport() {
  if (!wanikaniApiKey.value.trim()) return;
  banner.value = null;
  const res = await importWaniKani({
    apiKey: wanikaniApiKey.value.trim(),
    minKnownStage: wanikaniMinKnownStage.value,
    includeLearning: wanikaniIncludeLearning.value,
  });
  if (res) {
    wanikaniApiKey.value = '';
    activeImport.value = null;
    activeTab.value = 'words';
    void loadMyWords();
    banner.value = {
      kind: 'ok',
      text: t('vocabulary.importSummaryWaniKani', {
        matched: formatNumber(res.matched),
        unmatched: formatNumber(res.unmatched + res.ambiguous),
      }),
    };
  }
}

// Guided AnkiConnect state
const ankiServer = ref('http://127.0.0.1:8765');
const ankiStatus = ref<'idle' | 'checking' | 'connected' | 'offline'>('idle');
const ankiDecks = ref<Array<{ name: string; count: number }>>([]);
const ankiModels = ref<string[]>([]);
const ankiFields = ref<string[]>([]);
const selectedDecks = ref<string[]>([]);
const selectedModel = ref('');
const ankiWordField = ref('Expression');
const ankiReadingField = ref('Reading');
const ankiCustomQuery = ref('');
const ankiMatureDays = ref(21);
const ankiExcludeNew = ref(true);
const ankiExcludeSuspended = ref(true);
const ankiDeckCardCount = ref<number | null>(null);
const ankiSampleValues = ref<string[]>([]);
/** Match percentage of the last import when it matched so little that the word field is probably wrong. */
const ankiLowMatch = ref<number | null>(null);
/** Notes read to guess the word field, spread across the selection so every note type shows up. */
const ANKI_SAMPLE_SIZE = 30;

const PREFERRED_WORD_FIELDS = ['Expression', 'Word', 'Vocab', 'VocabKanji', 'TargetWord', 'Front'];
const PREFERRED_READING_FIELDS = ['Reading', 'ExpressionReading', 'VocabFurigana', 'ExpressionFurigana'];

function buildAnkiQuery(): string {
  const parts: string[] = [];
  if (ankiCustomQuery.value.trim()) {
    parts.push(ankiCustomQuery.value.trim());
  } else {
    if (selectedDecks.value.length === 1) parts.push(`deck:"${selectedDecks.value[0]}"`);
    else if (selectedDecks.value.length > 1) parts.push(`(${selectedDecks.value.map((d) => `deck:"${d}"`).join(' OR ')})`);
    if (selectedModel.value) parts.push(`note:"${selectedModel.value}"`);
  }
  if (ankiExcludeNew.value) parts.push('-is:new');
  if (ankiExcludeSuspended.value) parts.push('-is:suspended');
  return parts.join(' ') || 'deck:*';
}

// A changed selection or field is a new attempt: the warning was about the last one.
watch([ankiWordField, selectedDecks, ankiCustomQuery, selectedModel], () => {
  ankiLowMatch.value = null;
});

/** No deck, note type or query picked: the query would read every deck in the collection. */
const ankiSelectionEmpty = computed(
  () => !ankiCustomQuery.value.trim() && selectedDecks.value.length === 0 && !selectedModel.value,
);

function toggleDeck(name: string) {
  selectedDecks.value = selectedDecks.value.includes(name)
    ? selectedDecks.value.filter((d) => d !== name)
    : [...selectedDecks.value, name];
  void previewSelectedDeck();
}

async function ankiInvoke<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const resp = await fetch(ankiServer.value, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, version: 6, params }),
  });
  const json = (await resp.json()) as { result: T; error: string | null };
  if (json.error) throw new Error(json.error);
  return json.result;
}

async function previewSelectedDeck() {
  if (ankiStatus.value !== 'connected') return;
  if (ankiSelectionEmpty.value) {
    ankiDeckCardCount.value = null;
    ankiSampleValues.value = [];
    return;
  }
  try {
    const cardIds = await ankiInvoke<number[]>('findCards', { query: buildAnkiQuery() });
    ankiDeckCardCount.value = cardIds.length;
    if (cardIds.length === 0) {
      ankiSampleValues.value = [];
      return;
    }
    const step = Math.max(1, Math.floor(cardIds.length / ANKI_SAMPLE_SIZE));
    const sampleIds = cardIds.filter((_, i) => i % step === 0).slice(0, ANKI_SAMPLE_SIZE);
    const sample = await ankiInvoke<Array<{ modelName: string; fields: Record<string, { value: string }> }>>(
      'cardsInfo',
      { cards: sampleIds },
    );
    const sampleFields = sample.map((c) => c.fields ?? {});
    if (sample.length > 0 && !selectedModel.value) {
      const fieldNames = sampleFieldNames(sampleFields);
      if (fieldNames.length > 0) {
        const fieldsChanged = fieldNames.join('\n') !== ankiFields.value.join('\n');
        ankiFields.value = fieldNames;
        if (fieldsChanged || !fieldNames.includes(ankiWordField.value)) {
          ankiWordField.value = pickWordField(fieldNames, sampleFields, PREFERRED_WORD_FIELDS);
        }
        if (ankiReadingField.value && !fieldNames.includes(ankiReadingField.value)) {
          ankiReadingField.value = PREFERRED_READING_FIELDS.find((f) => fieldNames.includes(f)) ?? '';
        }
      }
    }
    ankiSampleValues.value = sample
      .map((c) => (c.fields?.[ankiWordField.value]?.value ?? '').replace(/<[^>]+>/g, '').trim())
      .filter(Boolean)
      .slice(0, 5);
  } catch {
    ankiDeckCardCount.value = null;
    ankiSampleValues.value = [];
  }
}

async function detectAnki() {
  ankiStatus.value = 'checking';
  try {
    const [deckNames, models] = await Promise.all([
      ankiInvoke<string[]>('deckNames'),
      ankiInvoke<string[]>('modelNames'),
    ]);
    const countsByDeck = new Map<string, number>();
    try {
      const stats = await ankiInvoke<Record<string, { name: string; total_in_deck: number }>>('getDeckStats', {
        decks: deckNames,
      });
      for (const s of Object.values(stats ?? {})) countsByDeck.set(s.name, s.total_in_deck ?? 0);
    } catch {
      for (const d of deckNames.slice(0, 20)) {
        const ids = await ankiInvoke<number[]>('findCards', { query: `deck:"${d}"` });
        countsByDeck.set(d, ids.length);
      }
    }
    const sorted = deckNames
      .map((name) => ({ name, count: countsByDeck.get(name) ?? 0 }))
      .filter((d) => d.count > 0)
      .sort((a, b) => b.count - a.count);

    ankiDecks.value = sorted.length > 0 ? sorted : deckNames.map((name) => ({ name, count: 0 }));
    ankiModels.value = models;
    ankiStatus.value = 'connected';
    selectedModel.value = '';
    if (selectedDecks.value.length === 0 && ankiDecks.value.length > 0) {
      selectedDecks.value = [ankiDecks.value[0]!.name];
    }
    await previewSelectedDeck();
  } catch {
    ankiStatus.value = 'offline';
  }
}

async function loadModelFields(modelName: string) {
  if (!modelName) {
    await previewSelectedDeck();
    return;
  }
  try {
    const fields = await ankiInvoke<string[]>('modelFieldNames', { modelName });
    ankiFields.value = fields;
    const cardIds = await ankiInvoke<number[]>('findCards', { query: `note:"${modelName}"` });
    const sample = await ankiInvoke<Array<{ fields: Record<string, { value: string }> }>>('cardsInfo', {
      cards: cardIds.slice(0, ANKI_SAMPLE_SIZE),
    });
    ankiWordField.value =
      pickWordField(
        fields,
        sample.map((c) => c.fields ?? {}),
        PREFERRED_WORD_FIELDS,
      ) || 'Expression';
    ankiReadingField.value = PREFERRED_READING_FIELDS.find((f) => fields.includes(f)) ?? '';
  } catch {
    ankiFields.value = [];
  }
  await previewSelectedDeck();
}

async function runAnkiImport() {
  banner.value = null;
  ankiLowMatch.value = null;
  const res = await importFromAnkiConnect({
    serverAddress: ankiServer.value,
    decksQuery: buildAnkiQuery(),
    wordField: ankiWordField.value,
    readingField: ankiReadingField.value || undefined,
    matureIntervalDays: ankiMatureDays.value,
  });
  if (res) {
    const lowMatch = lowMatchPercent(res);
    if (lowMatch !== null) {
      // Keep the modal open on the field picker: the word field is the usual cause.
      ankiLowMatch.value = lowMatch;
      return;
    }
    if (res.matched > 0) {
      activeImport.value = null;
      activeTab.value = 'words';
      void loadMyWords();
    }
    banner.value =
      res.matched === 0 && res.ambiguous === 0 && res.unmatched === 0
        ? { kind: 'err', text: t('vocabulary.ankiDetect.noCardsFound') }
        : {
            kind: 'ok',
            text: t('vocabulary.importSummaryAnki', {
              matched: formatNumber(res.matched),
              ambiguous: formatNumber(res.ambiguous),
              unmatched: formatNumber(res.unmatched),
            }),
          };
  }
}

async function quickSyncAnki() {
  const cfg = overview.value?.ankiConfig;
  if (!cfg?.decks_query) {
    openImportSource('anki');
    return;
  }
  banner.value = null;
  const res = await importFromAnkiConnect({
    serverAddress: ankiServer.value,
    decksQuery: cfg.decks_query,
    wordField: cfg.word_field ?? 'Expression',
    readingField: cfg.reading_field ?? undefined,
    matureIntervalDays: cfg.mature_interval_days ?? 21,
  });
  if (res) {
    if (activeTab.value === 'words') void loadMyWords();
    banner.value =
      res.matched === 0 && res.ambiguous === 0 && res.unmatched === 0
        ? { kind: 'err', text: t('vocabulary.ankiDetect.noCardsFound') }
        : {
            kind: 'ok',
            text: t('vocabulary.importSummaryAnki', {
              matched: formatNumber(res.matched),
              ambiguous: formatNumber(res.ambiguous),
              unmatched: formatNumber(res.unmatched),
            }),
          };
  }
}

function openImportSource(source: Exclude<ImportSource, null>) {
  banner.value = null;
  showAddModal.value = false;
  activeTab.value = 'sources';
  activeImport.value = source;
  if (source === 'anki' && ankiStatus.value === 'idle') {
    void detectAnki();
  }
}

function jumpToWordSets() {
  skippedOnboarding.value = true;
  activeImport.value = null;
  activeTab.value = 'sets';
}

const importTiles = computed(() => {
  const ankiCount = overview.value?.sources.find((s) => s.source === 'anki')?.count ?? 0;
  const jpdbCount = overview.value?.sources.find((s) => s.source === 'jpdb')?.count ?? 0;
  const wkCount = overview.value?.sources.find((s) => s.source === 'wanikani')?.count ?? 0;
  const freqRank = overview.value?.frequencyBootstrapRank ?? 0;
  const jitenCount = overview.value?.sources.find((s) => s.source === 'jiten')?.count ?? 0;
  const textCount = overview.value?.sources.find((s) => s.source === 'text')?.count ?? 0;

  return [
    {
      key: 'anki' as const,
      title: 'AnkiConnect',
      desc: t('vocabulary.tiles.ankiDesc'),
      active: ankiCount > 0 || Boolean(lastAnkiSyncLabel.value),
      statusText: lastAnkiSyncLabel.value ?? (ankiCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive')),
      countLabel: ankiCount > 0 ? formatNumber(ankiCount) : '—',
      icon: mdiSync,
    },
    {
      key: 'jpdb' as const,
      title: 'JPDB',
      desc: t('vocabulary.tiles.jpdbDesc'),
      active: jpdbCount > 0,
      statusText: jpdbCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: jpdbCount > 0 ? formatNumber(jpdbCount) : '—',
      icon: mdiKeyOutline,
    },
    {
      key: 'wanikani' as const,
      title: 'WaniKani',
      desc: t('vocabulary.tiles.wanikaniDesc'),
      active: wkCount > 0,
      statusText: wkCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: wkCount > 0 ? formatNumber(wkCount) : '—',
      icon: mdiKeyOutline,
    },
    {
      key: 'frequency' as const,
      title: t('vocabulary.options.frequencyTitle'),
      desc: t('vocabulary.tiles.frequencyDesc'),
      active: freqRank > 0,
      statusText: freqRank > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: freqRank > 0 ? `Top ${formatNumber(freqRank)}` : '—',
      icon: mdiChartBar,
    },
    {
      key: 'jiten' as const,
      title: t('vocabulary.tiles.jitenTitle'),
      desc: t('vocabulary.tiles.jitenDesc'),
      active: jitenCount > 0,
      statusText: jitenCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: jitenCount > 0 ? formatNumber(jitenCount) : '—',
      icon: mdiCloudUploadOutline,
    },
    {
      key: 'text' as const,
      title: t('vocabulary.tiles.textTitle'),
      desc: t('vocabulary.tiles.textDesc'),
      active: textCount > 0,
      statusText: textCount > 0 ? t('vocabulary.sourcesTable.statusActive') : t('vocabulary.sourcesTable.statusInactive'),
      countLabel: textCount > 0 ? formatNumber(textCount) : '—',
      icon: mdiFileDocumentOutline,
    },
  ];
});

const activeImportTile = computed(() => importTiles.value.find((tile) => tile.key === activeImport.value) ?? null);

// ============================================================
// TAB: WORD SETS (Grouped into JLPT / Frequency / Categories)
// ============================================================
const RECOMMENDED_BASE_SLUGS = ['expressions', 'jlpt-n5', 'english-loanwords'] as const;
// An Anki import usually leaves out the words learned before Anki; each one counts as new in every sentence.
const COMMON_WORDS_HINT_KEY = 'nadeshiko.vocabulary.commonWordsHintDismissed';
const COMMON_WORDS_SUGGESTED_RANK = 2000;
const commonWordsHintDismissed = ref(false);
onMounted(() => {
  commonWordsHintDismissed.value = localStorage.getItem(COMMON_WORDS_HINT_KEY) === '1';
});
const showCommonWordsHint = computed(() => {
  const common = overview.value?.commonWords;
  return (
    hasProfile.value &&
    !commonWordsHintDismissed.value &&
    overview.value?.frequencyBootstrapRank === null &&
    Boolean(common && common.total > 0 && common.known / common.total < 0.5)
  );
});
function dismissCommonWordsHint(): void {
  commonWordsHintDismissed.value = true;
  localStorage.setItem(COMMON_WORDS_HINT_KEY, '1');
}

const missingRecommendedSets = computed(() =>
  wordSets.value.filter(
    (ws) => (RECOMMENDED_BASE_SLUGS as readonly string[]).includes(ws.slug) && ws.subscriptionState === null,
  ),
);

async function activateRecommendedBaseSets() {
  banner.value = null;
  for (const ws of missingRecommendedSets.value) {
    await subscribeWordSet(ws.id, 'known');
  }
  banner.value = { kind: 'ok', text: t('vocabulary.recommendedSets.applied') };
}

type WordSetGroupKey = 'all' | 'jlpt' | 'frequency' | 'categories';
const activeWordSetGroup = ref<WordSetGroupKey>('all');

function wordSetCategoryKey(ws: WordSetItem): Exclude<WordSetGroupKey, 'all'> {
  if (ws.slug.startsWith('jlpt-')) return 'jlpt';
  if (ws.slug.startsWith('core-') || ws.slug.startsWith('kaishi-')) return 'frequency';
  return 'categories';
}

function wordSetCategoryTone(key: Exclude<WordSetGroupKey, 'all'>): 'violet' | 'info' | 'neutral' {
  if (key === 'jlpt') return 'violet';
  if (key === 'frequency') return 'info';
  return 'neutral';
}

const wordSetGroups = computed(() => {
  const jlpt: WordSetItem[] = [];
  const frequency: WordSetItem[] = [];
  const categories: WordSetItem[] = [];

  for (const ws of wordSets.value) {
    const key = wordSetCategoryKey(ws);
    if (key === 'jlpt') jlpt.push(ws);
    else if (key === 'frequency') frequency.push(ws);
    else categories.push(ws);
  }

  return [
    { key: 'jlpt' as const, title: t('vocabulary.wordSets.groups.jlpt'), items: jlpt },
    { key: 'frequency' as const, title: t('vocabulary.wordSets.groups.frequency'), items: frequency },
    { key: 'categories' as const, title: t('vocabulary.wordSets.groups.categories'), items: categories },
  ].filter((g) => g.items.length > 0);
});

const filteredWordSets = computed(() => {
  if (activeWordSetGroup.value === 'all') return wordSets.value;
  return wordSets.value.filter((ws) => wordSetCategoryKey(ws) === activeWordSetGroup.value);
});

const WORD_SET_PAGE_SIZE = 25;
const inspectedSetId = ref<number | null>(null);
const inspectedWords = ref<
  Array<{
    wordId: number;
    headword: string;
    reading: string | null;
    gloss: string;
    rank: number | null;
    jlpt: string | null;
    state: VocabStateName;
  }>
>([]);
const inspectedTotal = ref(0);
const inspectedPage = ref(1);
const inspectedQuery = ref('');
const inspectingLoading = ref(false);

const inspectedSet = computed(() => wordSets.value.find((ws) => ws.id === inspectedSetId.value) ?? null);

function closeWordSetModal() {
  inspectedSetId.value = null;
  inspectedWords.value = [];
  inspectedTotal.value = 0;
  inspectedPage.value = 1;
  inspectedQuery.value = '';
}

async function fetchWordSetPage(setId: number, page: number) {
  inspectingLoading.value = true;
  try {
    const offset = (page - 1) * WORD_SET_PAGE_SIZE;
    const params = new URLSearchParams({
      limit: String(WORD_SET_PAGE_SIZE),
      offset: String(offset),
    });
    if (inspectedQuery.value.trim()) {
      params.set('q', inspectedQuery.value.trim());
    }
    const res = await $fetch<{
      total: number;
      words: Array<{
        wordId: number;
        headword: string;
        reading: string | null;
        gloss: string;
        rank: number | null;
        jlpt: string | null;
        state: VocabStateName;
      }>;
    }>(`/v1/user/vocabulary/word-sets/${setId}/words?${params}`);
    inspectedWords.value = res.words;
    inspectedTotal.value = res.total;
    inspectedPage.value = page;
  } finally {
    inspectingLoading.value = false;
  }
}

async function openWordSetModal(setId: number) {
  inspectedSetId.value = setId;
  inspectedWords.value = [];
  inspectedTotal.value = 0;
  inspectedPage.value = 1;
  inspectedQuery.value = '';
  await fetchWordSetPage(setId, 1);
}

function goToWordSetPage(page: number) {
  if (!inspectedSetId.value || inspectingLoading.value) return;
  void fetchWordSetPage(inspectedSetId.value, page);
}

async function markInspectedWord(wordId: number, state: 'known' | 'ignored') {
  inspectedWords.value = inspectedWords.value.map((w) => (w.wordId === wordId ? { ...w, state } : w));
  await markWord(wordId, state, 'word-set-inspector');
}

let wordSetSearchTimer: ReturnType<typeof setTimeout> | null = null;
watch(inspectedQuery, () => {
  if (!inspectedSetId.value) return;
  if (wordSetSearchTimer) clearTimeout(wordSetSearchTimer);
  wordSetSearchTimer = setTimeout(() => {
    if (inspectedSetId.value) void fetchWordSetPage(inspectedSetId.value, 1);
  }, 240);
});

const hasDismissableNonWords = computed(() => {
  const byReason = overview.value?.unmatchedByReason ?? {};
  return (byReason.non_word ?? 0) + (byReason.sentence ?? 0) + (byReason.empty ?? 0) > 0;
});

async function handleDismissNonWords() {
  const count = await dismissNonWordUnmatched();
  if (count > 0) {
    banner.value = { kind: 'ok', text: t('vocabulary.review.dismissedSummary', { n: formatNumber(count) }) };
  }
  if (totalUnmatched.value === 0) showReviewQueue.value = false;
}

const pendingConfirm = ref<{
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
} | null>(null);

async function executePendingConfirm() {
  const action = pendingConfirm.value;
  pendingConfirm.value = null;
  if (action) await action.onConfirm();
}

function confirmClearSource(
  source: 'anki' | 'jpdb' | 'wanikani' | 'jiten' | 'text' | 'frequency' | 'manual',
  label: string,
) {
  pendingConfirm.value = {
    title: t('vocabulary.sourcesTable.clearSource'),
    description: t('vocabulary.sourcesTable.confirmClear', { source: label }),
    confirmLabel: t('vocabulary.sourcesTable.clearSource'),
    onConfirm: async () => {
      banner.value = null;
      const ok = await clearSource(source);
      if (ok) {
        if (source === 'frequency') bootstrapSlider.value = 0;
        if (activeTab.value === 'words') void loadMyWords();
        banner.value = { kind: 'ok', text: t('vocabulary.sourcesTable.clearedSummary', { source: label }) };
      }
    },
  };
}

function jumpToManualWords() {
  browseSource.value = 'manual';
  browseState.value = 'all';
  activeTab.value = 'words';
}

// ============================================================
// TAB: MY WORDS (Nexus Table, Inline Popovers, Bulk, Pagination)
// ============================================================
interface WordSourceContributor {
  source: string;
  state: VocabStateName;
  label?: string;
  wordSetSlug?: string;
}

interface UserVocabWord {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
  rank: number | null;
  jlpt: string | null;
  state: 'known' | 'learning' | 'new' | 'ignored' | 'unknown';
  lapses?: number;
  isLeech?: boolean;
  cardCount?: number;
  suspendedCount?: number;
  source: string;
  sourceLabel?: string | null;
  sources?: WordSourceContributor[];
}

const PAGE_SIZE = 20;
const initialState = route.query.state;
const browseState = ref<'all' | 'known' | 'learning' | 'new' | 'ignored' | 'leeches'>(
  initialState==='known' || initialState==='learning' || initialState==='new' || initialState==='ignored' ? initialState : 'all'
);
const browseSource = ref<string>('all');
const browseQuery = ref(typeof route.query.q === 'string' ? route.query.q : '');
watch(() => route.query.q, q => {
  browseQuery.value = typeof q === 'string' ? q : '';
  activeTab.value = 'words';
});
function handleStudioAction() {
  if (route.query.add !== '1') return;
  addModalTab.value = 'lookup';
  showAddModal.value = true;
  void router.replace({query:{...route.query,add:undefined},hash:route.hash});
}
watch(() => route.query.add,handleStudioAction);
const browseSort = ref<'default' | 'word:asc' | 'word:desc' | 'meaning:asc' | 'meaning:desc'>('default');
const currentPage = ref(1);

const myWords = ref<UserVocabWord[]>([]);
const myWordsTotal = ref(0);
const myWordsLoading = ref(false);
const showReviewQueue = ref(false);

// Selection for bulk actions
const selectedWordIds = ref<number[]>([]);
const allPageSelected = computed(
  () => myWords.value.length > 0 && myWords.value.every((w) => selectedWordIds.value.includes(w.wordId)),
);
const somePageSelected = computed(
  () => myWords.value.some((w) => selectedWordIds.value.includes(w.wordId)) && !allPageSelected.value,
);

function toggleSelectAllPage() {
  if (allPageSelected.value) {
    const pageSet = new Set(myWords.value.map((w) => w.wordId));
    selectedWordIds.value = selectedWordIds.value.filter((id) => !pageSet.has(id));
  } else {
    const merged = new Set(selectedWordIds.value);
    for (const w of myWords.value) merged.add(w.wordId);
    selectedWordIds.value = [...merged];
  }
}

function toggleSelectRow(wordId: number) {
  if (selectedWordIds.value.includes(wordId)) {
    selectedWordIds.value = selectedWordIds.value.filter((id) => id !== wordId);
  } else {
    selectedWordIds.value = [...selectedWordIds.value, wordId];
  }
}

function stateBadgeTone(state: string): 'success' | 'info' | 'neutral' {
  if (state === 'known') return 'success';
  if (state === 'learning') return 'info';
  return 'neutral';
}

const totalPages = computed(() => Math.max(1, Math.ceil(myWordsTotal.value / PAGE_SIZE)));

async function loadMyWords() {
  myWordsLoading.value = true;
  try {
    const offset = (currentPage.value - 1) * PAGE_SIZE;
    const [sortField, sortDir] = browseSort.value === 'default' ? ['default', 'asc'] : browseSort.value.split(':');
    const params = new URLSearchParams({
      state: browseState.value,
      source: browseSource.value,
      sort: sortField ?? 'default',
      dir: sortDir ?? 'asc',
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    if (browseQuery.value.trim()) {
      params.set('q', browseQuery.value.trim());
    }
    const res = await $fetch<{ total: number; words: UserVocabWord[] }>(`/v1/user/vocabulary/words?${params}`);
    myWords.value = res.words;
    myWordsTotal.value = res.total;
  } catch {
    myWords.value = [];
    myWordsTotal.value = 0;
  } finally {
    myWordsLoading.value = false;
  }
}

function toggleColumnSort(col: 'word' | 'meaning') {
  if (browseSort.value === `${col}:asc`) browseSort.value = `${col}:desc`;
  else if (browseSort.value === `${col}:desc`) browseSort.value = 'default';
  else browseSort.value = `${col}:asc`;
}

async function updateBrowsedWord(wordId: number, state: 'known' | 'learning' | 'new' | 'ignored' | null) {
  await markWord(wordId, state, 'vocabulary-browse');
  await loadMyWords();
}

async function applyBulkState(state: 'known' | 'learning' | 'new' | 'ignored' | null) {
  if (selectedWordIds.value.length === 0) return;
  const ok = await markWordsBulk(selectedWordIds.value, state, 'vocabulary-bulk');
  if (ok) {
    selectedWordIds.value = [];
    await loadMyWords();
  }
}

function goToPage(page: number) {
  const clamped = Math.min(totalPages.value, Math.max(1, page));
  if (clamped === currentPage.value) return;
  currentPage.value = clamped;
  void loadMyWords();
}

let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
watch(browseQuery, () => {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    currentPage.value = 1;
    selectedWordIds.value = [];
    if (activeTab.value === 'words') void loadMyWords();
  }, 240);
});

watch([browseState, browseSource, browseSort], () => {
  currentPage.value = 1;
  selectedWordIds.value = [];
  if (activeTab.value === 'words') void loadMyWords();
});

watch(activeTab, (tab) => {
  if (tab !== tabFor(route.query.tab)) {
    void router.replace({
      query: { ...route.query, tab: tab === 'words' ? undefined : tab },
      hash: route.hash,
    });
  }
  banner.value = null;
  if (tab === 'words' && hasProfile.value) {
    void loadMyWords();
  }
});

// ============================================================
// ADD WORDS MODAL: Quick Lookup & Mark
// ============================================================
const wordSearchQuery = ref('');
const wordSearchResults = ref<
  Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; state: string }>
>([]);
const wordSearching = ref(false);
const wordSearchAttempted = ref(false);

async function runWordSearch() {
  const q = wordSearchQuery.value.trim();
  if (!q) {
    wordSearchResults.value = [];
    wordSearchAttempted.value = false;
    return;
  }
  wordSearching.value = true;
  wordSearchAttempted.value = true;
  try {
    const res = await $fetch<{
      words: Array<{ wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; state: string }>;
    }>(`/v1/user/vocabulary/search?q=${encodeURIComponent(q)}`);
    wordSearchResults.value = res.words;
  } finally {
    wordSearching.value = false;
  }
}

let addModalSearchTimer: ReturnType<typeof setTimeout> | null = null;
watch(wordSearchQuery, (val) => {
  if (addModalSearchTimer) clearTimeout(addModalSearchTimer);
  if (!val.trim()) {
    wordSearchResults.value = [];
    wordSearchAttempted.value = false;
    return;
  }
  addModalSearchTimer = setTimeout(() => {
    void runWordSearch();
  }, 240);
});

async function quickMarkSearchedWord(wordId: number, state: 'known' | 'learning' | 'ignored') {
  await markWord(wordId, state, 'vocabulary-search');
  wordSearchResults.value = wordSearchResults.value.map((w) => (w.wordId === wordId ? { ...w, state } : w));
  if (activeTab.value === 'words') {
    void loadMyWords();
  }
}

// ============================================================
// EXPORT MODAL & RESET
// ============================================================
const exportState = ref<'all' | 'known' | 'learning' | 'new' | 'ignored'>('all');

function downloadExport(format: 'json' | 'txt') {
  if (!import.meta.client) return;
  const params = new URLSearchParams({ format, state: exportState.value });
  window.location.href = `/v1/user/vocabulary/export?${params.toString()}`;
}

function confirmReset() {
  pendingConfirm.value = {
    title: t('vocabulary.reset.title'),
    description: t('vocabulary.confirmReset'),
    confirmLabel: t('vocabulary.reset.button'),
    onConfirm: async () => {
      await resetAll();
      bootstrapSlider.value = 0;
      myWords.value = [];
      myWordsTotal.value = 0;
      selectedWordIds.value = [];
      activeImport.value = null;
      skippedOnboarding.value = false;
      activeTab.value = 'words';
      banner.value = null;
    },
  };
}

onMounted(async () => {
  const data = await loadOverview(true);
  if (!data?.enabled) {
    await navigateTo(localePath('/user/settings'), { replace: true });
    return;
  }
  handleStudioAction();
  await Promise.all([loadWordSets(), loadUnmatched()]);
  if (data) {
    bootstrapSlider.value = data.frequencyBootstrapRank ?? 0;
    if (data.ankiConfig) {
      ankiCustomQuery.value = data.ankiConfig.decks_query ?? '';
      ankiWordField.value = data.ankiConfig.word_field ?? 'Expression';
      ankiReadingField.value = data.ankiConfig.reading_field ?? '';
      ankiMatureDays.value = data.ankiConfig.mature_interval_days ?? 21;
    }
    if (hasProfile.value) {
      await loadMyWords();
    }
  }
});
</script>

<template>
  <div>
    <!-- ============================================================ -->
    <!-- PAGE HEADER (Title + Global Export / Add words actions)      -->
    <!-- ============================================================ -->
    <header class="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-balance text-2xl font-semibold tracking-tight text-ink">
        {{ pageTitle }} <span class="nd-beta ms-1">Beta</span>
      </h1>

      <button v-if="showOnboarding" type="button" class="nd-btn" @click="activeTab = 'preferences'">
        <UiBaseIcon :path="mdiTuneVariant" size="15" />
        {{ t('mining.menu.preferences') }}
      </button>
      <div v-else-if="activeTab !== 'preferences' && (hasProfile || skippedOnboarding)" class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          :disabled="!hasProfile"
          class="nd-btn"
          @click="showExportModal = true"
        >
          <UiBaseIcon :path="mdiDownloadOutline" size="15" />
          {{ t('vocabulary.header.export') }}
        </button>
        <button
          type="button"
          class="nd-btn-accent"
          @click="
            addModalTab = 'lookup';
            showAddModal = true;
          "
        >
          <UiBaseIcon :path="mdiPlus" size="16" />
          {{ t('vocabulary.header.addWords') }}
        </button>
      </div>
    </header>

    <!-- ============================================================ -->
    <!-- FIRST-TIME ONBOARDING (when 0 words & no import panel open)  -->
    <!-- ============================================================ -->
    <template v-if="showOnboarding">
      <section class="mb-6">
        <p class="text-pretty text-sm sm:text-[15px] text-ink-muted leading-relaxed max-w-2xl">
          {{ t('vocabulary.onboarding.subtitle') }}
        </p>

        <div class="mt-4 flex flex-wrap gap-2">
          <span class="inline-flex items-center gap-1.5 rounded-full bg-card border border-line-subtle px-3 py-1 text-xs text-ink-muted">
            <span class="size-1.5 rounded-full bg-emerald-400" />
            {{ t('vocabulary.onboarding.benefitCoverage') }}
          </span>
          <span class="inline-flex items-center gap-1.5 rounded-full bg-card border border-line-subtle px-3 py-1 text-xs text-ink-muted">
            <span class="size-1.5 rounded-full bg-sky-400" />
            {{ t('vocabulary.onboarding.benefitBadges') }}
          </span>
          <span class="inline-flex items-center gap-1.5 rounded-full bg-card border border-line-subtle px-3 py-1 text-xs text-ink-muted">
            <span class="size-1.5 rounded-full bg-brand-solid" />
            {{ t('vocabulary.onboarding.benefitSearch') }}
          </span>
        </div>
      </section>

      <!-- Path 1: Primary Featured Option — AnkiConnect -->
      <section class="nd-settings-section">
        <div class="nd-settings-group">
          <div class="nd-settings-item p-5 sm:p-6">
            <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex items-start gap-3.5 min-w-0">
                <div class="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line-subtle bg-surface-lift text-ink-muted">
                  <UiBaseIcon :path="mdiSync" size="22" />
                </div>
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="text-balance text-base font-semibold text-ink">{{ t('vocabulary.onboarding.ankiTitle') }}</h2>
                    <AdminUiBadge tone="neutral">
                      {{ t('vocabulary.tiles.recommended') }}
                    </AdminUiBadge>
                  </div>
                  <p class="mt-1 text-pretty text-xs sm:text-sm leading-relaxed text-ink-muted max-w-xl">
                    {{ t('vocabulary.onboarding.ankiDesc') }}
                  </p>
                </div>
              </div>
              <button
                type="button"
                class="nd-btn-accent shrink-0"
                @click="openImportSource('anki')"
              >
                {{ t('vocabulary.onboarding.connectAnki') }}
                <UiBaseIcon :path="mdiArrowRight" size="15" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Path 2: Instant 1-Click Start — Pick your approximate level -->
      <section class="nd-settings-section">
        <div class="nd-settings-group">
          <div class="nd-settings-item p-5 sm:p-6">
            <div class="flex items-start gap-3.5 mb-4">
              <div class="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line-subtle bg-surface-lift text-ink-muted">
                <UiBaseIcon :path="mdiCreationOutline" size="22" />
              </div>
              <div class="min-w-0">
                <h2 class="text-balance text-base font-semibold text-ink">{{ t('vocabulary.onboarding.quickTitle') }}</h2>
                <p class="mt-0.5 text-pretty text-xs sm:text-sm leading-relaxed text-ink-muted">
                  {{ t('vocabulary.onboarding.quickDesc') }}
                </p>
              </div>
            </div>

            <div class="grid gap-2.5 sm:grid-cols-2">
              <button
                v-for="preset in LEVEL_PRESETS"
                :key="preset.key"
                type="button"
                :disabled="working || loading"
                class="group flex flex-col justify-between rounded-xl border border-line-subtle bg-background p-4 text-left transition-colors hover:border-hairline hover:bg-lift disabled:opacity-50 cursor-pointer"
                @click="applyPreset(preset)"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-semibold text-ink group-hover:text-brand transition-colors">
                    {{ t(`vocabulary.presets.${preset.key}.title`) }}
                  </span>
                  <span class="text-xs text-ink-faint tabular-nums">~{{ formatNumber(preset.rank) }}</span>
                </div>
                <p class="mt-1 text-xs text-ink-muted leading-relaxed">
                  {{ t(`vocabulary.presets.${preset.key}.desc`) }}
                </p>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Path 3: Migrating from Jiten / Text / Word Sets -->
      <section class="nd-settings-section">
        <div class="nd-settings-group">
          <div class="nd-settings-item">
            <div class="nd-settings-row">
              <div class="min-w-0">
                <p class="nd-settings-row-title">{{ t('vocabulary.onboarding.otherTitle') }}</p>
                <p class="nd-settings-row-desc">{{ t('vocabulary.onboarding.otherDesc') }}</p>
              </div>
              <div class="flex flex-wrap items-center gap-2 shrink-0">
                <button type="button" class="nd-btn" @click="openImportSource('jpdb')">
                  <UiBaseIcon :path="mdiKeyOutline" size="15" />
                  JPDB
                </button>
                <button type="button" class="nd-btn" @click="openImportSource('wanikani')">
                  <UiBaseIcon :path="mdiKeyOutline" size="15" />
                  WaniKani
                </button>
                <button type="button" class="nd-btn" @click="openImportSource('jiten')">
                  <UiBaseIcon :path="mdiCloudUploadOutline" size="15" />
                  Jiten JSON
                </button>
                <button type="button" class="nd-btn" @click="openImportSource('text')">
                  <UiBaseIcon :path="mdiFileDocumentOutline" size="15" />
                  .txt / CSV
                </button>
                <button type="button" class="nd-btn" @click="jumpToWordSets()">
                  <UiBaseIcon :path="mdiPlaylistCheck" size="15" />
                  {{ t('vocabulary.wordSets.title') }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>

    <!-- ============================================================ -->
    <!-- ACTIVE NEXUS WORKSPACE (Overview / My Words / Word Sets / Sources) -->
    <!-- ============================================================ -->
    <template v-else>
      <!-- Status banner -->
      <UiCallout
        v-if="banner"
        :variant="banner.kind === 'ok' ? 'tip' : 'danger'"
        dismissible
        :dismiss-label="t('common.close')"
        class="mb-4"
        @dismiss="banner = null"
      >
        <span class="block truncate">{{ banner.text }}</span>
      </UiCallout>

      <nav
        v-if="hasProfile || skippedOnboarding || activeTab !== 'words'"
        :aria-label="t('vocabulary.tabs.ariaLabel')"
        class="nd-settings-segments mb-5 flex-wrap"
      >
        <button
          type="button"
          :aria-pressed="activeTab === 'words'"
          class="!min-h-8 !px-3 !text-sm"
          @click="
            activeTab = 'words';
            activeImport = null;
          "
        >
          <UiBaseIcon
            :path="mdiBookOpenPageVariantOutline"
            size="15"
            class="opacity-80"
          />
          {{ t('vocabulary.tabs.myWords') }}
        </button>

        <button
          type="button"
          :aria-pressed="activeTab === 'sets'"
          class="!min-h-8 !px-3 !text-sm"
          @click="
            activeTab = 'sets';
            activeImport = null;
          "
        >
          <UiBaseIcon :path="mdiLayersOutline" size="15" class="opacity-80" />
          {{ t('vocabulary.tabs.wordSets') }}
          <span
            v-if="overview && overview.counts.activeWordSets > 0"
            class="rounded-full bg-lift-strong px-1.5 py-0.2 text-xs text-ink-muted tabular-nums"
          >
            {{ overview.counts.activeWordSets }}
          </span>
        </button>

        <button
          type="button"
          :aria-pressed="activeTab === 'sources'"
          class="!min-h-8 !px-3 !text-sm"
          @click="
            activeTab = 'sources';
            activeImport = null;
          "
        >
          <UiBaseIcon :path="mdiDatabaseOutline" size="15" class="opacity-80" />
          {{ t('vocabulary.tabs.sources') }}
        </button>

        <button
          type="button"
          :aria-pressed="activeTab === 'preferences'"
          class="!min-h-8 !px-3 !text-sm"
          @click="
            activeTab = 'preferences';
            activeImport = null;
          "
        >
          <UiBaseIcon :path="mdiTuneVariant" size="15" class="opacity-80" />
          {{ t('mining.menu.preferences') }}
        </button>
      </nav>

      <VocabularyPreferences v-if="activeTab === 'preferences'" />

      <!-- ============================================================ -->
      <!-- TAB 1: MY WORDS (Primary Nexus Table View)                   -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'words'">
        <section v-if="showCommonWordsHint" class="mb-4" data-testid="common-words-hint">
          <div class="nd-settings-card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <p class="nd-settings-row-title">{{ t('vocabulary.commonWords.title') }}</p>
              <p class="nd-settings-row-desc">
                {{
                  t('vocabulary.commonWords.desc', {
                    known: formatNumber(overview?.commonWords?.known ?? 0),
                    total: formatNumber(overview?.commonWords?.total ?? 0),
                  })
                }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                :disabled="working"
                class="nd-btn-accent"
                @click="setBootstrapRank(COMMON_WORDS_SUGGESTED_RANK)"
              >
                {{ t('vocabulary.commonWords.button', { count: formatNumber(COMMON_WORDS_SUGGESTED_RANK) }) }}
              </button>
              <button
                type="button"
                class="nd-btn !px-2"
                :aria-label="t('vocabulary.commonWords.dismiss')"
                :title="t('vocabulary.commonWords.dismiss')"
                @click="dismissCommonWordsHint()"
              >
                <UiBaseIcon :path="mdiClose" size="15" />
              </button>
            </div>
          </div>
        </section>

        <!-- Sub-filter chips + Needs review trigger -->
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer"
              :class="
                browseState === 'all'
                  ? 'border-hairline bg-lift-strong text-ink font-medium'
                  : 'border-line-subtle bg-background text-ink-muted hover:text-ink hover:bg-lift'
              "
              @click="browseState = 'all'"
            >
              <span>{{ t('vocabulary.wordsTable.allWords') }}</span>
              <span class="tabular-nums text-xs" :class="browseState === 'all' ? 'text-ink-muted' : 'text-ink-faint'">
                {{ formatNumber(totalWordsCount) }}
              </span>
            </button>

            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer"
              :class="
                browseState === 'known'
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-400 font-medium'
                  : 'border-line-subtle bg-background text-ink-muted hover:text-ink hover:bg-lift'
              "
              @click="browseState = 'known'"
            >
              <span class="size-1.5 rounded-full bg-emerald-400" />
              <span>{{ t('vocabulary.counts.known') }}</span>
              <span class="tabular-nums text-xs opacity-80">
                {{ formatNumber(overview?.counts.known ?? 0) }}
              </span>
            </button>

            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer"
              :class="
                browseState === 'learning'
                  ? 'border-sky-500/35 bg-sky-500/12 text-sky-400 font-medium'
                  : 'border-line-subtle bg-background text-ink-muted hover:text-ink hover:bg-lift'
              "
              @click="browseState = 'learning'"
            >
              <span class="size-1.5 rounded-full bg-sky-400" />
              <span>{{ t('vocabulary.counts.learning') }}</span>
              <span class="tabular-nums text-xs opacity-80">
                {{ formatNumber(overview?.counts.learning ?? 0) }}
              </span>
            </button>

            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer"
              :class="
                browseState === 'new'
                  ? 'border-violet-500/35 bg-violet-500/12 text-violet-400 font-medium'
                  : 'border-line-subtle bg-background text-ink-muted hover:text-ink hover:bg-lift'
              "
              @click="browseState = 'new'"
            >
              <span class="size-1.5 rounded-full bg-violet-400" />
              <span>{{ t('vocabulary.counts.new') }}</span>
              <span class="tabular-nums text-xs opacity-80">
                {{ formatNumber(overview?.counts.new ?? 0) }}
              </span>
            </button>

            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer"
              :class="
                browseState === 'ignored'
                  ? 'border-hairline bg-lift-strong text-ink font-medium'
                  : 'border-line-subtle bg-background text-ink-muted hover:text-ink hover:bg-lift'
              "
              @click="browseState = 'ignored'"
            >
              <span class="size-1.5 rounded-full bg-ink-faint" />
              <span>{{ t('vocabulary.counts.ignored') }}</span>
              <span class="tabular-nums text-xs" :class="browseState === 'ignored' ? 'text-ink-muted' : 'text-ink-faint'">
                {{ formatNumber(overview?.counts.ignored ?? 0) }}
              </span>
            </button>

            <button
              v-if="(overview?.counts.leeches ?? 0) > 0 || browseState === 'leeches'"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer"
              :class="
                browseState === 'leeches'
                  ? 'border-amber-500/35 bg-amber-500/12 text-amber-400 font-medium'
                  : 'border-line-subtle bg-background text-ink-muted hover:text-amber-400 hover:bg-lift'
              "
              @click="browseState = 'leeches'"
            >
              <span class="size-1.5 rounded-full bg-amber-400" />
              <span>{{ t('vocabulary.wordsTable.leeches') }}</span>
              <span class="tabular-nums text-xs opacity-80">
                {{ formatNumber(overview?.counts.leeches ?? 0) }}
              </span>
            </button>
          </div>

          <button
            v-if="totalUnmatched > 0"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
            @click="showReviewQueue = true"
          >
            <UiBaseIcon :path="mdiAlertCircleOutline" size="15" />
            <span>{{ t('vocabulary.wordsTable.needsReview') }}</span>
            <span class="tabular-nums font-semibold">{{ formatNumber(totalUnmatched) }}</span>
          </button>
        </div>

        <!-- Controls Row: Search + Source filter (left) | Sort (right) -->
        <div class="word-filters mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <div class="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <div class="relative w-full sm:w-72">
              <UiBaseIcon
                :path="mdiMagnify"
                :size="15"
                w="w-4"
                h="h-4"
                class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                v-model="browseQuery"
                :aria-label="t('vocabulary.wordsTable.searchPlaceholder')"
                type="search"
                :placeholder="t('vocabulary.wordsTable.searchPlaceholder')"
                class="nd-input !h-9 !rounded-full !bg-surface !pl-8 !text-sm"
              />
            </div>

            <select v-model="browseSource" :aria-label="t('vocabulary.wordsTable.colSource')" class="nd-select !h-9 min-w-0 max-w-full truncate !text-sm">
              <option value="all">{{ t('vocabulary.browse.allSources') }}</option>
              <option value="manual">{{ t('vocabulary.sources.manual') }}</option>
              <option value="anki">Anki</option>
              <option value="jpdb">JPDB</option>
              <option value="wanikani">WaniKani</option>
              <option value="jiten">Jiten</option>
              <option value="text">{{ t('vocabulary.sources.text') }}</option>
              <option value="frequency">{{ t('vocabulary.sources.frequency') }}</option>
              <option value="word_set">{{ t('vocabulary.wordSets.title') }}</option>
              <option v-for="ws in subscribedWordSets" :key="ws.slug" :value="`word_set:${ws.slug}`">
                ↳ {{ ws.name }}
              </option>
            </select>
          </div>

          <select v-model="browseSort" :aria-label="t('mining.leeches.order')" class="nd-select !h-9 max-w-full truncate !text-sm">
            <option value="default">{{ t('vocabulary.wordsTable.sortDefault') }}</option>
            <option value="word:asc">{{ t('vocabulary.wordsTable.sortWordAsc') }}</option>
            <option value="word:desc">{{ t('vocabulary.wordsTable.sortWordDesc') }}</option>
            <option value="meaning:asc">{{ t('vocabulary.wordsTable.sortMeaningAsc') }}</option>
            <option value="meaning:desc">{{ t('vocabulary.wordsTable.sortMeaningDesc') }}</option>
          </select>
        </div>

        <!-- Bulk Action Bar (shown when rows are selected) -->
        <div
          v-if="selectedWordIds.length > 0"
          class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-solid/35 bg-card px-4 py-2 text-xs"
        >
          <span class="font-medium text-ink tabular-nums">
            {{ t('vocabulary.wordsTable.selectedCount', { n: formatNumber(selectedWordIds.length) }) }}
          </span>
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-ink-faint mr-1">{{ t('vocabulary.wordsTable.markAs') }}:</span>
            <button
              type="button"
              :disabled="working"
              class="nd-btn !h-7 !px-2.5 text-xs"
              @click="applyBulkState('known')"
            >
              <span class="size-1.5 rounded-full bg-emerald-400" />
              {{ t('vocabulary.counts.known') }}
            </button>
            <button
              type="button"
              :disabled="working"
              class="nd-btn !h-7 !px-2.5 text-xs"
              @click="applyBulkState('learning')"
            >
              <span class="size-1.5 rounded-full bg-sky-400" />
              {{ t('vocabulary.counts.learning') }}
            </button>
            <button
              type="button"
              :disabled="working"
              class="nd-btn !h-7 !px-2.5 text-xs"
              @click="applyBulkState('new')"
            >
              <span class="size-1.5 rounded-full bg-violet-400" />
              {{ t('vocabulary.counts.new') }}
            </button>
            <button
              type="button"
              :disabled="working"
              class="nd-btn !h-7 !px-2.5 text-xs"
              @click="applyBulkState('ignored')"
            >
              <span class="size-1.5 rounded-full bg-ink-faint" />
              {{ t('vocabulary.counts.ignored') }}
            </button>
            <button
              type="button"
              :disabled="working"
              class="nd-btn !h-7 !px-2.5 text-xs text-ink-muted"
              @click="applyBulkState(null)"
            >
              {{ t('vocabulary.wordsTable.clearOverride') }}
            </button>
            <button
              type="button"
              class="ml-1 text-xs text-ink-faint hover:text-ink cursor-pointer"
              @click="selectedWordIds = []"
            >
              {{ t('vocabulary.wordsTable.clearSelection') }}
            </button>
          </div>
        </div>

        <!-- ADMIN DATA TABLE -->
        <div class="nd-settings-group nd-settings-table-wrap">
          <table class="nd-settings-table word-table">
            <thead>
              <tr>
                <th class="w-7 !pe-2">
                  <label class="inline-flex cursor-pointer items-center gap-2 align-middle">
                    <input
                      type="checkbox"
                      :checked="allPageSelected"
                      :indeterminate="somePageSelected"
                      class="size-3.5 cursor-pointer align-middle accent-brand"
                      @change="toggleSelectAllPage()"
                    />
                    <span class="select-page">{{ t('tokenTooltip.pickSelectAll') }}</span>
                  </label>
                </th>
                <th class="min-w-[150px]">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 hover:text-ink transition-colors cursor-pointer"
                    @click="toggleColumnSort('word')"
                  >
                    <span>{{ t('vocabulary.wordsTable.colWord') }}</span>
                    <UiBaseIcon :path="mdiUnfoldMoreHorizontal" :size="14" class="opacity-65" />
                  </button>
                </th>
                <th class="min-w-[200px]">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 hover:text-ink transition-colors cursor-pointer"
                    @click="toggleColumnSort('meaning')"
                  >
                    <span>{{ t('vocabulary.wordsTable.colMeaning') }}</span>
                    <UiBaseIcon :path="mdiUnfoldMoreHorizontal" :size="14" class="opacity-65" />
                  </button>
                </th>
                <th class="w-36">{{ t('vocabulary.wordsTable.colState') }}</th>
                <th class="w-44">{{ t('vocabulary.wordsTable.colSource') }}</th>
              </tr>
            </thead>

            <tbody v-if="myWordsLoading && myWords.length === 0" role="status">
              <tr v-for="n in 8" :key="n">
                <td class="w-7 !pe-2"><span class="block size-3.5 animate-pulse rounded bg-surface-lift" /></td>
                <td>
                  <span class="block h-3.5 w-20 animate-pulse rounded bg-surface-lift" />
                  <span class="mt-1.5 block h-2.5 w-14 animate-pulse rounded bg-surface-lift" />
                </td>
                <td><span class="block h-3 w-48 animate-pulse rounded bg-surface-lift" /></td>
                <td><span class="block h-5 w-16 animate-pulse rounded-md bg-surface-lift" /></td>
                <td><span class="block h-3 w-20 animate-pulse rounded bg-surface-lift" /></td>
              </tr>
            </tbody>

            <tbody v-else-if="myWords.length === 0">
              <tr>
                <td colspan="5">
                  <div class="sticky left-0 max-w-[calc(100vw-2rem)]">
                    <AdminUiEmpty
                      :icon="mdiBookOpenPageVariantOutline"
                      :text="
                        browseQuery.trim() || browseSource !== 'all'
                          ? t('vocabulary.wordsTable.emptySearch')
                          : t('vocabulary.browse.empty')
                      "
                    />
                  </div>
                </td>
              </tr>
            </tbody>

            <tbody v-else class="transition-opacity duration-150" :class="{ 'opacity-55': myWordsLoading }">
              <tr
                v-for="w in myWords"
                :key="w.wordId"
                :class="{ 'is-active': selectedWordIds.includes(w.wordId) }"
              >
                <!-- Checkbox -->
                <td class="w-7 !pe-2">
                  <input
                    type="checkbox"
                    :aria-label="w.headword"
                    :checked="selectedWordIds.includes(w.wordId)"
                    class="size-3.5 cursor-pointer align-middle accent-brand"
                    @change="toggleSelectRow(w.wordId)"
                  />
                </td>

                <!-- Word + Reading stacked (links to real clips in Search) -->
                <td>
                  <div class="leading-tight">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <NuxtLink
                        :to="localePath({ path: '/search', query: { q: w.headword } })"
                        class="text-base font-medium text-ink hover:text-brand hover:underline"
                        lang="ja"
                      >
                        {{ w.headword }}
                      </NuxtLink>
                      <AdminUiBadge v-if="w.isLeech" tone="warning">
                        {{ (w.lapses ?? 0) > 0 ? t('vocabulary.wordsTable.lapsesCount', { n: w.lapses }) : t('vocabulary.wordsTable.leechBadge') }}
                      </AdminUiBadge>
                      <AdminUiBadge
                        v-if="(w.cardCount ?? 0) > 1 && (w.suspendedCount ?? 0) > 0 && (w.suspendedCount ?? 0) < (w.cardCount ?? 0)"
                        tone="neutral"
                      >
                        {{ t('vocabulary.wordsTable.partialSuspended', { suspended: w.suspendedCount, total: w.cardCount }) }}
                      </AdminUiBadge>
                    </div>
                    <div v-if="w.reading && w.reading !== w.headword" class="mt-0.5 text-xs text-ink-muted" lang="ja">
                      {{ w.reading }}
                    </div>
                  </div>
                </td>

                <!-- Meaning -->
                <td class="max-w-md text-ink-muted">
                  <span class="line-clamp-2">{{ w.gloss || '—' }}</span>
                </td>

                <!-- State Pill + Teleported Dropdown -->
                <td>
                  <SearchDropdownContainer
                    :dropdown-id="`vocab-state-${w.wordId}`"
                    teleport
                    teleport-align="start"
                    dropdown-container-class="z-60 w-44"
                  >
                    <SearchDropdownMainButton
                      :show-chevron="false"
                      dropdown-button-class="inline-flex cursor-pointer transition-opacity hover:opacity-80"
                    >
                      <AdminUiBadge :tone="stateBadgeTone(w.state)" dot>
                        {{ t(`vocabulary.counts.${w.state === 'unknown' ? 'ignored' : w.state}`) }}
                      </AdminUiBadge>
                    </SearchDropdownMainButton>
                    <template #content>
                      <button
                        v-for="st in (['known', 'learning', 'new', 'ignored'] as const)"
                        :key="st"
                        type="button"
                        class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-left transition-colors hover:bg-lift cursor-pointer"
                        :class="w.state === st ? 'text-ink font-medium' : 'text-ink-muted'"
                        @click="updateBrowsedWord(w.wordId, st)"
                      >
                        <span class="inline-flex items-center gap-2">
                          <span
                            class="size-1.5 rounded-full"
                            :class="st === 'known' ? 'bg-emerald-400' : st === 'learning' ? 'bg-sky-400' : st === 'new' ? 'bg-violet-400' : 'bg-ink-faint'"
                          />
                          {{ t(`vocabulary.counts.${st}`) }}
                        </span>
                        <UiBaseIcon v-if="w.state === st" :path="mdiCheck" :size="13" class="text-brand" />
                      </button>

                      <template v-if="w.source === 'manual'">
                        <div class="my-1 border-t border-line-subtle" />
                        <button
                          type="button"
                          class="flex w-full items-center rounded-md px-2.5 py-1.5 text-xs text-ink-faint hover:bg-lift hover:text-ink transition-colors cursor-pointer"
                          @click="updateBrowsedWord(w.wordId, null)"
                        >
                          {{ t('vocabulary.wordsTable.clearOverride') }}
                        </button>
                      </template>
                    </template>
                  </SearchDropdownContainer>
                </td>

                <!-- Source + "+N" Multi-source Nexus Attribution -->
                <td>
                  <SearchDropdownContainer
                    v-if="w.sources && w.sources.length > 0"
                    :dropdown-id="`vocab-sources-${w.wordId}`"
                    teleport
                    teleport-align="end"
                    dropdown-container-class="z-60 w-56 !p-2.5"
                  >
                    <SearchDropdownMainButton
                      :show-chevron="false"
                      dropdown-button-class="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink transition-colors cursor-pointer"
                    >
                      <span class="truncate max-w-[115px]">{{ formatSourceLabel(w.source, w.sourceLabel) }}</span>
                      <AdminUiBadge v-if="w.sources.length > 1">+{{ w.sources.length - 1 }}</AdminUiBadge>
                    </SearchDropdownMainButton>
                    <template #content>
                      <p class="mb-2 text-xs font-medium text-ink-faint">
                        {{ t('vocabulary.wordsTable.sourcesTooltipTitle') }}
                      </p>
                      <div class="space-y-1.5">
                        <div
                          v-for="(src, idx) in w.sources"
                          :key="`${src.source}-${src.wordSetSlug ?? idx}`"
                          class="flex items-center justify-between gap-2 text-xs"
                        >
                          <span class="truncate" :class="idx === 0 ? 'font-medium text-ink' : 'text-ink-muted'">
                            {{ formatSourceLabel(src.source, src.label) }}
                          </span>
                          <span class="flex items-center gap-1.5 shrink-0">
                            <AdminUiBadge v-if="idx === 0" tone="brand">
                              {{ t('vocabulary.wordsTable.activeRule') }}
                            </AdminUiBadge>
                            <span class="text-xs text-ink-faint">
                              {{ t(`vocabulary.counts.${src.state === 'unknown' ? 'ignored' : src.state}`) }}
                            </span>
                          </span>
                        </div>
                      </div>
                    </template>
                  </SearchDropdownContainer>
                  <span v-else class="text-xs text-ink-muted">
                    {{ formatSourceLabel(w.source, w.sourceLabel) }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <AdminUiPagination
          :page="currentPage"
          :page-size="PAGE_SIZE"
          :total="myWordsTotal"
          @update:page="goToPage"
        />
      </template>

      <!-- ============================================================ -->
      <!-- TAB 3: WORD SETS (Admin Table + Expandable Inspector)        -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'sets'">
        <section v-if="missingRecommendedSets.length > 0" class="mb-4">
          <div class="nd-settings-card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <p class="nd-settings-row-title">{{ t('vocabulary.recommendedSets.title') }}</p>
              <p class="nd-settings-row-desc">{{ t('vocabulary.recommendedSets.desc') }}</p>
            </div>
            <button
              type="button"
              :disabled="working"
              class="nd-btn-accent shrink-0"
              @click="activateRecommendedBaseSets()"
            >
              {{ t('vocabulary.recommendedSets.button') }}
            </button>
          </div>
        </section>

        <!-- Category Filter Chips -->
        <div class="mb-4 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer"
            :class="
              activeWordSetGroup === 'all'
                ? 'border-hairline bg-lift-strong text-ink font-medium'
                : 'border-line-subtle bg-background text-ink-muted hover:text-ink hover:bg-lift'
            "
            @click="activeWordSetGroup = 'all'"
          >
            <span>{{ t('vocabulary.wordSets.all') }}</span>
            <span class="tabular-nums text-xs" :class="activeWordSetGroup === 'all' ? 'text-ink-muted' : 'text-ink-faint'">
              {{ formatNumber(wordSets.length) }}
            </span>
          </button>

          <button
            v-for="group in wordSetGroups"
            :key="group.key"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer"
            :class="
              activeWordSetGroup === group.key
                ? 'border-hairline bg-lift-strong text-ink font-medium'
                : 'border-line-subtle bg-background text-ink-muted hover:text-ink hover:bg-lift'
            "
            @click="activeWordSetGroup = group.key"
          >
            <span>{{ group.title }}</span>
            <span
              class="tabular-nums text-xs"
              :class="activeWordSetGroup === group.key ? 'text-ink-muted' : 'text-ink-faint'"
            >
              {{ formatNumber(group.items.length) }}
            </span>
          </button>
        </div>

        <!-- Word Sets Admin Table -->
        <div class="nd-settings-group nd-settings-table-wrap">
          <table class="nd-settings-table source-table">
            <thead>
              <tr>
                <th class="min-w-[240px]">{{ t('vocabulary.wordSets.colSet') }}</th>
                <th class="w-40">{{ t('vocabulary.wordSets.colCategory') }}</th>
                <th class="w-28 text-right">{{ t('vocabulary.wordSets.colWords') }}</th>
                <th class="w-52 text-right">{{ t('vocabulary.wordSets.colStatus') }}</th>
              </tr>
            </thead>

            <tbody v-if="wordSets.length === 0">
              <tr>
                <td colspan="4">
                  <div class="sticky left-0 max-w-[calc(100vw-2rem)]">
                    <AdminUiEmpty :icon="mdiLayersOutline" :text="t('vocabulary.browse.empty')" />
                  </div>
                </td>
              </tr>
            </tbody>

            <tbody v-else>
              <tr
                v-for="ws in filteredWordSets"
                :key="ws.id"
                class="is-clickable"
                @click="openWordSetModal(ws.id)"
              >
                <td>
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      class="text-left font-medium text-ink hover:text-brand hover:underline cursor-pointer"
                      @click.stop="openWordSetModal(ws.id)"
                    >
                      {{ ws.name }}
                    </button>
                    <span class="text-xs text-ink-faint">· {{ t('vocabulary.wordSets.viewWords') }}</span>
                  </div>
                  <div v-if="ws.description" class="mt-0.5 text-xs text-ink-muted line-clamp-1">
                    {{ ws.description }}
                  </div>
                </td>

                <td>
                  <AdminUiBadge :tone="wordSetCategoryTone(wordSetCategoryKey(ws))">
                    {{ t(`vocabulary.wordSets.groups.${wordSetCategoryKey(ws)}`) }}
                  </AdminUiBadge>
                </td>

                <td class="text-right tabular-nums text-xs text-ink-muted">
                  <span class="source-count-label">{{ t('vocabulary.wordSets.colWords') }} · </span>{{ formatNumber(ws.wordCount) }}
                </td>

                <!-- biome-ignore lint/a11y/useKeyWithClickEvents: keeps status buttons from opening the modal -->
                <td class="text-right" @click.stop>
                  <fieldset class="inline-flex rounded-lg border border-hairline bg-background p-0.5">
                    <button
                      v-for="opt in ([null, 'known', 'ignored'] as const)"
                      :key="String(opt)"
                      type="button"
                      :disabled="working"
                      class="rounded-md px-2.5 py-1 text-xs transition-colors disabled:opacity-50 cursor-pointer"
                      :class="
                        ws.subscriptionState === opt
                          ? 'bg-lift-strong text-ink font-medium shadow-sm'
                          : 'text-ink-muted hover:text-ink'
                      "
                      @click="subscribeWordSet(ws.id, opt)"
                    >
                      {{
                        opt === null
                          ? t('vocabulary.wordSets.off')
                          : opt === 'known'
                            ? t('vocabulary.counts.known')
                            : t('vocabulary.counts.ignored')
                      }}
                    </button>
                  </fieldset>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <!-- ============================================================ -->
      <!-- TAB 3: SOURCES (Nexus Sources Table + Export + Reset)        -->
      <!-- ============================================================ -->
      <!-- ============================================================ -->
      <template v-else-if="activeTab === 'sources'">
        <!-- Inline Anki Sync Progress (when syncing via 1-click Sync) -->
        <div
          v-if="ankiProgress && activeImport !== 'anki'"
          class="mb-4 rounded-lg border border-line-subtle bg-surface-lift/40 px-4 py-3"
        >
          <div class="flex items-center justify-between gap-2 text-xs text-ink-muted">
            <span class="font-medium text-ink capitalize">AnkiConnect · {{ ankiProgress.phase }}</span>
            <span class="tabular-nums">
              {{ formatNumber(ankiProgress.done) }} / {{ formatNumber(ankiProgress.total) }}
            </span>
          </div>
          <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-background">
            <div
              class="h-full w-full origin-left bg-brand-solid transition-transform duration-200 ease-out"
              :style="{
                transform: `scaleX(${ankiProgress.total > 0 ? ankiProgress.done / ankiProgress.total : 0.15})`,
              }"
            />
          </div>
        </div>

        <!-- Connected sources -->
        <div class="nd-settings-group nd-settings-table-wrap">
            <table class="nd-settings-table source-table">
              <thead>
                <tr>
                  <th class="min-w-[260px]">{{ t('vocabulary.sourcesTable.colSource') }}</th>
                  <th class="w-40">{{ t('vocabulary.sourcesTable.colStatus') }}</th>
                  <th class="w-28 text-right">{{ t('vocabulary.sourcesTable.colWords') }}</th>
                  <th class="w-32 text-right" />
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="tile in importTiles"
                  :key="tile.key"
                  class="is-clickable"
                  @click="openImportSource(tile.key)"
                >
                  <td>
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
                        <UiBaseIcon :path="tile.icon" :size="16" />
                      </div>
                      <div class="min-w-0">
                        <div class="font-medium text-ink">{{ tile.title }}</div>
                        <div class="text-xs text-ink-muted line-clamp-1">{{ tile.desc }}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <AdminUiBadge :tone="tile.active ? 'success' : 'neutral'" dot>
                      {{ tile.statusText }}
                    </AdminUiBadge>
                  </td>
                  <td class="text-right tabular-nums text-xs text-ink-muted">
                    <span class="source-count-label">{{ t('vocabulary.sourcesTable.colWords') }} · </span>{{ tile.countLabel }}
                  </td>
                  <td class="text-right">
                    <div class="inline-flex items-center gap-1.5">
                      <button
                        v-if="tile.key === 'anki' && overview?.ankiConfig?.decks_query"
                        type="button"
                        :disabled="working"
                        class="nd-btn !h-7 !px-2.5 text-xs"
                        @click.stop="quickSyncAnki()"
                      >
                        <UiBaseIcon :path="mdiRefresh" :size="14" :class="{ 'animate-spin': working && Boolean(ankiProgress) }" />
                        {{ t('vocabulary.sourcesTable.syncNow') }}
                      </button>
                      <button
                        v-if="tile.active"
                        type="button"
                        :disabled="working"
                        :title="t('vocabulary.sourcesTable.clearSource')"
                        :aria-label="t('vocabulary.sourcesTable.clearSource')"
                        class="nd-btn !h-7 !px-2 text-xs text-ink-muted hover:text-red-400"
                        @click.stop="confirmClearSource(tile.key, tile.title)"
                      >
                        <UiBaseIcon :path="mdiDeleteOutline" :size="14" />
                      </button>
                      <button
                        type="button"
                        class="nd-btn !h-7 !px-2.5 text-xs"
                        @click.stop="openImportSource(tile.key)"
                      >
                        {{ t('vocabulary.tiles.configure') }}
                      </button>
                    </div>
                  </td>
                </tr>

                <!-- Word Sets Nexus Row -->
                <tr class="is-clickable" @click="activeTab = 'sets'">
                  <td>
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
                        <UiBaseIcon :path="mdiLayersOutline" :size="16" />
                      </div>
                      <div class="min-w-0">
                        <div class="font-medium text-ink">{{ t('vocabulary.wordSets.title') }}</div>
                        <div class="text-xs text-ink-muted line-clamp-1">
                          {{ t('vocabulary.sourcesTable.wordSetsDesc') }}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <AdminUiBadge :tone="(overview?.counts.activeWordSets ?? 0) > 0 ? 'success' : 'neutral'" dot>
                      {{
                        (overview?.counts.activeWordSets ?? 0) > 0
                          ? t('vocabulary.sourcesTable.activeSetsCount', { n: overview?.counts.activeWordSets ?? 0 })
                          : t('vocabulary.sourcesTable.statusInactive')
                      }}
                    </AdminUiBadge>
                  </td>
                  <td class="text-right tabular-nums text-xs text-ink-muted">
                    <span class="source-count-label">{{ t('vocabulary.sourcesTable.colWords') }} · </span>{{ (overview?.counts.activeWordSets ?? 0) > 0 ? overview?.counts.activeWordSets : '—' }}
                  </td>
                  <td class="text-right">
                    <button
                      type="button"
                      class="nd-btn !h-7 !px-2.5 text-xs"
                      @click.stop="activeTab = 'sets'"
                    >
                      {{ t('vocabulary.sourcesTable.manage') }}
                    </button>
                  </td>
                </tr>

                <!-- Manual Marks Nexus Row -->
                <tr class="is-clickable" @click="jumpToManualWords()">
                  <td>
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
                        <UiBaseIcon :path="mdiBookOpenPageVariantOutline" :size="16" />
                      </div>
                      <div class="min-w-0">
                        <div class="font-medium text-ink">{{ t('vocabulary.sources.manual') }}</div>
                        <div class="text-xs text-ink-muted line-clamp-1">
                          {{ t('vocabulary.sourcesTable.manualDesc') }}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <AdminUiBadge :tone="(overview?.counts.manualMarks ?? 0) > 0 ? 'success' : 'neutral'" dot>
                      {{
                        (overview?.counts.manualMarks ?? 0) > 0
                          ? t('vocabulary.sourcesTable.statusActive')
                          : t('vocabulary.sourcesTable.statusInactive')
                      }}
                    </AdminUiBadge>
                  </td>
                  <td class="text-right tabular-nums text-xs text-ink-muted">
                    <span class="source-count-label">{{ t('vocabulary.sourcesTable.colWords') }} · </span>{{ (overview?.counts.manualMarks ?? 0) > 0 ? formatNumber(overview?.counts.manualMarks ?? 0) : '—' }}
                  </td>
                  <td class="text-right">
                    <div class="inline-flex items-center gap-1.5">
                      <button
                        v-if="(overview?.counts.manualMarks ?? 0) > 0"
                        type="button"
                        :disabled="working"
                        :title="t('vocabulary.sourcesTable.clearSource')"
                        :aria-label="t('vocabulary.sourcesTable.clearSource')"
                        class="nd-btn !h-7 !px-2 text-xs text-ink-muted hover:text-red-400"
                        @click.stop="confirmClearSource('manual', t('vocabulary.sources.manual'))"
                      >
                        <UiBaseIcon :path="mdiDeleteOutline" :size="14" />
                      </button>
                      <button
                        type="button"
                        class="nd-btn !h-7 !px-2.5 text-xs"
                        @click.stop="jumpToManualWords()"
                      >
                        {{ t('vocabulary.sourcesTable.viewWords') }}
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <p class="mt-3 text-xs text-ink-faint leading-relaxed">
            {{ t('vocabulary.overview.nexusHint') }}
          </p>

          <!-- Export & Backup -->
          <section v-if="hasProfile" class="mt-8">
            <h2 class="nd-settings-section-label">{{ t('vocabulary.exportModal.title') }}</h2>
            <div class="nd-settings-group">
              <div class="nd-settings-item">
                <div class="nd-settings-row">
                  <div class="min-w-0 flex-1">
                    <p class="nd-settings-row-title">{{ t('vocabulary.export.filterLabel') }}</p>
                    <p class="nd-settings-row-desc">{{ t('vocabulary.export.filterDesc') }}</p>
                  </div>
                  <fieldset class="inline-flex shrink-0 rounded-lg border border-hairline bg-background p-0.5">
                    <button
                      v-for="st in (['all', 'known', 'learning', 'new', 'ignored'] as const)"
                      :key="st"
                      type="button"
                      class="rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer"
                      :class="
                        exportState === st
                          ? 'bg-lift-strong text-ink font-medium shadow-sm'
                          : 'text-ink-muted hover:text-ink'
                      "
                      @click="exportState = st"
                    >
                      {{ st === 'all' ? t('vocabulary.export.all') : t(`vocabulary.counts.${st}`) }}
                    </button>
                  </fieldset>
                </div>
              </div>

              <div class="nd-settings-item">
                <div class="nd-settings-row">
                  <div class="min-w-0 flex-1">
                    <p class="nd-settings-row-title">{{ t('vocabulary.export.jsonTitle') }}</p>
                    <p class="nd-settings-row-desc">{{ t('vocabulary.export.jsonDesc') }}</p>
                  </div>
                  <button type="button" class="nd-btn shrink-0" @click="downloadExport('json')">
                    <UiBaseIcon :path="mdiDownloadOutline" size="15" />
                    {{ t('vocabulary.export.downloadJson') }}
                  </button>
                </div>
              </div>

              <div class="nd-settings-item">
                <div class="nd-settings-row">
                  <div class="min-w-0 flex-1">
                    <p class="nd-settings-row-title">{{ t('vocabulary.export.txtTitle') }}</p>
                    <p class="nd-settings-row-desc">{{ t('vocabulary.export.txtDesc') }}</p>
                  </div>
                  <button type="button" class="nd-btn shrink-0" @click="downloadExport('txt')">
                    <UiBaseIcon :path="mdiDownloadOutline" size="15" />
                    {{ t('vocabulary.export.downloadTxt') }}
                  </button>
                </div>
              </div>
            </div>
          </section>

          <!-- Compact Danger Zone -->
          <section v-if="hasProfile" class="mt-8">
            <h2 class="nd-settings-section-label">{{ t('vocabulary.reset.dangerZone') }}</h2>
            <div class="nd-settings-group">
              <div class="nd-settings-item">
                <div class="nd-settings-row">
                  <div class="min-w-0 flex-1">
                    <p class="nd-settings-row-title">{{ t('vocabulary.reset.title') }}</p>
                    <p class="nd-settings-row-desc">{{ t('vocabulary.reset.desc') }}</p>
                  </div>
                  <button
                    type="button"
                    :disabled="working"
                    class="nd-btn-danger shrink-0"
                    @click="confirmReset()"
                  >
                    <UiBaseIcon :path="mdiDeleteOutline" size="16" />
                    {{ t('vocabulary.reset.button') }}
                  </button>
                </div>
              </div>
            </div>
          </section>
      </template>
    </template>

    <!-- ============================================================ -->
    <!-- MODAL: SOURCE CONFIGURATION (Anki / JPDB / WK / Freq / Jiten / Text) -->
    <!-- ============================================================ -->
    <CommonBaseModal
      :open="Boolean(activeImport)"
      :label="activeImportTile?.title"
      overlay-class="items-center justify-center bg-fixed-scrim/70 p-4"
      panel-class="w-full max-w-xl max-h-[85dvh] mx-auto flex flex-col bg-background border border-hairline shadow-2xl rounded-xl overflow-hidden"
      @close="activeImport = null"
    >
      <template v-if="activeImportTile">
        <!-- Normalized Modal Header -->
        <div class="flex items-start justify-between gap-3 border-b border-line-subtle px-5 py-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="flex size-9 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
              <UiBaseIcon :path="activeImportTile.icon" :size="18" />
            </div>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="text-base font-semibold text-ink truncate">{{ activeImportTile.title }}</h2>
                <AdminUiBadge
                  v-if="activeImport === 'anki'"
                  :tone="ankiStatus === 'connected' ? 'success' : ankiStatus === 'offline' ? 'warning' : 'neutral'"
                  dot
                >
                  {{
                    ankiStatus === 'connected'
                      ? t('vocabulary.ankiDetect.connected')
                      : ankiStatus === 'offline'
                        ? t('vocabulary.ankiDetect.offline')
                        : t('vocabulary.ankiDetect.checking')
                  }}
                </AdminUiBadge>
              </div>
              <p class="mt-0.5 text-xs text-ink-muted truncate">
                {{ activeImport === 'anki' ? t('vocabulary.imports.readOnly') : activeImportTile.desc }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              v-if="activeImport === 'anki'"
              type="button"
              class="nd-btn !h-7 !px-2.5 text-xs"
              @click="detectAnki()"
            >
              <UiBaseIcon :path="mdiConnection" :size="14" />
              {{ t('vocabulary.ankiDetect.redetect') }}
            </button>
            <button
              type="button"
              class="text-ink-faint hover:text-ink transition-colors cursor-pointer"
              :aria-label="t('common.close')"
              @click="activeImport = null"
            >
              <UiBaseIcon :path="mdiClose" size="18" />
            </button>
          </div>
        </div>

        <!-- Normalized Modal Body -->
        <div class="flex-1 overflow-y-auto p-5 space-y-4">
          <!-- ANKICONNECT -->
          <template v-if="activeImport === 'anki'">
            <!-- Offline CORS & Setup Guide -->
            <div v-if="ankiStatus === 'offline'" class="space-y-3">
              <p class="text-sm font-medium text-ink">{{ t('vocabulary.ankiDetect.setupTitle') }}</p>
              <ol class="space-y-1.5 text-xs text-ink-muted list-decimal list-inside leading-relaxed">
                <li>{{ t('vocabulary.ankiDetect.step1') }}</li>
                <li>{{ t('vocabulary.ankiDetect.step2') }}</li>
                <li>{{ t('vocabulary.ankiDetect.step3') }}</li>
              </ol>
              <div class="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-surface-lift/40 px-3 py-2">
                <code class="text-xs text-ink select-all truncate">"{{ currentOrigin }}"</code>
                <button type="button" class="nd-btn !h-7 !px-2.5 text-xs shrink-0" @click="copyOrigin()">
                  <UiBaseIcon :path="copiedOrigin ? mdiCheck : mdiContentCopy" :size="14" />
                  {{ copiedOrigin ? t('vocabulary.ankiDetect.copied') : t('vocabulary.ankiDetect.copy') }}
                </button>
              </div>
            </div>

            <!-- Checking state -->
            <div v-else-if="ankiStatus === 'checking'" class="py-8 text-center text-xs text-ink-muted">
              {{ t('vocabulary.ankiDetect.checking') }}
            </div>

            <!-- Connected Deck & Field Picker -->
            <template v-else-if="ankiStatus === 'connected'">
              <div>
                <div class="mb-2 flex items-center justify-between gap-2">
                  <span class="text-xs font-medium text-ink">{{ t('vocabulary.ankiDetect.pickDeck') }}</span>
                  <button
                    type="button"
                    class="text-xs font-medium text-brand hover:underline cursor-pointer"
                    @click="
                      selectedDecks =
                        selectedDecks.length === ankiDecks.length ? [] : ankiDecks.map((d) => d.name);
                      previewSelectedDeck();
                    "
                  >
                    {{
                      selectedDecks.length === ankiDecks.length
                        ? t('vocabulary.wordSets.off')
                        : t('vocabulary.ankiDetect.allDecks')
                    }}
                  </button>
                </div>

                <div class="max-h-48 overflow-y-auto rounded-lg border border-line-subtle bg-surface-lift/25 divide-y divide-line-subtle">
                  <label
                    v-for="d in ankiDecks"
                    :key="d.name"
                    class="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-surface-hover transition-colors"
                  >
                    <span class="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        :checked="selectedDecks.includes(d.name)"
                        class="size-3.5 accent-brand shrink-0 cursor-pointer"
                        @change="toggleDeck(d.name)"
                      />
                      <span class="truncate text-ink font-medium">{{ d.name }}</span>
                    </span>
                    <span class="shrink-0 text-xs text-ink-muted tabular-nums">{{ formatNumber(d.count) }}</span>
                  </label>
                </div>

                <div class="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-muted">
                  <label class="inline-flex cursor-pointer items-center gap-2 hover:text-ink">
                    <input
                      v-model="ankiExcludeNew"
                      type="checkbox"
                      class="size-3.5 accent-brand"
                      @change="previewSelectedDeck()"
                    />
                    <span>{{ t('vocabulary.ankiDetect.excludeNew') }}</span>
                  </label>
                  <label class="inline-flex cursor-pointer items-center gap-2 hover:text-ink">
                    <input
                      v-model="ankiExcludeSuspended"
                      type="checkbox"
                      class="size-3.5 accent-brand"
                      @change="previewSelectedDeck()"
                    />
                    <span>{{ t('vocabulary.ankiDetect.excludeSuspended') }}</span>
                  </label>
                </div>
              </div>

              <UiCallout v-if="ankiLowMatch !== null" variant="danger">
                {{ t('vocabulary.ankiDetect.lowMatch', { pct: ankiLowMatch }) }}
              </UiCallout>

              <div class="grid gap-3 sm:grid-cols-2">
                <label class="flex flex-col gap-1 text-xs text-ink-muted">
                  {{ t('vocabulary.imports.wordField') }}
                  <select
                    v-if="ankiFields.length"
                    v-model="ankiWordField"
                    class="nd-select !h-9 !text-sm"
                    @change="previewSelectedDeck()"
                  >
                    <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                  </select>
                  <input v-else v-model="ankiWordField" type="text" class="nd-input !h-8 !text-sm" />
                </label>
                <label class="flex flex-col gap-1 text-xs text-ink-muted">
                  {{ t('vocabulary.imports.readingField') }}
                  <select v-if="ankiFields.length" v-model="ankiReadingField" class="nd-select !h-9 !text-sm">
                    <option value="">—</option>
                    <option v-for="f in ankiFields" :key="f" :value="f">{{ f }}</option>
                  </select>
                  <input v-else v-model="ankiReadingField" type="text" class="nd-input !h-8 !text-sm" />
                </label>
              </div>

              <div
                v-if="ankiDeckCardCount !== null"
                class="rounded-lg border border-line-subtle bg-surface-lift/40 px-3.5 py-2.5 text-xs text-ink-muted"
              >
                <span class="font-medium text-ink tabular-nums">{{ formatNumber(ankiDeckCardCount) }}</span>
                {{ t('vocabulary.ankiDetect.cardsFound') }}
                <span v-if="ankiSampleValues.length" class="block mt-1 text-sm text-ink truncate" lang="ja">
                  {{ ankiSampleValues.join(' · ') }}
                </span>
              </div>

              <details class="rounded-lg border border-line-subtle px-3.5 py-2.5 text-xs text-ink-muted">
                <summary class="cursor-pointer font-medium hover:text-ink">
                  {{ t('vocabulary.ankiDetect.advanced') }}
                </summary>
                <div class="mt-3 grid gap-3 sm:grid-cols-2">
                  <label class="flex flex-col gap-1">
                    {{ t('vocabulary.ankiDetect.pickModel') }}
                    <select
                      v-model="selectedModel"
                      class="nd-select !h-9 !text-sm"
                      @change="loadModelFields(selectedModel)"
                    >
                      <option value="">{{ t('vocabulary.ankiDetect.anyModel') }}</option>
                      <option v-for="m in ankiModels" :key="m" :value="m">{{ m }}</option>
                    </select>
                  </label>
                  <label class="flex flex-col gap-1">
                    {{ t('vocabulary.imports.matureDays') }}
                    <input v-model.number="ankiMatureDays" type="number" min="1" max="365" class="nd-input !h-8 !text-sm" />
                  </label>
                  <label class="sm:col-span-2 flex flex-col gap-1">
                    {{ t('vocabulary.imports.decksQuery') }}
                    <input v-model="ankiCustomQuery" type="text" placeholder="deck:Mining" class="nd-input !h-8 !text-sm" />
                  </label>
                </div>
              </details>
            </template>
          </template>

          <!-- JPDB -->
          <template v-else-if="activeImport === 'jpdb'">
            <p class="text-xs text-ink-muted">{{ t('vocabulary.imports.jpdbDesc') }}</p>
            <label class="flex flex-col gap-1 text-xs text-ink-muted">
              {{ t('vocabulary.imports.jpdbApiKeyLabel') }}
              <input
                v-model="jpdbApiKey"
                type="password"
                autocomplete="off"
                :placeholder="t('vocabulary.imports.jpdbApiKeyPlaceholder')"
                class="nd-input !h-8 !text-sm"
              />
            </label>

            <div class="flex flex-col gap-1.5 text-xs text-ink-muted">
              <span>{{ t('vocabulary.imports.jpdbReviewsLabel') }}</span>
              <label
                class="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-dashed border-hairline bg-surface-lift/30 px-4 py-3 transition-colors hover:bg-lift"
              >
                <span class="flex items-center gap-2 truncate text-ink">
                  <UiBaseIcon :path="mdiCloudUploadOutline" size="18" class="text-ink-muted shrink-0" />
                  <span class="truncate">
                    {{ jpdbReviewsFile ? jpdbReviewsFile.name : t('vocabulary.imports.jpdbUploadReviews') }}
                  </span>
                </span>
                <span class="text-xs text-ink-faint shrink-0">.json</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  class="hidden"
                  :disabled="working"
                  @change="onJpdbFileChange"
                />
              </label>
            </div>
            <p class="text-xs text-ink-faint">{{ t('vocabulary.imports.keyNotStored') }}</p>
          </template>

          <!-- WANIKANI -->
          <template v-else-if="activeImport === 'wanikani'">
            <p class="text-xs text-ink-muted">{{ t('vocabulary.imports.wanikaniDesc') }}</p>
            <label class="flex flex-col gap-1 text-xs text-ink-muted">
              {{ t('vocabulary.imports.wanikaniTokenLabel') }}
              <input
                v-model="wanikaniApiKey"
                type="password"
                autocomplete="off"
                :placeholder="t('vocabulary.imports.wanikaniTokenPlaceholder')"
                class="nd-input !h-8 !text-sm"
              />
            </label>

            <div class="grid gap-3 sm:grid-cols-2">
              <label class="flex flex-col gap-1 text-xs text-ink-muted">
                {{ t('vocabulary.imports.wanikaniMinStage') }}
                <select v-model.number="wanikaniMinKnownStage" class="nd-select !h-9 !text-sm">
                  <option :value="5">{{ t('vocabulary.imports.wkStageGuru') }}</option>
                  <option :value="7">{{ t('vocabulary.imports.wkStageMaster') }}</option>
                  <option :value="8">{{ t('vocabulary.imports.wkStageEnlightened') }}</option>
                  <option :value="9">{{ t('vocabulary.imports.wkStageBurned') }}</option>
                </select>
              </label>

              <label class="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-ink">
                <input v-model="wanikaniIncludeLearning" type="checkbox" class="size-3.5 accent-brand" />
                <span>{{ t('vocabulary.imports.wanikaniIncludeLearning') }}</span>
              </label>
            </div>
            <p class="text-xs text-ink-faint">{{ t('vocabulary.imports.keyNotStored') }}</p>
          </template>

          <!-- FREQUENCY & QUICK LEVEL -->
          <template v-else-if="activeImport === 'frequency'">
            <div>
              <p class="text-sm font-medium text-ink">{{ t('vocabulary.presets.title') }}</p>
              <p class="mt-0.5 text-xs text-ink-muted">{{ t('vocabulary.presets.desc') }}</p>

              <div class="mt-3 grid gap-2 sm:grid-cols-2">
                <button
                  v-for="preset in LEVEL_PRESETS"
                  :key="preset.key"
                  type="button"
                  :disabled="working || loading"
                  class="flex flex-col justify-between rounded-lg border p-3.5 text-left transition-colors disabled:opacity-50 cursor-pointer"
                  :class="
                    overview?.frequencyBootstrapRank === preset.rank
                      ? 'border-hairline bg-lift-strong'
                      : 'border-line-subtle bg-surface-lift/30 hover:bg-lift'
                  "
                  @click="applyPreset(preset)"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-semibold text-ink">{{ t(`vocabulary.presets.${preset.key}.title`) }}</span>
                    <AdminUiBadge tone="neutral">~{{ formatNumber(preset.rank) }}</AdminUiBadge>
                  </div>
                  <p class="mt-1 text-xs text-ink-muted leading-relaxed">
                    {{ t(`vocabulary.presets.${preset.key}.desc`) }}
                  </p>
                </button>
              </div>
            </div>

            <div class="border-t border-line-subtle pt-4">
              <p class="text-xs font-medium text-ink mb-2">{{ t('vocabulary.bootstrap.customRange') }}</p>
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
                <input
                  v-model.number="bootstrapSlider"
                  type="range"
                  min="0"
                  max="10000"
                  step="500"
                  class="flex-1 accent-brand"
                />
                <span class="min-w-28 text-xs font-medium text-ink tabular-nums">
                  {{
                    bootstrapSlider > 0
                      ? t('vocabulary.bootstrap.topN', { n: formatNumber(bootstrapSlider) })
                      : t('vocabulary.bootstrap.off')
                  }}
                </span>
                <button type="button" :disabled="working" class="nd-btn-accent !h-8 shrink-0" @click="applyCustomSlider()">
                  {{ t('vocabulary.bootstrap.apply') }}
                </button>
              </div>
            </div>
          </template>

          <!-- JITEN / BACKUP JSON -->
          <template v-else-if="activeImport === 'jiten'">
            <p class="text-xs text-ink-muted">{{ t('vocabulary.imports.jitenDesc') }}</p>
            <label
              class="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-hairline bg-surface-lift/30 p-8 text-center transition-colors hover:bg-lift"
            >
              <UiBaseIcon :path="mdiCloudUploadOutline" size="26" class="text-ink-muted" />
              <span class="text-sm font-medium text-ink">{{ t('vocabulary.imports.uploadJiten') }}</span>
              <span class="text-xs text-ink-faint">.json</span>
              <input type="file" accept=".json,application/json" class="hidden" :disabled="working" @change="onJitenUpload" />
            </label>
          </template>

          <!-- TEXT / ANKI .TXT / CSV -->
          <template v-else-if="activeImport === 'text'">
            <div class="flex items-start justify-between gap-3">
              <p class="text-xs text-ink-muted">{{ t('vocabulary.imports.textDesc') }}</p>
              <label class="nd-btn !h-7 !px-2.5 text-xs cursor-pointer shrink-0">
                <UiBaseIcon :path="mdiCloudUploadOutline" :size="14" />
                {{ t('vocabulary.imports.loadFile') }}
                <input
                  type="file"
                  accept=".txt,.csv,.tsv,text/plain,text/csv"
                  class="hidden"
                  :disabled="working"
                  @change="onTextFileUpload"
                />
              </label>
            </div>

            <textarea
              v-model="textImportContent"
              rows="6"
              :placeholder="t('vocabulary.imports.textPlaceholder')"
              class="nd-input w-full font-mono text-xs leading-relaxed"
              lang="ja"
            />

            <div class="flex flex-wrap items-center gap-4">
              <div class="flex items-center gap-2 text-xs text-ink-muted">
                <span>{{ t('vocabulary.imports.importAs') }}</span>
                <fieldset class="inline-flex rounded-lg border border-hairline bg-surface-lift/40 p-0.5">
                  <button
                    v-for="st in (['known', 'learning', 'ignored'] as const)"
                    :key="st"
                    type="button"
                    class="rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer"
                    :class="
                      textImportState === st
                        ? 'bg-lift-strong text-ink font-medium shadow-sm'
                        : 'text-ink-muted hover:text-ink'
                    "
                    @click="textImportState = st"
                  >
                    {{ t(`vocabulary.counts.${st}`) }}
                  </button>
                </fieldset>
              </div>

              <label class="inline-flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
                <input v-model="textImportReplace" type="checkbox" class="size-3.5 accent-brand" />
                <span>{{ t('vocabulary.imports.replacePreviousText') }}</span>
              </label>
            </div>
          </template>
        </div>

        <!-- Normalized Modal Footer (for sources with a submit action) -->
        <div
          v-if="activeImport === 'anki' || activeImport === 'jpdb' || activeImport === 'wanikani' || activeImport === 'text'"
          class="border-t border-line-subtle bg-surface-lift/30 px-5 py-3.5 space-y-2.5"
        >
          <div v-if="activeImport === 'anki' && ankiProgress" class="flex flex-col gap-1.5">
            <div class="flex justify-between text-xs text-ink-muted font-medium">
              <span class="capitalize">{{ ankiProgress.phase }}</span>
              <span class="tabular-nums">
                {{ formatNumber(ankiProgress.done) }} / {{ formatNumber(ankiProgress.total) }}
              </span>
            </div>
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-background">
              <div
                class="h-full w-full origin-left bg-brand-solid transition-transform duration-200 ease-out"
                :style="{
                  transform: `scaleX(${ankiProgress.total > 0 ? ankiProgress.done / ankiProgress.total : 0.15})`,
                }"
              />
            </div>
          </div>

          <div class="flex items-center justify-end gap-2">
            <button type="button" class="nd-btn !h-8 text-xs" @click="activeImport = null">
              {{ t('common.cancel') }}
            </button>
            <button
              v-if="activeImport === 'anki'"
              type="button"
              :disabled="working || ankiStatus !== 'connected' || ankiSelectionEmpty"
              class="nd-btn-accent !h-8 text-xs"
              @click="runAnkiImport()"
            >
              <UiBaseIcon :path="mdiRefresh" :size="15" :class="{ 'animate-spin': working && Boolean(ankiProgress) }" />
              {{ t('vocabulary.imports.syncAnki') }}
            </button>
            <button
              v-else-if="activeImport === 'jpdb'"
              type="button"
              :disabled="working || (!jpdbApiKey.trim() && !jpdbReviewsFile)"
              class="nd-btn-accent !h-8 text-xs"
              @click="runJpdbImport()"
            >
              {{ t('vocabulary.imports.importJpdbButton') }}
            </button>
            <button
              v-else-if="activeImport === 'wanikani'"
              type="button"
              :disabled="working || !wanikaniApiKey.trim()"
              class="nd-btn-accent !h-8 text-xs"
              @click="runWaniKaniImport()"
            >
              {{ t('vocabulary.imports.importWaniKaniButton') }}
            </button>
            <button
              v-else-if="activeImport === 'text'"
              type="button"
              :disabled="working || !textImportContent.trim()"
              class="nd-btn-accent !h-8 text-xs"
              @click="runTextImport()"
            >
              {{ t('vocabulary.imports.importTextButton') }}
            </button>
          </div>
        </div>
      </template>
    </CommonBaseModal>

    <!-- ============================================================ -->
    <!-- MODAL: + ADD WORDS (Quick lookup + Import shortcuts)         -->
    <!-- ============================================================ -->
    <CommonBaseModal
      :open="showAddModal"
      :label="t('vocabulary.addModal.title')"
      overlay-class="items-center justify-center bg-fixed-scrim/70 p-4"
      panel-class="w-full max-w-xl mx-auto flex flex-col bg-background border border-hairline shadow-2xl rounded-xl overflow-hidden"
      @close="showAddModal = false"
    >
      <div class="flex items-start justify-between gap-3 border-b border-line-subtle px-5 py-4">
        <div>
          <h2 class="text-balance text-base font-semibold text-ink">{{ t('vocabulary.addModal.title') }}</h2>
          <p class="mt-0.5 text-xs text-ink-muted">{{ t('vocabulary.addModal.subtitle') }}</p>
        </div>
        <button
          type="button"
          class="text-ink-faint hover:text-ink transition-colors cursor-pointer"
          :aria-label="t('common.close')"
          @click="showAddModal = false"
        >
          <UiBaseIcon :path="mdiClose" size="18" />
        </button>
      </div>

      <div class="flex border-b border-line-subtle px-5 gap-4 text-xs">
        <button
          type="button"
          class="border-b-2 py-2.5 font-medium transition-colors cursor-pointer -mb-px"
          :class="addModalTab === 'lookup' ? 'border-brand-solid text-ink' : 'border-transparent text-ink-muted hover:text-ink'"
          @click="addModalTab = 'lookup'"
        >
          {{ t('vocabulary.addModal.lookupTab') }}
        </button>
        <button
          type="button"
          class="border-b-2 py-2.5 font-medium transition-colors cursor-pointer -mb-px"
          :class="addModalTab === 'import' ? 'border-brand-solid text-ink' : 'border-transparent text-ink-muted hover:text-ink'"
          @click="addModalTab = 'import'"
        >
          {{ t('vocabulary.addModal.importTab') }}
        </button>
      </div>

      <div class="p-5">
        <template v-if="addModalTab === 'lookup'">
          <form class="flex gap-2" @submit.prevent="runWordSearch()">
            <input
              v-model="wordSearchQuery"
              type="search"
              data-autofocus
              :placeholder="t('vocabulary.wordSearch.placeholder')"
              class="nd-input flex-1"
            />
            <button type="submit" :disabled="wordSearching" class="nd-btn-accent shrink-0">
              <UiBaseIcon :path="mdiMagnify" size="16" />
              {{ t('vocabulary.wordSearch.button') }}
            </button>
          </form>

          <div
            v-if="wordSearchResults.length > 0"
            class="mt-3 max-h-72 overflow-y-auto rounded-lg border border-line-subtle bg-surface-lift/40 divide-y divide-line-subtle text-xs"
          >
            <div
              v-for="w in wordSearchResults"
              :key="w.wordId"
              class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
            >
              <div class="min-w-0 flex-1">
                <span class="font-medium text-sm text-ink" lang="ja">{{ w.headword }}</span>
                <span v-if="w.reading && w.reading !== w.headword" class="ms-1.5 text-ink-muted" lang="ja">
                  {{ w.reading }}
                </span>
                <p v-if="w.gloss" class="text-xs text-ink-muted truncate mt-0.5">{{ w.gloss }}</p>
              </div>
              <fieldset class="inline-flex shrink-0 rounded-lg border border-hairline bg-background p-0.5">
                <button
                  v-for="st in (['known', 'learning', 'ignored'] as const)"
                  :key="st"
                  type="button"
                  class="rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer"
                  :class="
                    w.state === st
                      ? 'bg-lift-strong text-ink font-medium shadow-sm'
                      : 'text-ink-muted hover:text-ink'
                  "
                  @click="quickMarkSearchedWord(w.wordId, st)"
                >
                  {{ t(`vocabulary.counts.${st}`) }}
                </button>
              </fieldset>
            </div>
          </div>
          <p v-else-if="wordSearchAttempted && !wordSearching" class="mt-3 text-xs text-ink-muted">
            {{ t('vocabulary.wordSearch.noResults') }}
          </p>
        </template>

        <div v-else class="grid gap-2.5 sm:grid-cols-2">
          <button
            v-for="tile in importTiles"
            :key="tile.key"
            type="button"
            class="group flex items-start gap-3 rounded-xl border border-line-subtle bg-surface-lift/40 p-3.5 text-left transition-colors hover:border-hairline hover:bg-lift cursor-pointer"
            @click="openImportSource(tile.key)"
          >
            <div class="flex size-9 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted">
              <UiBaseIcon :path="tile.icon" size="18" />
            </div>
            <div class="min-w-0">
              <p class="text-sm font-semibold text-ink group-hover:text-brand transition-colors">{{ tile.title }}</p>
              <p class="mt-0.5 text-xs text-ink-muted line-clamp-2">{{ tile.desc }}</p>
            </div>
          </button>
        </div>
      </div>
    </CommonBaseModal>

    <!-- ============================================================ -->
    <!-- MODAL: EXPORT VOCABULARY                                     -->
    <!-- ============================================================ -->
    <CommonBaseModal
      :open="showExportModal"
      :label="t('vocabulary.exportModal.title')"
      overlay-class="items-center justify-center bg-fixed-scrim/70 p-4"
      panel-class="w-full max-w-lg mx-auto flex flex-col bg-background border border-hairline shadow-2xl rounded-xl overflow-hidden"
      @close="showExportModal = false"
    >
      <div class="flex items-center justify-between gap-3 border-b border-line-subtle px-5 py-4">
        <h2 class="text-balance text-base font-semibold text-ink">{{ t('vocabulary.exportModal.title') }}</h2>
        <button
          type="button"
          class="text-ink-faint hover:text-ink transition-colors cursor-pointer"
          :aria-label="t('common.close')"
          @click="showExportModal = false"
        >
          <UiBaseIcon :path="mdiClose" size="18" />
        </button>
      </div>

      <div class="p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-sm font-medium text-ink">{{ t('vocabulary.export.filterLabel') }}</p>
            <p class="text-xs text-ink-muted">{{ t('vocabulary.export.filterDesc') }}</p>
          </div>
          <fieldset class="inline-flex shrink-0 rounded-lg border border-hairline bg-surface-lift/40 p-0.5">
            <button
              v-for="st in (['all', 'known', 'learning', 'new', 'ignored'] as const)"
              :key="st"
              type="button"
              class="rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer"
              :class="
                exportState === st
                  ? 'bg-lift-strong text-ink font-medium shadow-sm'
                  : 'text-ink-muted hover:text-ink'
              "
              @click="exportState = st"
            >
              {{ st === 'all' ? t('vocabulary.export.all') : t(`vocabulary.counts.${st}`) }}
            </button>
          </fieldset>
        </div>

        <div class="divide-y divide-line-subtle rounded-xl border border-line-subtle bg-surface-lift/30">
          <div class="flex items-center justify-between gap-3 p-3.5">
            <div class="min-w-0">
              <p class="text-sm font-medium text-ink">{{ t('vocabulary.export.jsonTitle') }}</p>
              <p class="text-xs text-ink-muted">{{ t('vocabulary.export.jsonDesc') }}</p>
            </div>
            <button type="button" class="nd-btn shrink-0" @click="downloadExport('json')">
              <UiBaseIcon :path="mdiDownloadOutline" size="15" />
              {{ t('vocabulary.export.downloadJson') }}
            </button>
          </div>

          <div class="flex items-center justify-between gap-3 p-3.5">
            <div class="min-w-0">
              <p class="text-sm font-medium text-ink">{{ t('vocabulary.export.txtTitle') }}</p>
              <p class="text-xs text-ink-muted">{{ t('vocabulary.export.txtDesc') }}</p>
            </div>
            <button type="button" class="nd-btn shrink-0" @click="downloadExport('txt')">
              <UiBaseIcon :path="mdiDownloadOutline" size="15" />
              {{ t('vocabulary.export.downloadTxt') }}
            </button>
          </div>
        </div>
      </div>
    </CommonBaseModal>

    <!-- ============================================================ -->
    <!-- MODAL: WORD SET WORDS INSPECTOR                              -->
    <!-- ============================================================ -->
    <CommonBaseModal
      :open="!!inspectedSet"
      :label="inspectedSet?.name"
      overlay-class="items-center justify-center bg-fixed-scrim/70 p-4"
      panel-class="w-full max-w-2xl max-h-[82dvh] mx-auto flex flex-col bg-background border border-hairline shadow-2xl rounded-xl overflow-hidden"
      @close="closeWordSetModal()"
    >
      <template v-if="inspectedSet">
        <!-- Modal Header -->
        <div class="flex items-start justify-between gap-3 border-b border-line-subtle px-5 py-4">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="text-base font-semibold text-ink truncate">{{ inspectedSet.name }}</h2>
              <AdminUiBadge :tone="wordSetCategoryTone(wordSetCategoryKey(inspectedSet))">
                {{ t(`vocabulary.wordSets.groups.${wordSetCategoryKey(inspectedSet)}`) }}
              </AdminUiBadge>
              <span class="text-xs text-ink-faint tabular-nums">
                {{ formatNumber(inspectedSet.wordCount) }}
              </span>
            </div>
            <p v-if="inspectedSet.description" class="mt-0.5 text-xs text-ink-muted">
              {{ inspectedSet.description }}
            </p>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <fieldset class="inline-flex rounded-lg border border-hairline bg-surface-lift/40 p-0.5">
              <button
                v-for="opt in ([null, 'known', 'ignored'] as const)"
                :key="String(opt)"
                type="button"
                :disabled="working"
                class="rounded-md px-2.5 py-1 text-xs transition-colors disabled:opacity-50 cursor-pointer"
                :class="
                  inspectedSet.subscriptionState === opt
                    ? 'bg-lift-strong text-ink font-medium shadow-sm'
                    : 'text-ink-muted hover:text-ink'
                "
                @click="subscribeWordSet(inspectedSet.id, opt)"
              >
                {{
                  opt === null
                    ? t('vocabulary.wordSets.off')
                    : opt === 'known'
                      ? t('vocabulary.counts.known')
                      : t('vocabulary.counts.ignored')
                }}
              </button>
            </fieldset>

            <button
              type="button"
              class="text-ink-faint hover:text-ink transition-colors cursor-pointer"
              :aria-label="t('common.close')"
              @click="closeWordSetModal()"
            >
              <UiBaseIcon :path="mdiClose" size="18" />
            </button>
          </div>
        </div>

        <!-- Modal Search Bar -->
        <div class="border-b border-line-subtle px-5 py-2.5">
          <div class="relative">
            <UiBaseIcon
              :path="mdiMagnify"
              :size="15"
              w="w-4"
              h="h-4"
              class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
            />
            <input
              v-model="inspectedQuery"
              type="search"
              :placeholder="t('vocabulary.wordsTable.searchPlaceholder')"
              class="nd-input !h-9 !rounded-full !bg-surface w-full !pl-8 !text-sm"
            />
          </div>
        </div>

        <!-- Word list -->
        <div class="flex-1 overflow-y-auto bg-card-background px-4 md:px-5">
          <table class="nd-settings-table">
            <thead class="sticky top-0 z-10 bg-card-background">
              <tr>
                <th class="min-w-[130px]">{{ t('vocabulary.wordsTable.colWord') }}</th>
                <th>{{ t('vocabulary.wordsTable.colMeaning') }}</th>
                <th class="w-44 text-right">{{ t('vocabulary.wordsTable.colState') }}</th>
              </tr>
            </thead>

            <tbody v-if="inspectingLoading && inspectedWords.length === 0" role="status">
              <tr v-for="n in 8" :key="n">
                <td>
                  <span class="block h-3.5 w-16 animate-pulse rounded bg-surface-lift" />
                  <span class="mt-1.5 block h-2.5 w-12 animate-pulse rounded bg-surface-lift" />
                </td>
                <td><span class="block h-3 w-44 animate-pulse rounded bg-surface-lift" /></td>
                <td><span class="ml-auto block h-6 w-24 animate-pulse rounded bg-surface-lift" /></td>
              </tr>
            </tbody>

            <tbody v-else-if="inspectedWords.length === 0">
              <tr>
                <td colspan="3">
                  <AdminUiEmpty
                    :icon="mdiBookOpenPageVariantOutline"
                    :text="t('vocabulary.wordsTable.emptySearch')"
                  />
                </td>
              </tr>
            </tbody>

            <tbody v-else class="transition-opacity duration-150" :class="{ 'opacity-55': inspectingLoading }">
              <tr v-for="w in inspectedWords" :key="w.wordId">
                <td>
                  <div class="leading-tight">
                    <NuxtLink
                      :to="localePath({ path: '/search', query: { q: w.headword } })"
                      class="font-medium text-ink hover:text-brand hover:underline"
                      lang="ja"
                    >
                      {{ w.headword }}
                    </NuxtLink>
                    <div v-if="w.reading && w.reading !== w.headword" class="mt-0.5 text-xs text-ink-muted" lang="ja">
                      {{ w.reading }}
                    </div>
                  </div>
                </td>
                <td class="text-ink-muted">
                  <span class="line-clamp-2">{{ w.gloss || '—' }}</span>
                </td>
                <td class="text-right whitespace-nowrap">
                  <div class="inline-flex items-center gap-1.5">
                    <AdminUiBadge v-if="w.state === 'learning'" tone="info" dot>
                      {{ t('vocabulary.counts.learning') }}
                    </AdminUiBadge>
                    <AdminUiBadge v-else-if="w.state === 'new'" tone="neutral" dot>
                      {{ t('vocabulary.counts.new') }}
                    </AdminUiBadge>
                    <span v-else-if="w.rank" class="mr-1 text-xs text-ink-faint tabular-nums">
                      #{{ formatNumber(w.rank) }}
                    </span>
                    <button
                      type="button"
                      class="nd-btn !h-6 !px-2 text-xs"
                      :class="w.state === 'known' ? '!border-emerald-500/40 !bg-emerald-500/15 !text-emerald-400' : ''"
                      @click="markInspectedWord(w.wordId, 'known')"
                    >
                      {{ t('vocabulary.counts.known') }}
                    </button>
                    <button
                      type="button"
                      class="nd-btn !h-6 !px-2 text-xs"
                      :class="w.state === 'ignored' ? '!border-hairline !bg-lift-strong !text-ink' : ''"
                      @click="markInspectedWord(w.wordId, 'ignored')"
                    >
                      {{ t('vocabulary.counts.ignored') }}
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Modal Footer: Pagination -->
        <div
          v-if="inspectedTotal > WORD_SET_PAGE_SIZE"
          class="border-t border-line-subtle bg-surface-lift/40 px-5 pb-3"
        >
          <AdminUiPagination
            :page="inspectedPage"
            :page-size="WORD_SET_PAGE_SIZE"
            :total="inspectedTotal"
            @update:page="goToWordSetPage"
          />
        </div>
      </template>
    </CommonBaseModal>

    <!-- ============================================================ -->
    <!-- MODAL: NEEDS REVIEW (Unmatched & Ambiguous Resolver)         -->
    <!-- ============================================================ -->
    <CommonBaseModal
      :open="showReviewQueue && totalUnmatched > 0"
      :label="t('vocabulary.review.title')"
      overlay-class="items-center justify-center bg-fixed-scrim/70 p-4"
      panel-class="w-full max-w-2xl max-h-[82dvh] mx-auto flex flex-col bg-background border border-hairline shadow-2xl rounded-xl overflow-hidden"
      @close="showReviewQueue = false"
    >
      <div class="flex items-start justify-between gap-3 border-b border-line-subtle px-5 py-4">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <h2 class="text-balance text-base font-semibold text-ink">{{ t('vocabulary.review.title') }}</h2>
            <AdminUiBadge tone="danger">{{ formatNumber(totalUnmatched) }}</AdminUiBadge>
          </div>
          <p class="mt-0.5 text-xs text-ink-muted">{{ t('vocabulary.review.desc') }}</p>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button
            v-if="hasDismissableNonWords"
            type="button"
            :disabled="working"
            class="nd-btn !h-7 !px-2.5 text-xs"
            @click="handleDismissNonWords()"
          >
            {{ t('vocabulary.review.dismissNonWords') }}
          </button>
          <button
            type="button"
            class="text-ink-faint hover:text-ink transition-colors cursor-pointer"
            :aria-label="t('common.close')"
            @click="showReviewQueue = false"
          >
            <UiBaseIcon :path="mdiClose" size="18" />
          </button>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto divide-y divide-line-subtle">
        <div v-for="item in unmatched.slice(0, 100)" :key="item.id" class="px-5 py-3.5">
          <div class="flex flex-wrap items-start justify-between gap-3 text-sm">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-medium text-ink" lang="ja">{{ item.raw }}</span>
                <AdminUiBadge tone="neutral">
                  {{ t(`vocabulary.review.reasons.${item.reason}`, item.reason) }}
                </AdminUiBadge>
              </div>

              <div
                v-if="item.candidateDetails && item.candidateDetails.length > 0"
                class="mt-2.5 flex flex-wrap gap-1.5"
              >
                <button
                  v-for="cand in item.candidateDetails"
                  :key="cand.wordId"
                  type="button"
                  :disabled="working"
                  class="inline-flex items-center gap-1.5 rounded-lg border border-line-subtle bg-surface-lift/50 px-2.5 py-1 text-xs hover:border-hairline hover:bg-lift transition-colors cursor-pointer"
                  @click="saveAlias(item.raw, cand.wordId)"
                >
                  <span class="font-medium text-ink" lang="ja">{{ cand.headword }}</span>
                  <span v-if="cand.reading && cand.reading !== cand.headword" class="text-ink-muted" lang="ja">
                    {{ cand.reading }}
                  </span>
                  <span v-if="cand.gloss" class="text-ink-faint truncate max-w-48">{{ cand.gloss }}</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              :disabled="working"
              class="nd-btn !h-7 !px-2.5 text-xs shrink-0"
              @click="saveAlias(item.raw, null)"
            >
              {{ t('vocabulary.review.notAWord') }}
            </button>
          </div>
        </div>
      </div>
    </CommonBaseModal>

    <!-- ============================================================ -->
    <!-- MODAL: CONFIRMATION (Clear source / Reset all)               -->
    <!-- ============================================================ -->
    <CommonConfirmModal
      :visible="Boolean(pendingConfirm)"
      :title="pendingConfirm?.title ?? ''"
      :description="pendingConfirm?.description ?? ''"
      :confirm-label="pendingConfirm?.confirmLabel"
      z-index-class="z-70"
      @confirm="executePendingConfirm()"
      @cancel="pendingConfirm = null"
    />
  </div>
</template>

<style scoped>
.select-page {
  position: absolute;
  clip-path: inset(50%);
}
.source-count-label { display: none; }
@container (max-width: 48rem) {
  .source-table, .source-table tbody { display: block; }
  .source-table thead { display: none; }
  .source-count-label { display: inline; }
  .source-table tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.625rem;
    align-items: center;
    padding-block: 0.875rem;
  }
  .source-table tr + tr { border-top: 1px solid color-mix(in srgb, var(--ink) 8%, transparent); }
  .source-table tr > td {
    min-width: 0;
    padding: 0 !important;
    border: 0 !important;
    overflow-wrap: anywhere;
  }
  .source-table td:first-child, .source-table td:nth-child(4) { grid-column: 1 / -1; text-align: start; }
  .source-table td:nth-child(4) > :is(div, fieldset) { max-width: 100%; flex-wrap: wrap; }
  .word-filters {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }
  .word-filters > div { display: contents; }
  .word-filters .relative { grid-column: 1 / -1; width: 100%; }
  .word-filters select { width: 100%; min-width: 0; }
  .word-table, .word-table :is(thead, tbody) { display: block; }
  .word-table tr {
    display: grid;
    grid-template-columns: 1.5rem minmax(0, 1fr) minmax(0, 40%);
    align-items: center;
    padding: 0.875rem 0;
    gap: 0.375rem;
  }
  .word-table tr + tr, .word-table tbody { border-top: 1px solid var(--line-subtle); }
  .word-table tr > :is(th, td) {
    min-width: 0;
    width: auto;
    max-width: 100%;
    padding: 0 !important;
    border: 0 !important;
    overflow-wrap: anywhere;
  }
  .word-table th:first-child { grid-column: 1 / -1; }
  .word-table th:not(:first-child) { display: none; }
  .select-page { position: static; clip-path: none; }
  .word-table td:first-child { grid-area: 1 / 1 / 3 / 2; }
  .word-table td:nth-child(3) { grid-area: 2 / 2; }
  .word-table td:nth-child(n+4) { text-align: end; }
  .word-table td:nth-child(n+4) :deep(button) { max-width: 100%; }
  .word-table td:nth-child(n+4) :deep(button > span) { white-space: normal; }
  .word-table td[colspan] { grid-area: 1 / 1 / 2 / -1; }
  .word-table [role="status"] td { overflow: hidden; }
}
@container (max-width: 20rem) {
  .word-filters select { grid-column: 1 / -1; }
}
</style>
