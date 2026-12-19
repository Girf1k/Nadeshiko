<script setup lang="ts">
import {
  mdiClose,
  mdiClockOutline,
  mdiTrendingUp,
  mdiCheckCircleOutline,
  mdiAlertCircleOutline,
  mdiChartTimelineVariant,
  mdiHelpCircleOutline,
  mdiChevronDown,
  mdiCogOutline,
  mdiChevronLeft,
  mdiChevronRight,
  mdiCheck,
  mdiLanConnect,
  mdiCommentSearchOutline,
  mdiOpenInNew,
  mdiPause,
  mdiPlay,
  mdiRefresh,
  mdiSync,
  mdiUndoVariant,
  mdiFilterOutline,
  mdiPlaylistCheck,
  mdiSort,
  mdiSortAscending,
  mdiSortDescending,
  mdiContentDuplicate,
  mdiFileAlertOutline,
  mdiImageOffOutline,
  mdiSchoolOutline,
  mdiTargetVariant,
  mdiTextBoxRemoveOutline,
  mdiVolumeOff,
} from '@mdi/js';
import { useMediaQuery } from '@vueuse/core';
import { POSITION } from 'vue-toastification';
import { CARD_HEALTH_RESCUE_WORD_BATCH_SIZE, isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { openExampleCache, type ExampleCache, type ExampleSample } from '~/utils/cardHealthCache';
import { clearLocalHealth } from '~/utils/cardHealthReset';
import { type ClearTarget, type ResetMarker, healthSync, originalCardKey, restoreRescues, rescueEvents, type HealthReport } from '~/utils/cardHealthSync';
import { FALLBACK_LEECH_THRESHOLD, frequentLapses, readLeechThreshold } from '~/utils/leechThreshold';
import { requestRescueQuota, type RescueQuota } from '~/utils/cardRescueQuota';
import { type Availability, sentenceKey, ankiSentenceTarget, mappings, summarizeNote, type HealthOverview, type HealthRow, type ReviewInfo } from '~/utils/cardHealth';
import CardHealthSetup from '~/components/user/CardHealthSetup.vue';
import RescueAllowance from '~/components/user/RescueAllowance.vue';
import DropdownContainer from '~/components/search/dropdown/DropdownContainer.vue';
import SegmentContainer from '~/components/search/segment/SegmentContainer.vue';
import CardHealthText from '~/components/user/CardHealthText.vue';
import CardHealthComparison from '~/components/user/CardHealthComparison.vue';
import CardHealthChecks from '~/components/user/CardHealthChecks.vue';
import { readLeechIndex, readUrgency, saveLeechIndex, scanLeeches, urgencyTier, type LeechIndex, type HealthSession, type QueueScan } from '~/utils/liveLeeches';
import RescueProgress from '~/components/user/RescueProgress.vue';
import CardHealthSummary from '~/components/user/CardHealthSummary.vue';
import { rescueState, afterRescue, type FollowUp, readLastLapses, readLeechMetadata, rescueImpact as summarizeRescues, type LeechMetadata } from '~/utils/leechMetadata';
import { useVocabulary } from '~/composables/useVocabulary';
import { ankiStore, getSentenceMappedFields, type AnkiNoteSnapshot } from '~/stores/anki';
import { usePlayerStore } from '~/stores/player';
import type { SearchResult } from '~/types/search';
import { isMobileBrowser } from '~/utils/ankiAddress';
import { handleApiError } from '~/utils/apiError';
import { authIntentStorage } from '~/utils/authAnalytics';
import {
  hasReportedPlusPanel,
  markCardHealthVisited,
  markPlusPanelReported,
  rescuedToday,
} from '~/utils/featureNudges';
import { sessionIntentStorage } from '~/utils/nudgeBudget';
import {
  LEECH_UNDO_TTL_MS,
  deleteLeechUndo,
  rescueDates,
  listLeechUndos,
  saveLeechUndo,
  type LeechUndoRecord,
} from '~/utils/leechUndoStore';

import { fetchWord } from '~/utils/wordLookup';
import { wordAudioClip } from '~/utils/ankiWord';

interface LeechClipItem {
  result: SearchResult;
  watchedMatch: boolean;
  matchTier: 'i1' | 'fallback';
}

interface LeechWordItem {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
  rank: number | null;
  jlpt: string | null;
  state: string;
  lapses: number;
  isLeech: boolean;
  cardCount: number;
  suspendedCount: number;
  ankiNoteId: number | null;
  clips: LeechClipItem[];
  busy?: boolean;
  dictionaryId?: number;
  lookedUp?: boolean;
  clipsExhausted?: boolean;
  skipSegments?: string[];
  samples?: ExampleSample[];
}

interface LeechRescueResponse {
  total: number;
  hasAnkiSource: boolean;
  busy: boolean;
  items: LeechWordItem[];
}

const PAGE_SIZE = 20;
const autoplayKey = () => 'nd:leech-rescue-autoplay:' + account.userId;

const { t, locale } = useI18n();
const localePath = useLocalePath();
const { formatNumber, formatDate, formatRelativeTime } = useFormat();
const { mediaName } = useMediaName();
const { shouldBlur } = useContentRating();
const anki = ankiStore();
const playerStore = usePlayerStore();
const { overview: vocabOverview, loadOverview, markWord } = useVocabulary();

const allCardsCount = ref<number | null>(null);
const healthSession = inject('cardHealthSession', shallowRef<HealthSession | null>(null));
const changedNote = shallowRef<AnkiNoteSnapshot | null>(null);
const queueScan = shallowRef<QueueScan | null>(null);
const live = ref(false);
const lastChecked = ref(0);
const loading = ref(true);
const loadError = ref(false);
const loadingMore = ref(false);
// Frequent lapses start at half of Anki's leech threshold, read from the deck options.
const DEFAULT_LAPSES = frequentLapses(FALLBACK_LEECH_THRESHOLD);
const minimumLapses = ref(DEFAULT_LAPSES);
const leechThreshold = ref(FALLBACK_LEECH_THRESHOLD);
const urgency = shallowRef<Awaited<ReturnType<typeof readUrgency>> | null>(null);

const total = ref(0);
const hasAnkiSource = ref(false);
const items = ref<LeechWordItem[]>([]);
/** Server offset of the next page: rows fetched minus rows the reader removed (ignored) from the result set. */
const nextOffset = ref(0);

/** Position in the frozen list of word IDs for the current drawer session. */
const currentIndex = ref(0);
const clipIndexByWord = ref<Record<number, number>>({});
const loadingMoreClipsFor = ref(new Set<number>());
const revealedSegments = ref<Set<string>>(new Set());

// AnkiConnect live note inspection & update state
const isMobile = ref(false);
const ankiConnected = ref(false);
const checkingAnki = ref(false);
const scanProgress = ref('');
const initializing = ref(true);
const auditProgress = ref<string | null>(null);
const connecting = computed(() => initializing.value || checkingAnki.value);
const syncing = computed(() => connecting.value || auditProgress.value !== null);
const awaitingSource = computed(() => !live.value && !items.value.length && (loading.value || connecting.value));
const syncLabel = computed(() => {
  const batch = queueScan.value;
  if (batch?.shared != null && allCardsCount.value != null) {
    return formatNumber(batch.direct + Math.min(batch.shared, batch.completed)) + ' / ' + formatNumber(allCardsCount.value);
  }
  return auditProgress.value || scanProgress.value;
});
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
let fallbackPending = false;
const pendingReads = new Set<AbortController>();

// A stalled local bridge or API must never leave the page waiting indefinitely.
async function readWithTimeout<T>(read: (signal: AbortSignal) => Promise<T>, ms = 8000): Promise<T> {
  const controller = new AbortController();
  pendingReads.add(controller);
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Leech read cancelled')), { once: true });
    });
    return await Promise.race([read(controller.signal), aborted]);
  } finally {
    clearTimeout(timer);
    pendingReads.delete(controller);
  }
}
const resolvedNoteIdByWord = ref<Record<number, number | null>>({});
const noteSnapshotByNoteId = shallowRef<Record<number, AnkiNoteSnapshot | null>>({});
const loadingNoteForWord = ref<number | null>(null);

/** What "Update card" leaves alone for this card: a part, the leech tag or the suspension. Each word starts with everything on. */
type RescueSkip = 'sentence' | 'translation' | 'audio' | 'image' | 'info' | 'leechTag' | 'suspension';
const rescueSkip = ref<RescueSkip[]>([]);
/** The card's own screenshot, enlarged like a /search one. */
const zoomedOldImage = ref<string | null>(null);
const removeLeechTag = computed(() => !rescueSkip.value.includes('leechTag'));
const unsuspendCards = computed(() => !rescueSkip.value.includes('suspension'));
function toggleRescueSkip(item: RescueSkip) {
  rescueSkip.value = rescueSkip.value.includes(item) ? rescueSkip.value.filter(entry => entry !== item) : [...rescueSkip.value, item];
}
const updatingAnki = ref(false);
const revertingNoteId = ref<number | null>(null);
const markingWordId = ref<number | null>(null);

const undoByWordId = ref<Record<number, LeechUndoRecord>>({});
const undoByNoteId = ref<Record<number, LeechUndoRecord>>({});

const autoplay = ref(true);


const syncedWords = shallowRef<Record<number,string>>({});
const syncedProgress = shallowRef<Record<number,LeechMetadata>>({});
const accountReport = shallowRef<HealthReport>();
const tracked = shallowRef<Record<number, number>>({});
const historyDates = computed(() => {
  const dates = { ...tracked.value };
  for (const record of Object.values(undoByNoteId.value)) dates[record.noteId] = record.updatedAt;
  return dates;
});
const historyRecords = computed(() => Object.entries(historyDates.value).map(([id, updatedAt]) => ({
  noteId: Number(id), updatedAt, headword: undoByNoteId.value[Number(id)]?.headword ?? syncedWords.value[Number(id)] ?? '',
})).sort((a,b) => b.updatedAt - a.updatedAt));
const drawerOpen = ref(false);
const isPhone = useMediaQuery('(max-width: 639.98px)');
type RescueTab = 'due' | 'leeches' | 'risk' | 'rescued' | 'cards' | 'difficult' | 'issues' | 'settings';
const studioRoute = useRoute();
const rescueTab = ref<RescueTab>('cards');
const visibleWordIds = shallowRef<number[]>([]);
const recentOrder = ref(false);
const visibleHistoryIds = shallowRef<number[]>([]);
let inFlightNotes: Record<number, AnkiNoteSnapshot> | null = null;
function visibleNotes() {
  const ids = [selectedItem.value, ...pageItems.value].flatMap(item => item?.ankiNoteId ? [item.ankiNoteId] : []);
  return [...ids, ...visibleHistoryIds.value];
}
function publishVisibleNotes() {
  if (!inFlightNotes) return;
  const additions: Record<number, AnkiNoteSnapshot> = {};
  for (const id of visibleNotes()) {
    const snap = inFlightNotes[id];
    if (snap && snap !== noteSnapshotByNoteId.value[id]) additions[id] = snap;
  }
  if (Object.keys(additions).length) {
    noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, ...additions };
  }
}
function visiblePage(ids: number[], recent: boolean, historyIds: number[]) {
  visibleHistoryIds.value = historyIds;
  visibleWordIds.value = ids;
  recentOrder.value = recent;
  publishVisibleNotes();
}
const session = ref<number[]>([]);
const latestUndo = ref<LeechUndoRecord | null>(null);
const metadata = shallowRef<Record<number, LeechMetadata>>({});
const metadataLoading = ref(false);
const editor = ref<HTMLElement | null>(null);
const writing = computed(() => updatingAnki.value || revertingNoteId.value !== null || markingWordId.value !== null);
const seeking = ref<-1 | 0 | 1>(0);
const locked = computed(() => writing.value || seeking.value !== 0);
const standalone = ref<LeechWordItem | null>(null);
const openingNote = ref(false);
const repeatSince = ref<number>();
const sessionItems = computed(() => {
  if (standalone.value) return [standalone.value];
  return session.value.flatMap(id => byWordId.value.get(id) ?? []);
});
const selectedItem = computed(() => drawerOpen.value ? sessionItems.value[currentIndex.value] ?? null : null);
const isFeedEnd = computed(() => drawerOpen.value && !selectedItem.value);

function detailsFor(item: LeechWordItem) {
  const id = item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId];
  return id ? metadata.value[id] : undefined;
}

function undoFor(item: LeechWordItem) {
  const id = item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId];
  return id ? undoByNoteId.value[id] : undoByWordId.value[item.wordId];
}

const noteIds = computed(() => live.value ? [] : [...new Set(items.value.map(item => item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId])
  .filter((id): id is number => !!id))]);
watch([noteIds, ankiConnected], async ([ids, connected], _, onCleanup) => {
  if (live.value) { metadataLoading.value = false; return; }
  let stale = false;
  onCleanup(() => { stale = true; });
  metadataLoading.value = false;
  if (!connected) {
    metadata.value = {};
    return;
  }
  const missing = ids.filter(id => !metadata.value[id]);
  if (!missing.length) return;
  metadataLoading.value = true;
  try {
    for (let i = 0; i < missing.length; i += PAGE_SIZE) {
      const data = await readLeechMetadata(missing.slice(i, i + PAGE_SIZE), (action, params, options) =>
        anki.executeAction(action, params, options));
      if (stale) return;
      metadata.value = { ...metadata.value, ...data };
    }
  } catch {
    // Local review history is optional, including on older AnkiConnect versions.
  } finally {
    if (!stale) metadataLoading.value = false;
  }
});

// A note is in exactly one queue. History survives removal of the Anki tag.
const queues = computed(() => {
  const leeches: LeechWordItem[] = [];
  const risk: LeechWordItem[] = [];
  for (const item of items.value) {
    if (undoFor(item)) continue;
    if (item.isLeech) leeches.push(item);
    else if (item.lapses >= minimumLapses.value) risk.push(item);
  }
  return { leeches, risk };
});
const showCards = computed(() => rescueTab.value === 'cards' || rescueTab.value === 'due' || rescueTab.value === 'difficult' || rescueTab.value === 'issues' || rescueTab.value === 'settings');
const queue = computed(() => rescueTab.value === 'leeches' || rescueTab.value === 'risk' ? queues.value[rescueTab.value] : []);
const suspendedCount = computed(() => queue.value.filter(item => item.suspendedCount > 0).length);
const allNotes = ref(false);
const attentionCount = inject('cardHealthCount', ref<number | null>(null));
// Known once Anki says which listed cards are due; imported results have no schedule.
const dueCount = ref<number | null>(null);
const rescueDetails = shallowRef<Record<number, LeechMetadata>>({});
// Read rescue outcomes, independently of the visible table page.
watch([historyRecords, ankiConnected, connecting, lastChecked], async ([records, connected, busy], _, cleanup) => {
  rescueDetails.value = {};
  if (!connected || busy || !records.length) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const outsideQueue = records.filter(record => !live.value || !noteSnapshotByNoteId.value[record.noteId]?.cards.length);
  for (let start = 0; start < outsideQueue.length; start += 50) {
    const batch = outsideQueue.slice(start, start + 50);
    const rescues = new Map(batch.map(record => [record.noteId, record.updatedAt]));
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    try {
      const data = await readLeechMetadata([...rescues.keys()], (action, params, options) =>
        anki.executeAction(action, params, { ...options, signal }), undefined, { rescues });
      if (controller.signal.aborted) return;
      rescueDetails.value = { ...rescueDetails.value, ...data };
    } catch {
      if (controller.signal.aborted) return;
    }
  }
}, { immediate: true });
function progressFor(id: number) {
  const data = rescueDetails.value[id]?.followUp ?? metadata.value[id]?.followUp ?? syncedProgress.value[id]?.followUp;
  return data?.since === historyDates.value[id] ? data : undefined;
}
const progressFilter = ref<ReturnType<typeof rescueState> | null>(null);
const progressTiles = [
  { key: 'waiting', icon: mdiClockOutline, tone: 'text-ink-muted' },
  { key: 'monitoring', icon: mdiChartTimelineVariant, tone: 'text-sky-600 dark:text-sky-400' },
  { key: 'improving', icon: mdiTrendingUp, tone: 'text-teal-600 dark:text-teal-400' },
  { key: 'recovered', icon: mdiCheckCircleOutline, tone: 'text-emerald-600 dark:text-emerald-400' },
  { key: 'attention', icon: mdiAlertCircleOutline, tone: 'text-yellow-600 dark:text-yellow-300' },
  { key: 'unavailable', icon: mdiHelpCircleOutline, tone: 'text-ink-muted' },
] as const;
const rescueImpact = computed(() => summarizeRescues(historyRecords.value.map(record => progressFor(record.noteId))));
const summary = computed(() => {
  const states = historyRecords.value.map(record => rescueState(progressFor(record.noteId)));
  return progressTiles.map(tile => ({ ...tile, count: states.filter(state => state === tile.key).length }))
    .filter(tile => tile.count > 0);
});
watch(summary, tiles => {
  if (!tiles.some(tile => tile.key === progressFilter.value)) progressFilter.value = null;
});
const issueCount = ref<number | null>(null);
// Every card is a view of its own, beside the cards that need attention.
const rescueTabs = computed(() => [
  { id: 'cards', label: t('cardHealth.attention'), count: attentionCount.value },
  ...(ankiConnected.value || allCardsCount.value != null ? [{ id: 'all', label: t('cardHealth.tab'), count: allCardsCount.value }] as const : []),
  { id: 'rescued', label: t('mining.leeches.rescued'), count: historyRecords.value.length },
  // A count, so cards waiting for cleanup are not forgotten.
  { id: 'issues', label: t('cardHealth.cleanup'), count: issueCount.value || null },
] as const);
// Leeches and frequent lapses are filters of the one rescue list, not tabs.
const attentionFilters = computed(() => [
  { id: 'cards', label: t('cardHealth.all'), count: null },
  { id: 'due', label: t('cardHealth.dueSoon'), count: dueCount.value },
  { id: 'leeches', label: t('vocabulary.wordsTable.leeches'), count: queues.value.leeches.length },
  { id: 'risk', label: t('mining.leeches.frequentLapses'), count: queues.value.risk.length },
] as const);
const inAttention = computed(() => rescueTab.value === 'cards' || rescueTab.value === 'due' || rescueTab.value === 'leeches' || rescueTab.value === 'risk');
const partialCount = computed(() => live.value ? !lastChecked.value : nextOffset.value < total.value);
const reviews = computed(() => {
  const records: ReviewInfo[] = [];
  for (const status of ['leeches', 'risk'] as const) {
    for (const item of queues.value[status]) {
      const details = detailsFor(item);
      records.push({
        id: item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId] ?? -item.wordId,
        status, wordId: item.wordId, word: item.headword,
        // Dictionary lookups resolve independently. Only the visible row or
        // an active search needs to track a change to these fields.
        get reading() { return item.reading; },
        get gloss() { return item.gloss; },
        lapses: item.lapses, decks: details?.decks, lastLapse: details?.lastLapse,
        urgency: item.ankiNoteId ? urgencyTier(item.ankiNoteId, urgency.value, item.suspendedCount > 0) : undefined,
      });
    }
  }
  const queued = new Map(records.map(row => [row.id, row]));
  for (const record of historyRecords.value) {
    // Once undo expires, tracking must not hide a card that needs rescue again.
    const canUndo = !!undoByNoteId.value[record.noteId];
    const followUp = progressFor(record.noteId);
    const current = queued.get(record.noteId);
    if (current && rescueTab.value !== 'rescued') {
      current.updatedAt = record.updatedAt;
      current.followUp = followUp;
      continue;
    }
    if (!canUndo && rescueTab.value !== 'rescued' && rescueState(followUp) !== 'attention') continue;
    const details = rescueDetails.value[record.noteId] ?? metadata.value[record.noteId] ?? syncedProgress.value[record.noteId];
    records.push({
      id: record.noteId, status: 'rescued', queued: !!current, canUndo, followUp, word: record.headword, updatedAt: record.updatedAt,
      lapses: details?.lapses, lastLapse: details?.lastLapse, decks: details?.decks,
    });
  }
  return records;
});
// Notes whose original card the account keeps, and the restore the preview panel offers for them.
const originalIds = shallowRef(new Set<number>());
const restoringOriginal = ref<number | null>(null);
async function restoreOriginal(noteId: number) {
  const client = syncClient;
  if (!client || restoringOriginal.value != null || locked.value || checkingAnki.value || !ankiConnected.value) return false;
  restoringOriginal.value = noteId;
  try {
    const original = await client.original(noteId);
    const result = original && await anki.restoreOriginalNote(noteId, original.fields);
    if (!result) {
      useToastError(t('cardHealth.restoreFailed'), POSITION.TOP_RIGHT);
      return false;
    }
    // Back to the mined card: it is no longer a rescue, so stop tracking it and drop its undo.
    await client.restore(noteId).catch(() => {});
    const record = undoByNoteId.value[noteId];
    const headword = record?.headword ?? syncedWords.value[noteId] ?? '';
    const remaining = { ...tracked.value };
    delete remaining[noteId];
    tracked.value = remaining;
    rescueDates(trackingKey.value, { noteId, updatedAt: null });
    if (record) {
      await deleteLeechUndo(noteId, record.scope).catch(() => {});
      const words = { ...undoByWordId.value };
      delete words[record.wordId];
      undoByWordId.value = words;
      const notes = { ...undoByNoteId.value };
      delete notes[noteId];
      undoByNoteId.value = notes;
      if (latestUndo.value?.noteId === noteId) latestUndo.value = null;
    }
    const fresh = await anki.getNoteSnapshot(noteId).catch(() => null);
    if (fresh) updateLocalNote(fresh);
    usePostHog()?.capture('card_original_restored', { missing_media: result.missing ?? 0 });
    useToastSuccess([
      t('cardHealth.restoredOriginal', { word: headword }),
      ...(result.missing ? [t('cardHealth.missingMedia', { n: result.missing }, result.missing)] : []),
    ].join(' · '), POSITION.TOP_RIGHT);
    return true;
  } catch (error) {
    handleApiError('cardHealth.restoreOriginal', error, { toastKey: 'cardHealth.restoreFailed' });
    return false;
  } finally {
    restoringOriginal.value = null;
  }
}
provide(originalCardKey, { ids: originalIds, busy: restoringOriginal, restore: restoreOriginal });

function undoReview(id: number) {
  const record = undoByNoteId.value[id];
  if (record) void revertAnkiUpdate(record);
}

function examplePath(item: LeechWordItem) {
  return localePath(`/search/${encodeURIComponent(item.headword)}`);
}

// Prioritize the drawer, then the visible page. Keep search traffic bounded.
let workers = 0;
let pending: LeechWordItem[] = [];
const byWordId = computed(() => new Map(items.value.map(item => [item.wordId, item])));
const pageItems = computed(() => visibleWordIds.value.flatMap(id => byWordId.value.get(id) ?? []));

// Review logs can dwarf the notes. Read them for the visible rows, or for
// the full queue only when the user needs a global last-lapse ordering.
const dated = new Map<number, number | null>();
const outcomes = new Map<number, FollowUp>();
const historyTargets = computed(() => {
  if (!live.value || !ankiConnected.value) return [];
  const trackedIds = historyRecords.value.map(record => record.noteId);
  if (rescueTab.value === 'rescued') return trackedIds;
  if (rescueTab.value === 'settings' || (issueCount.value === 0 && rescueTab.value === 'issues')) return trackedIds;
  const targets = recentOrder.value && !showCards.value && !checkingAnki.value ? queue.value : pageItems.value;
  return [...new Set([...trackedIds, ...targets.flatMap(item => item.ankiNoteId && item.lapses > 0 ? [item.ankiNoteId] : [])])];
});
// Start reading visible dates as soon as the card IDs arrive. The first and
// final publications of the same scan must not cancel or repeat that read.
const historyKey = computed(() => historyTargets.value
  .filter(id => noteSnapshotByNoteId.value[id]?.cards.length)
  .map(id => [id, historyDates.value[id]].join(':')).join(','));
const historyGeneration = ref(0);
watch([historyKey, historyGeneration], async (_, __, cleanup) => {
  const ids = historyTargets.value.filter(id => noteSnapshotByNoteId.value[id]?.cards.length &&
    (!dated.has(id) || historyDates.value[id] !== outcomes.get(id)?.since));
  if (!ids.length) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const updates: Record<number, LeechMetadata> = {};
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    const cards = (id: number) => noteSnapshotByNoteId.value[id]?.cards ?? [];
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const observed = new Map<number, FollowUp>();
    const dates = await readLastLapses(batch.flatMap(cards), (action, params, options) =>
      anki.executeAction(action, params, { ...options, signal }), logs => {
        for (const id of batch) {
          const rescue = historyDates.value[id];
          if (!rescue) continue;
          const result = afterRescue(cards(id), logs, rescue);
          if (result) observed.set(id, result);
        }
      });
    if (controller.signal.aborted) return;
    if (signal.aborted || !dates) break;
    for (const id of batch) {
      const details = metadata.value[id];
      if (!details) continue;
      const latest = Math.max(0, ...cards(id).map(card => dates[card] ?? 0));
      const followUp = observed.get(id);
      if (followUp) outcomes.set(id, followUp);
      updates[id] = { ...details, lastLapse: latest || null, followUp };
    }
  }
  for (const [id, details] of Object.entries(updates)) dated.set(Number(id), details.lastLapse);
  if (healthSession.value && !checkingAnki.value) healthSession.value.dates = dated;
  metadata.value = { ...metadata.value, ...updates };
});
// Cached headwords are enough to query Nadeshiko even when Anki is closed.
watch([pageItems, selectedItem, live, showCards], () => {
  if (!live.value) return;
  pending = [...new Set([...(selectedItem.value ? [selectedItem.value] : []), ...(showCards.value ? [] : pageItems.value)])]
    .filter(item => !item.lookedUp);
  while (pending.length && workers < 2) void fillPage();
});

async function fillPage() {
  workers++;
  try {
    while (pending.length && !disposed) {
      const item = pending.shift()!;
      item.lookedUp = true;
      await resolveDictionary(item);
    }
  } finally {
    workers--;
  }
}

async function resolveDictionary(item: LeechWordItem) {
  try {
    const result = await readWithTimeout(signal => $fetch<{ words: Array<{
      wordId: number; headword: string; reading: string | null; gloss: string; rank: number | null; state: string;
    }> }>(`/v1/user/vocabulary/search?q=${encodeURIComponent(item.headword)}`, { signal, retry: 0 }));
    const exact = result.words.filter(word => word.headword === item.headword && (!item.reading || word.reading === item.reading));
    if (exact.length !== 1) return;
    const word = exact[0]!;
    item.dictionaryId = word.wordId;
    item.reading ||= word.reading;
    item.gloss = word.gloss;
    item.rank = word.rank;
    item.state = word.state;
    if (word.state === 'ignored' && item.ankiNoteId && !drawerOpen.value) {
      hiddenNotes.add(item.ankiNoteId);
      items.value = items.value.filter(row => row !== item);
      total.value = nextOffset.value = items.value.length;
    }
  } catch {
    // Dictionary enrichment is optional for editing an Anki note.
  }
}

// A saved note can disappear from both queues after its first rescue.
async function replaceExample(row: HealthRow) {
  if (!ankiConnected.value || openingNote.value || locked.value || checkingAnki.value || drawerOpen.value) return;
  const key = sessionKey.value;
  const tab = rescueTab.value;
  openingNote.value = true;
  try {
    const snapshot = await readWithTimeout(signal => anki.getNoteSnapshot(row.id, signal));
    if (disposed || key !== sessionKey.value || tab !== rescueTab.value || drawerOpen.value) return;
    const profile = anki.activeProfile;
    if (!profile || !snapshot || snapshot.noteId !== row.id || snapshot.modelName !== profile.model) {
      useToastError(t('mining.leeches.noteNotFoundHint'), POSITION.TOP_RIGHT);
      return;
    }
    const note = summarizeNote({
      noteId: row.id, modelName: snapshot.modelName, cards: snapshot.cards,
      fields: Object.fromEntries(Object.entries(snapshot.fields).map(([name, value]) => [name, { value }])),
    }, mappings(profile), null);
    if (!note.word || note.word !== row.word) {
      useToastError(t('mining.leeches.noteNotFoundHint'), POSITION.TOP_RIGHT);
      return;
    }
    noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, [row.id]: snapshot };
    openedRow.value = row;
    const wordId = -row.id;
    repeatSince.value = historyDates.value[row.id];
    standalone.value = {
      wordId, ankiNoteId: row.id, headword: note.word, reading: note.reading || null,
      gloss: row.review?.gloss ?? '', rank: null, jlpt: null, state: 'unknown',
      isLeech: snapshot.tags.includes('leech'), lapses: row.review?.lapses ?? 0,
      suspendedCount: snapshot.suspendedCardIds.length, cardCount: snapshot.cards.length, clips: [],
    };
    seedSuggestions(standalone.value, note.sentence, undoFor(standalone.value)?.segmentPublicId);
    session.value = [wordId];
    currentIndex.value = 0;
    clipIndexByWord.value[wordId] = 0;
    drawerOpen.value = true;
    if (!live.value) void firstClips(standalone.value);
  } catch {
    useToastError(t('mining.leeches.noteNotFoundHint'), POSITION.TOP_RIGHT);
  } finally {
    openingNote.value = false;
  }
}

function openEditor(wordId: number, sequence: number[]) {
  for (const id of sequence) {
    const item = byWordId.value.get(id);
    if (item) seedSuggestions(item);
  }
  standalone.value = null;
  repeatSince.value = undefined;
  const index = sequence.indexOf(wordId);
  if (index < 0) return;
  seeking.value = 0;
  session.value = sequence.slice();
  drawerOpen.value = true;
  goTo(index);
}

function closeEditor() {
  if (writing.value) return;
  seeking.value = 0;
  drawerOpen.value = false;
  standalone.value = null;
  repeatSince.value = undefined;
  latestUndo.value = null;
  stopPreview();
}

watch(selectedItem, () => {
  waitingForNext.value = false;
  if (editor.value) editor.value.scrollTop = 0;
});

const selectedClipIndex = computed(() => {
  const item = selectedItem.value;
  if (!item || item.clips.length === 0) return 0;
  const idx = clipIndexByWord.value[item.wordId] ?? 0;
  return Math.max(0, Math.min(idx, item.clips.length - 1));
});

const selectedClip = computed<LeechClipItem | null>(() => {
  const item = selectedItem.value;
  if (!item || item.clips.length === 0) return null;
  return item.clips[selectedClipIndex.value] ?? item.clips[0] ?? null;
});

const checksPanel = ref<InstanceType<typeof CardHealthChecks> | null>(null);
const comprehension = computed(() => selectedClip.value?.result.segment.comprehension);
const unfamiliarWords = computed(() => [...new Set(
  (comprehension.value?.unknownWords ?? []).map(word => word.trim()).filter(Boolean),
)]);

const currentUnknownWords = computed<string[]>(() => {
  const sentence = oldCard.value?.sentence;
  if (!activeNoteId.value || !sentence) return [];
  return checksPanel.value?.unknownFor(activeNoteId.value, sentence) ?? [];
});

// Compare distinct unfamiliar words other than the card target on both sides.
// Do not infer an improvement from a missing analysis or an incomplete label list.
const difficultyChange = computed(() => {
  const sentence = oldCard.value?.sentence;
  const item = selectedItem.value;
  const info = comprehension.value;
  if (!item || !activeNoteId.value || !sentence || !info || clipIsBlurred.value || !willReplace('sentence')) return;
  const previous = checksPanel.value?.unknownFor(activeNoteId.value, sentence);
  if (!previous) return;
  const ids = new Set(info.unknownTokens?.map(token => token.wordId));
  let after: number;
  if (ids.size && ids.size === info.unknownCount) {
    const target = item.dictionaryId ?? (item.wordId > 0 ? item.wordId : undefined);
    for (const token of info.unknownTokens ?? []) {
      if (token.wordId === target || token.word === item.headword) ids.delete(token.wordId);
    }
    after = ids.size;
  } else {
    if (unfamiliarWords.value.length !== info.unknownCount) return;
    after = unfamiliarWords.value.filter(word => word !== item.headword).length;
  }
  return { before: previous.length, after, words: previous };
});

function hiddenClip(clip: LeechClipItem) {
  const { contentRating, publicId } = clip.result.segment;
  return Boolean(contentRating) && shouldBlur(contentRating) && !revealedSegments.value.has(publicId);
}
const clipIsBlurred = computed(() => !!selectedClip.value && hiddenClip(selectedClip.value));
const waitingForNext = ref(false);
const { openModals } = useModalState();
const atClipEnd = computed(() => selectedClipIndex.value + 1 >= (selectedItem.value?.clips.length ?? 0));
const clipList = ref<HTMLElement | null>(null);
const onlyWatched = ref(false);
const clipSort = ref<'default' | 'unknownAsc' | 'unknownDesc'>('default');
const clipSortOptions = computed(() => [
  { value: 'default', label: t('cardHealth.sortDefault'), icon: mdiSort },
  { value: 'unknownAsc', label: t('cardHealth.sortFewestUnknown'), icon: mdiSortAscending },
  { value: 'unknownDesc', label: t('cardHealth.sortMostUnknown'), icon: mdiSortDescending },
] as const);
const visibleClipEntries = computed(() => {
  const clips = selectedItem.value?.clips ?? [];
  let entries = clips.map((clip, originalIndex) => ({ clip, originalIndex }));
  if (onlyWatched.value) {
    entries = entries.filter(entry => entry.clip.watchedMatch);
  }
  // The card's own sentence is not a replacement; drop it unless it is all there is.
  const others = entries.filter(entry => !isCurrentSentence(entry.clip));
  if (others.length) entries = others;
  if (clipSort.value !== 'default') {
    entries = [...entries].sort((a, b) => {
      const ua = a.clip.result.segment.comprehension?.unknownCount ?? Number.MAX_SAFE_INTEGER;
      const ub = b.clip.result.segment.comprehension?.unknownCount ?? Number.MAX_SAFE_INTEGER;
      return clipSort.value === 'unknownAsc' ? ua - ub : ub - ua;
    });
  }
  return entries;
});
const suggestionResults = computed(() => ({ results: visibleClipEntries.value.map(entry => entry.clip.result) }));

function selectVisibleClip(visibleIndex: number) {
  if (locked.value) return;
  const entry = visibleClipEntries.value[visibleIndex];
  if (!entry) return;
  cycleClip(entry.originalIndex - selectedClipIndex.value);
}

// On small screens the original and suggestions share the editor's scroll area.
function suggestionViewport(list: HTMLElement) {
  return list.scrollHeight > list.clientHeight ? list : editor.value;
}

function showSelectedClip() {
  const list = clipList.value;
  const row = list?.querySelector<HTMLElement>('[data-testid="segment-card"][data-selected="true"]');
  if (!list || !row) return;
  const viewport = suggestionViewport(list);
  if (!viewport) return;
  const top = row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  if (top < 0 || top + row.offsetHeight > viewport.clientHeight) {
    viewport.scrollTop += top - Math.max(0, (viewport.clientHeight - row.offsetHeight) / 2);
  }
}
watch([selectedClip, clipList], ([, list], [, previousList]) => {
  // Keep the original visible on first open, even if the first clip is below the fold.
  if (list === previousList || selectedClipIndex.value > 0) showSelectedClip();
}, { flush: 'post' });

function onSuggestionScroll(event: Event) {
  if (isTokenTooltipOpen.value) dismissTokenTooltips();
  const list = clipList.value;
  const viewport = event.currentTarget as HTMLElement;
  const item = selectedItem.value;
  if (!list || !item || item.clipsExhausted || item.busy || !viewport.clientHeight) return;
  if (viewport !== suggestionViewport(list)) return;
  if (viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 300) void loadMoreClips(item, true);
}

const sentenceMappedFields = computed(() => getSentenceMappedFields(anki.activeProfile));

const activeNoteId = computed<number | null>(() => {
  const item = selectedItem.value;
  if (!item) return null;
  if (item.wordId in resolvedNoteIdByWord.value) {
    return resolvedNoteIdByWord.value[item.wordId] ?? null;
  }
  return item.ankiNoteId ?? null;
});

const activeProgress = computed(() => activeNoteId.value ? progressFor(activeNoteId.value) : undefined);

/** The row a dialog was opened from, until the checks panel can answer for the note itself. */
const openedRow = shallowRef<HealthRow | null>(null);
const ISSUE_ICONS: Record<HealthRow['issues'][number]['key'], string> = {
  word: mdiTextBoxRemoveOutline,
  wordAudio: mdiVolumeOff,
  sentenceAudio: mdiVolumeOff,
  image: mdiImageOffOutline,
  sentence: mdiTextBoxRemoveOutline,
  missing: mdiFileAlertOutline,
  duplicates: mdiContentDuplicate,
  offTarget: mdiTargetVariant,
  difficult: mdiSchoolOutline,
};
/**
 * Why this card is in front of the reader: its leech/lapse state, then each problem the content checks found.
 */
const cardProblems = computed(() => {
  const item = selectedItem.value;
  const noteId = activeNoteId.value;
  if (!item) return [];
  const row = (noteId ? checksPanel.value?.rowFor(noteId) : undefined)
    ?? (openedRow.value && openedRow.value.id === noteId ? openedRow.value : undefined);
  const problems: { key: string; label: string; description: string; icon: string; count?: number }[] = [];
  const n = item.lapses;
  const leech = item.isLeech || row?.review?.status === 'leeches';
  if (leech) {
    problems.push({
      key: 'status', icon: mdiAlertCircleOutline, label: t('vocabulary.wordsTable.leechBadge'), count: n,
      description: n ? t('cardHealth.why.leech', { n }) : t('cardHealth.why.leechPlain'),
    });
  } else if (row?.review?.status === 'risk' && n) {
    problems.push({ key: 'status', icon: mdiAlertCircleOutline, label: t('mining.leeches.frequentLapses'), count: n, description: t('cardHealth.why.risk', { n }) });
  } else if (n) {
    problems.push({ key: 'lapses', icon: mdiAlertCircleOutline, label: t('vocabulary.wordsTable.lapsesCount', { n }), description: t('cardHealth.why.lapses', { n }) });
  }
  for (const issue of row?.issues ?? []) {
    // Details per check (utils/cardHealth.ts): the mapped field names for empty fields, the absent file names
    // for missing media, and "+N · word、word" for a difficult sentence.
    let params: Record<string, string | number> = { field: issue.detail };
    if (issue.key === 'missing') params = { files: issue.detail };
    if (issue.key === 'difficult') {
      const [, count, words] = /^\+(\d+) · (.*)$/.exec(issue.detail) ?? [];
      params = { n: Number(count ?? 0), words: words ?? issue.detail };
    }
    problems.push({ key: issue.key, icon: ISSUE_ICONS[issue.key], label: t('cardHealth.' + issue.key), description: t('cardHealth.why.' + issue.key, params) });
  }
  return problems;
});
/** The row's supporting facts, so the dialog never knows less than the list it was opened from. */
const cardFacts = computed(() => {
  const noteId = activeNoteId.value;
  if (!noteId) return null;
  const row = checksPanel.value?.rowFor(noteId) ?? (openedRow.value?.id === noteId ? openedRow.value : undefined);
  const review = row?.review;
  const rescuedAt = historyDates.value[noteId];
  const lastLapse = review?.lastLapse ?? dated.get(noteId) ?? null;
  return {
    due: review?.urgency === 0 || review?.urgency === 1,
    lastLapse: lastLapse ? relativeDay(lastLapse) : '',
    lastLapseTitle: lastLapse ? new Date(lastLapse).toLocaleString(locale.value) : '',
    rescued: rescuedAt ? relativeDay(rescuedAt) : '',
    state: rescuedAt ? rescueState(progressFor(noteId)) : null,
  };
});
const relativeFormat = computed(() => new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto' }));
function relativeDay(timestamp: number) {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return relativeFormat.value.format((day(new Date(timestamp)) - day(new Date())) / 86400000, 'day');
}
const activeSnapshot = computed<AnkiNoteSnapshot | null>(() => {
  const nid = activeNoteId.value;
  if (!nid) return null;
  return noteSnapshotByNoteId.value[nid] ?? null;
});

const comparing = ref(false);
const previewExpanded = ref(false);
const { openDropdownId, isTokenTooltipOpen, dismissTokenTooltips } = useDropdownState();
watch(comparing, () => { previewExpanded.value = false; });
const compatibleMappedFields = computed(() => {
  const snap = activeSnapshot.value;
  if (!snap) return sentenceMappedFields.value;
  return sentenceMappedFields.value.filter((f) => f.key in snap.fields);
});

type PreviewKind = 'image' | 'audio' | 'sentence' | 'translation' | 'info';
watch(activeNoteId, () => { rescueSkip.value = []; });
/** A mapped field is written unless the reader skips every card part it fills. */
const selectedFieldKeys = computed(() => compatibleMappedFields.value.filter((field) => {
  const kinds = fieldKinds(field.value);
  return !kinds.length || kinds.some(kind => !rescueSkip.value.includes(kind));
}).map(field => field.key));
/** The card parts this Anki profile's mapped fields can fill, for the Settings switches. */
const mappedParts = computed(() => PART_ORDER.filter(kind => compatibleMappedFields.value.some(field => fieldKinds(field.value).includes(kind))));
/** The switches on the chosen sentence: the parts of it the note can take. */
const rescueOptions = computed(() =>
  mappedParts.value.map(kind => ({ key: kind as RescueSkip, label: t(`cardHealth.parts.${kind}`), testid: `rescue-part-${kind}` })));
/** Changes to the card itself, not the sentence: they sit by Update card, when they apply. */
const cardOptions = computed(() => [
  ...(activeNoteHasLeechTag.value ? [{ key: 'leechTag' as const, label: t('mining.leeches.removeLeechTag'), testid: 'rescue-remove-leech' }] : []),
  ...(activeNoteSuspendedCount.value ? [{ key: 'suspension' as const, label: t('mining.leeches.unsuspendCard'), testid: 'rescue-unsuspend' }] : []),
]);

/** Which part of the card a mapped field fills, read from its template placeholders. */
function fieldKinds(template: string): PreviewKind[] {
  const kinds: PreviewKind[] = [];
  if (template.includes('{image}')) kinds.push('image');
  if (template.includes('{sentence-audio}')) kinds.push('audio');
  if (/\{(?:sentence-jp|content_jp_highlight|sentence-furigana)\}/.test(template)) kinds.push('sentence');
  if (/\{(?:sentence-en|sentence-es)\}/.test(template)) kinds.push('translation');
  if (template.includes('{sentence-info}')) kinds.push('info');
  return kinds;
}

function firstImageFilename(raw: string | undefined): string | null {
  const match = /<img\b[^>]*\bsrc=["']?([^"'>\s]+)/i.exec(raw ?? '');
  return match?.[1] ? match[1].replace(/&amp;/g, '&') : null;
}

function firstSoundFilename(raw: string | undefined): string | null {
  const match = /\[sound:([^\]]+)\]/i.exec(raw ?? '');
  return match?.[1] ?? null;
}

interface CardSide {
  imageFile: string | null;
  audioFile: string | null;
  sentence: string | null;
  sentenceTarget?: string;
  translation: string | null;
}

/** The reader's card as it is in Anki today, reduced to the parts this page can replace. */
const oldCard = computed<CardSide | null>(() => {
  const snap = activeSnapshot.value;
  if (!snap) return null;
  const side: CardSide = { imageFile: null, audioFile: null, sentence: null, translation: null };
  for (const field of compatibleMappedFields.value) {
    const raw = snap.fields[field.key];
    for (const kind of fieldKinds(field.value)) {
      if (kind === 'image') side.imageFile ??= firstImageFilename(raw);
      if (kind === 'audio') side.audioFile ??= firstSoundFilename(raw);
      if (kind === 'sentence' && !side.sentence) {
        side.sentence = summarizeAnkiField(raw).text || null;
        side.sentenceTarget = ankiSentenceTarget(raw ?? '');
      }
      if (kind === 'translation') side.translation ??= summarizeAnkiField(raw).text || null;
    }
  }
  // Notes often keep the picture or sentence audio in a field the profile does not map (e.g. "Picture"),
  // so fall back to the first image and sound found anywhere on the note.
  for (const raw of Object.values(snap.fields)) {
    side.imageFile ??= firstImageFilename(raw);
    side.audioFile ??= firstSoundFilename(raw);
  }
  return side;
});

function isCurrentSentence(clip: LeechClipItem) {
  const sentence = oldCard.value?.sentence;
  return !!sentence && sentenceKey(clip.result.segment.textJa.content) === sentenceKey(sentence);
}
// Opening a card whose first clip is its own sentence starts on the first real alternative instead.
watch(() => [selectedClip.value, oldCard.value?.sentence] as const, ([clip]) => {
  if (!clip || locked.value || !isCurrentSentence(clip)) return;
  const first = visibleClipEntries.value[0];
  if (first && !isCurrentSentence(first.clip)) cycleClip(first.originalIndex - selectedClipIndex.value);
}, { flush: 'post' });

const PART_ORDER: PreviewKind[] = ['sentence', 'translation', 'audio', 'image', 'info'];
/** For each card part, whether the update will overwrite it (some selected field fills that part). */
const replacedKinds = computed<Set<PreviewKind>>(() => {
  const out = new Set<PreviewKind>();
  for (const field of compatibleMappedFields.value) {
    if (!selectedFieldKeys.value.includes(field.key)) continue;
    for (const kind of fieldKinds(field.value)) out.add(kind);
  }
  return out;
});

/** Data URLs for media read from the reader's Anki folder, keyed by filename. `null` means Anki had no such file. */
const ankiMedia = ref<Record<string, string | null>>({});
const playingOldAudio = ref(false);
let oldAudioEl: HTMLAudioElement | null = null;

async function loadAnkiMedia(filename: string | null) {
  if (!filename || filename in ankiMedia.value) return;
  ankiMedia.value = { ...ankiMedia.value, [filename]: null };
  try {
    const url = await anki.retrieveMediaDataUrl(filename);
    ankiMedia.value = { ...ankiMedia.value, [filename]: url };
  } catch {
    // Leave null: the preview falls back to a placeholder.
  }
}

function stopOldAudio() {
  oldAudioEl?.pause();
  oldAudioEl = null;
  playingOldAudio.value = false;
}

function stopPreview() {
  stopOldAudio();
  stopWordAudio();
  if (playerStore.isPreview) playerStore.hidePlayer();
}

function toggleOldAudio() {
  const file = oldCard.value?.audioFile;
  const url = file ? ankiMedia.value[file] : null;
  if (!url) return;
  if (playingOldAudio.value) {
    stopOldAudio();
    return;
  }
  stopPreview();
  const audio = new Audio(url);
  oldAudioEl = audio;
  audio.volume = playerStore.volume;
  audio.playbackRate = playerStore.playbackRate;
  const finish = () => {
    if (oldAudioEl === audio) stopOldAudio();
  };
  audio.addEventListener('ended', finish, { once: true });
  audio.addEventListener('error', finish, { once: true });
  playingOldAudio.value = true;
  void audio.play().catch(finish);
}

// Word audio: the note's field mapped to `{word-audio}` alone, the recording in it now, and the
// dictionary's recording that a rescue can put there instead. Off by default: it is not part of the sentence.
const wordAudioField = computed(() => {
  const snap = activeSnapshot.value;
  if (!snap) return null;
  return anki.activeProfile?.fields.find(field => field.value?.trim() === '{word-audio}' && field.key in snap.fields) ?? null;
});
const currentWordAudio = computed(() => {
  const field = wordAudioField.value;
  return field ? firstSoundFilename(activeSnapshot.value?.fields[field.key]) : null;
});
watch(currentWordAudio, file => { void loadAnkiMedia(file); }, { immediate: true });
const newWordAudio = shallowRef<{ url: string; filename: string } | null>(null);
watch(() => [selectedItem.value?.headword, selectedItem.value?.reading] as const, async ([headword, reading], _, cleanup) => {
  newWordAudio.value = null;
  if (!headword) return;
  let stale = false;
  cleanup(() => { stale = true; });
  const lookup = await fetchWord({ lemma: headword, surface: headword, reading: reading ?? '', pos: '' }, locale.value).catch(() => null);
  if (stale || !lookup) return;
  const word = lookup.candidates.find(entry => entry.headword === headword && (!reading || entry.reading === reading))
    ?? lookup.candidates.find(entry => entry.headword === headword);
  newWordAudio.value = word ? wordAudioClip(word) : null;
}, { immediate: true });
const replaceWordAudio = ref(false);
watch(activeNoteId, () => { replaceWordAudio.value = false; });
/** Whether the footer offers word audio: the note has the field and the dictionary has a recording. */
const canReplaceWordAudio = computed(() => !!wordAudioField.value && !!newWordAudio.value);
const playingWordAudio = ref<'current' | 'new' | null>(null);
let wordAudioEl: HTMLAudioElement | null = null;
function stopWordAudio() {
  wordAudioEl?.pause();
  wordAudioEl = null;
  playingWordAudio.value = null;
}
function toggleWordAudio(which: 'current' | 'new') {
  const url = which === 'current'
    ? (currentWordAudio.value ? ankiMedia.value[currentWordAudio.value] : null)
    : newWordAudio.value?.url;
  if (playingWordAudio.value === which) { stopWordAudio(); return; }
  stopPreview();
  if (!url) return;
  const audio = new Audio(url);
  wordAudioEl = audio;
  audio.volume = playerStore.volume;
  const finish = () => { if (wordAudioEl === audio) stopWordAudio(); };
  audio.addEventListener('ended', finish, { once: true });
  audio.addEventListener('error', finish, { once: true });
  playingWordAudio.value = which;
  void audio.play().catch(finish);
}

/** True when the update writes this part of the card; without a live note everything shown is new. */
function willReplace(kind: PreviewKind): boolean {
  return !oldCard.value || replacedKinds.value.has(kind);
}

const activeNoteHasLeechTag = computed(() =>
  Boolean(activeSnapshot.value?.tags.some((tag) => tag.toLowerCase() === 'leech')),
);

const activeNoteSuspendedCount = computed(() => activeSnapshot.value?.suspendedCardIds.length ?? 0);

const activeUndoRecord = computed<LeechUndoRecord | null>(() => {
  const item = selectedItem.value;
  if (!item) return null;
  const undo = undoFor(item);
  if (item === standalone.value && undo?.updatedAt === repeatSince.value) return null;
  return undo ?? null;
});

const undoTarget = computed(() => activeUndoRecord.value ?? latestUndo.value);

/** Keep the same action mounted even when the current card cannot be updated. */
const rescueBlocker = computed<'offline' | 'mobile' | 'noFields' | 'loadingNote' | 'noNote' | 'noClip' | null>(() => {
  const item = selectedItem.value;
  if (!item) return 'noClip';
  if (isMobile.value) return 'mobile';
  if (checkingAnki.value) return 'loadingNote';
  if (!ankiConnected.value) return 'offline';
  if (sentenceMappedFields.value.length === 0) return 'noFields';
  if (loadingNoteForWord.value === item.wordId) return 'loadingNote';
  if (!activeNoteId.value || !activeSnapshot.value) return 'noNote';
  if (!selectedClip.value || compatibleMappedFields.value.length === 0) return 'noClip';
  return null;
});

const account = userStore();
const trackingKey = computed(() => 'nd:health:rescues:' + JSON.stringify([account.userId, anki.activeProfile?.id, anki.activeProfile?.serverAddress]));
watch(trackingKey, key => {
  closeEditor();
  undoByWordId.value = {};
  undoByNoteId.value = {};
  tracked.value = rescueDates(key);
  syncClient = undefined;
  appliedEpoch = 0;
  analysisPaused.value = false;
  clearTarget.value = null;
  syncReady.value = false;
  syncedMinimum.value = undefined;
  syncedWords.value = {};
  syncedProgress.value = {};
  accountReport.value = undefined;
  latestUndo.value = null;
  healthSession.value = null;
  restoredTable.value = undefined;
  items.value = [];
  live.value = false;
  lastChecked.value = 0;
  metadata.value = {};
  noteSnapshotByNoteId.value = {};
  ankiConnected.value = false;
  generation++;
  loading.value = true;
  restoreThreshold();
  initializing.value = true;
  void initializeAccount().then(() => {
    if (disposed || key !== trackingKey.value) return;
    initializing.value = false;
    void checkAnkiConnection();
  });
});
const rescueQuota = ref<RescueQuota | null>(null);
const unlimited = computed(() => isSmartSearchFilterAllowed(rescueQuota.value ?? vocabOverview.value?.access));
const exhausted = computed(() => rescueQuota.value?.remaining === 0 && !updatingAnki.value);
// At the limit the drawer says so in one line, the way it names every other blocker, and Update card becomes See Plus.
const showRescueUpsell = computed(() =>
  !!rescueQuota.value && exhausted.value && !rescueBlocker.value && !activeUndoRecord.value);
const rescueLimitText = computed(() => {
  const quota = rescueQuota.value;
  if (!quota) return '';
  const n = rescuedToday(quota) ?? quota.limit;
  return t('cardHealth.allowance.drawerDone', { n: formatNumber(n), when: formatRelativeTime(quota.resetAtUtc) }, n);
});
watch(showRescueUpsell, shown => { if (shown) onRescueUpsellShown(); });
function onRescuePlusClick() {
  usePostHog()?.capture('plus_cta_clicked', { placement: 'card_health_rescue_limit', feature: 'card_health' });
}
function onRescueUpsellShown() {
  const period = rescueQuota.value?.resetAtUtc ?? '';
  const session = sessionIntentStorage();
  if (hasReportedPlusPanel(session, 'card_health', period)) return;
  markPlusPanelReported(session, 'card_health', period);
  usePostHog()?.capture('plus_cta_shown', { placement: 'card_health_rescue_limit', feature: 'card_health' });
  const left = attentionCount.value;
  usePostHog()?.capture('card_rescue_quota_exhausted', {
    rescued: rescuedToday(rescueQuota.value),
    limit: rescueQuota.value?.limit ?? null,
    left_to_fix: typeof left === 'number' && left > 0 ? left : null,
  });
}
let quotaRequest = 0;

async function refreshQuota() {
  if (updatingAnki.value || disposed) return;
  const request = ++quotaRequest;
  // A failed read never blocks browsing. The write path always checks the server again.
  const status = await requestRescueQuota().catch(() => null);
  if (request === quotaRequest) rescueQuota.value = status;
}

watch([drawerOpen, () => account.userId], ([open], previous) => {
  const accountChanged = previous?.[1] !== account.userId;
  if (accountChanged) rescueQuota.value = null;
  if (open || accountChanged) void refreshQuota();
});
watch(rescueQuota, (quota, _, cleanup) => {
  if (!quota || isSmartSearchFilterAllowed(quota)) return;
  const delay = Date.parse(quota.resetAtUtc) - Date.now();
  if (delay > 0) {
    const timer = setTimeout(refreshQuota, delay + 500);
    cleanup(() => clearTimeout(timer));
  }
});

const clipsPending = computed(() => {
  const item = selectedItem.value;
  return !!item && !selectedClip.value && (live.value || item === standalone.value || item.skipSegments != null) && (needsFirstSearch(item) || loadingMoreClipsFor.value.has(item.wordId));
});
const editorPending = computed(() => clipsPending.value || rescueBlocker.value === 'loadingNote');

const canCompare = computed(() => !!activeSnapshot.value && !!selectedClip.value && !clipIsBlurred.value &&
  !rescueBlocker.value && !activeUndoRecord.value);
watch([activeNoteId, canCompare], () => { comparing.value = false; });

const canRescue = computed(
  () => !activeUndoRecord.value && !clipIsBlurred.value && !exhausted.value && rescueBlocker.value === null && (selectedFieldKeys.value.length > 0 || (replaceWordAudio.value && canReplaceWordAudio.value)) && !updatingAnki.value,
);

function isPlayingSegment(publicId: string): boolean {
  return playerStore.isPreview && (playerStore.isPlaying || playerStore.isBuffering)
    && playerStore.currentResult?.segment.publicId === publicId;
}

function playClip(result: SearchResult) {
  stopOldAudio();
  playerStore.playPreview(result);
}

function toggleCurrentClip() {
  const clip = selectedClip.value;
  if (!clip || clipIsBlurred.value) return;
  if (willReplace('audio')) playClip(clip.result);
  else toggleOldAudio();
}

function previewSelection() {
  stopPreview();
  const clip = selectedClip.value;
  if (autoplay.value && clip && !clipIsBlurred.value && willReplace('audio')) playClip(clip.result);
}

function cycleClip(delta: number) {
  const item = selectedItem.value;
  if (locked.value || !item?.clips.length) return;
  if (!delta) {
    waitingForNext.value = false;
    return;
  }
  const next = selectedClipIndex.value + delta;
  if (next < 0) return;
  if (next >= item.clips.length) {
    if (item.clipsExhausted) return;
    waitingForNext.value = true;
    void loadMoreClips(item);
    return;
  }
  waitingForNext.value = false;
  clipIndexByWord.value = { ...clipIndexByWord.value, [item.wordId]: next };
  previewSelection();
  if (delta > 0 && item.clips.length - next <= 3 && !item.clipsExhausted) {
    void loadMoreClips(item, true);
  }
}

function goTo(index: number) {
  if (index < 0 || index > sessionItems.value.length) return;
  currentIndex.value = index;
  previewSelection();
}

// Imported and live rows can both have only samples. Fetch full ranked clips on demand.
function needsFirstSearch(item: LeechWordItem) {
  return (live.value || item === standalone.value || item.skipSegments != null) && !item.clips.length && !item.busy && !item.clipsExhausted;
}

const hasPrevious = computed(() => currentIndex.value > 0);
const initialSearches = new WeakMap<LeechWordItem, Promise<void>>();
function firstClips(item: LeechWordItem) {
  if (!needsFirstSearch(item)) return;
  let pending = initialSearches.get(item);
  if (!pending) {
    pending = loadMoreClips(item, true).finally(() => initialSearches.delete(item));
    initialSearches.set(item, pending);
  }
  return pending;
}

// Move one card at a time, so the position always counts up by one: a card with no
// suggestions shows its empty state. Stay on the current card until the next one's sentences load.
async function navigate(direction: 1 | -1, start = currentIndex.value + direction) {
  if (seeking.value) return;
  const origin = selectedItem.value;
  const sequence = session.value;
  seeking.value = direction;
  try {
    const index = start;
    const item = sessionItems.value[index];
    if (item) {
      const pending = firstClips(item);
      if (pending) await pending;
      if (disposed || !drawerOpen.value || sequence !== session.value || origin !== selectedItem.value) return;
      if (sessionItems.value[index] !== item) return;
    }
    if (index >= 0) goTo(index);
  } finally {
    if (sequence === session.value) seeking.value = 0;
  }
}

function nextWord() {
  void navigate(1);
}

// While the reader works on this word, fetch the next one's sentences and warm their first pictures,
// so moving on after "Update card" opens straight onto ready candidates.
const warmedImages = new Set<string>();
watch(
  [drawerOpen, currentIndex, () => selectedItem.value?.clips.length ?? 0],
  async ([open, index, loaded]) => {
    if (!open || !loaded || !import.meta.client) return;
    const next = sessionItems.value[index + 1];
    if (!next) return;
    await firstClips(next);
    for (const clip of next.clips.slice(0, 2)) {
      const url = clip.result.segment.urls?.imageUrl;
      if (!url || warmedImages.has(url)) continue;
      warmedImages.add(url);
      new Image().src = url;
    }
  },
);

function prevWord() {
  void navigate(-1);
}

function skipWord() {
  if (!locked.value) nextWord();
}

// Keep autoplay on this device too; a signed-in account syncs it through `preferences`.
watch(autoplay, (play) => {
  if (!import.meta.client) return;
  try { localStorage.setItem(autoplayKey(), play ? 'on' : 'off'); } catch { /* Storage is optional. */ }
});

function loadPreferences() {
  if (!import.meta.client) return;
  try {
    autoplay.value = (localStorage.getItem(autoplayKey()) ?? localStorage.getItem('nd:leech-rescue-autoplay')) !== 'off';
  } catch {
    // Storage disabled: keep the default.
  }
}

function summarizeAnkiField(raw: string | undefined): { text: string; hasAudio: boolean; hasImage: boolean } {
  const val = raw ?? '';
  const hasAudio = /\[sound:[^\]]+\]/i.test(val);
  const hasImage = /<img\b/i.test(val);
  const text = val
    .replace(/\[sound:[^\]]+\]/gi, '')
    .replace(/<(rt|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return { text, hasAudio, hasImage };
}

async function loadUndoRecords() {
  const key = trackingKey.value;
  const records = await readWithTimeout(() => listLeechUndos(), 2500);
  const byWord: Record<number, LeechUndoRecord> = {};
  const byNote: Record<number, LeechUndoRecord> = {};
  if (trackingKey.value !== key || disposed) return;
  for (const rec of records) {
    // Legacy records predate scoped keys. Match those to this browser's rescue dates.
    if (rec.scope ? rec.scope !== key : tracked.value[rec.noteId] !== rec.updatedAt) continue;
    byWord[rec.wordId] = rec;
    byNote[rec.noteId] = rec;
  }
  undoByWordId.value = { ...byWord, ...undoByWordId.value };
  undoByNoteId.value = { ...byNote, ...undoByNoteId.value };
}

const lapseKey = computed(() => 'nd:health:leech:' + JSON.stringify([account.userId, anki.activeProfile?.id]));
// Remember Anki's leech threshold, so the imported queue matches it while Anki is closed.
function restoreThreshold() {
  let value = FALLBACK_LEECH_THRESHOLD;
  try {
    const saved = Number(localStorage.getItem(lapseKey.value));
    if (Number.isInteger(saved) && saved >= 1 && saved <= 99) value = saved;
  } catch { /* Preferences can be disabled. */ }
  leechThreshold.value = value;
  minimumLapses.value = frequentLapses(value);
}
function applyLeechThreshold(value: number) {
  const changed = value !== leechThreshold.value || frequentLapses(value) !== minimumLapses.value;
  leechThreshold.value = value;
  minimumLapses.value = frequentLapses(value);
  try {
    localStorage.setItem(lapseKey.value, String(value));
  } catch { /* Keep the session value. */ }
  return changed;
}

const scope = computed(() => ({
  decks: vocabOverview.value?.ankiConfig?.decks_query ?? '',
  word: vocabOverview.value?.ankiConfig?.word_field || anki.activeProfile?.key || 'Expression',
  reading: vocabOverview.value?.ankiConfig?.reading_field || 'Reading',
  threshold: minimumLapses.value,
}));
const cacheKey = computed(() => 'nd:leeches:1:' + JSON.stringify([
  account.userId, anki.activeProfile?.id, anki.activeProfile?.serverAddress, scope.value,
]));
const sessionKey = computed(() => JSON.stringify([cacheKey.value, anki.activeProfile?.model, anki.activeProfile?.fields]));
function recentSession() {
  const session = healthSession.value;
  // A kept session is revalidated against `rated:2 OR edited:2 OR added:2` (see scanLeeches), so it stays
  // correct for a day; past that, scan the whole collection again.
  return session?.key === sessionKey.value && session.started > Date.now() - 12 * 3_600_000 ? session : null;
}
const restoredTable = shallowRef<HealthSession['table']>();
const hiddenNotes = new Set<number>();
let refreshId = 0;
let disposed = false;

type Suggestions = { samples: ExampleSample[]; busy?: boolean };
function clipSamples(clips: LeechClipItem[]) {
  return clips.map(({ result: { segment } }) => ({ publicId: segment.publicId, textJa: segment.textJa.content }));
}
const attentionFilter = ref<Availability | 'all'>('ready');
const cleanupFilter = ref<Availability | 'all'>('ready');
const availabilityFilter = computed({
  get: () => rescueTab.value === 'issues' ? cleanupFilter.value : attentionFilter.value,
  set: (value: Availability | 'all') => {
    if (rescueTab.value === 'issues') cleanupFilter.value = value;
    else attentionFilter.value = value;
  },
});
const attentionRows = shallowRef<HealthRow[]>([]);
const candidates = shallowRef<HealthRow[]>([]);
const overview = shallowRef<HealthOverview | null>(null);
// Keep the last summary while a tab reloads its list; a different profile or deck starts over.
watch(trackingKey, () => { overview.value = null; });
function showFromOverview(target: RescueTab | 'all') {
  attentionFilter.value = 'all';
  cleanupFilter.value = 'all';
  progressFilter.value = null;
  selectTab(target);
}
// Prioritize the first screen while Anki is still reading the cached queue.
const priorityCandidates = computed(() => {
  const current = candidates.value.slice().sort((a, b) =>
    (a.review?.urgency ?? 3) - (b.review?.urgency ?? 3) || (b.review?.lapses ?? 0) - (a.review?.lapses ?? 0));
  // The attention badge covers the whole queue, even when a narrower filter is open.
  return inAttention.value && !allNotes.value && rescueTab.value === 'cards' ? current : current.concat(attentionRows.value);
});
const suggestions = shallowReactive(new Map<string, Suggestions>());
const candidateItems = computed(() => new Map(candidates.value.map(row => [row.review?.wordId, row])));
function candidateWord(row: HealthRow) {
  return row.review?.word || row.word;
}
function suggestionsFor(row: HealthRow): Suggestions | undefined {
  if (!candidateWord(row).trim()) return { samples: [] };
  const item = row.review?.wordId != null ? byWordId.value.get(row.review.wordId) : undefined;
  if (item?.clips.length) return { samples: clipSamples(item.clips), busy: item.busy };
  const cached = suggestions.get(candidateWord(row));
  if (cached || retryWords.has(candidateWord(row))) return cached;
  return item && (!live.value || item.busy || item.clipsExhausted) ? { samples: item.samples ?? [], busy: item.busy } : undefined;
}
function alternative(segment: ExampleSample, current: string, previous?: string) {
  const text = sentenceKey(segment.textJa);
  return !!segment.publicId && segment.publicId !== previous && !!text && text !== current;
}
function availabilityOf(row: HealthRow): Availability {
  const result = suggestionsFor(row);
  if (!result) return 'checking';
  const current = sentenceKey(row.sentence);
  const previous = row.review?.status === 'rescued' ? undoByNoteId.value[row.id]?.segmentPublicId : undefined;
  if (result.samples.some(sample => alternative(sample, current, previous))) return 'ready';
  return result.busy ? 'failed' : 'empty';
}
function matchesAvailability(row: HealthRow) {
  return availabilityFilter.value === 'all' || availabilityOf(row) === availabilityFilter.value;
}
const availabilityCounts = computed(() => {
  const counts = { ready: 0, empty: 0, checking: 0, failed: 0, all: candidates.value.length };
  for (const row of candidates.value) counts[availabilityOf(row)]++;
  return counts;
});
const availabilityOptions = computed(() => (['ready','empty','checking','failed','all'] as const)
  .filter(key => key !== 'checking' && key !== 'failed' || availabilityCounts.value[key] || availabilityFilter.value === key)
  .map(value => ({ value, label: t('cardHealth.availability.' + value) + ' · ' + formatNumber(availabilityCounts.value[value]) })));
function seedSuggestions(item: LeechWordItem, sentence = candidateItems.value.get(item.wordId)?.sentence ?? '', previous?: string) {
  const cached = suggestions.get(item.headword) ?? (item.samples && { samples: item.samples, busy: item.busy });
  if (item.clips.length || !cached) return;
  const current = sentenceKey(sentence);
  item.skipSegments = cached.samples.filter(sample => !alternative(sample, current, previous)).map(sample => sample.publicId);
  item.busy = cached.busy;
  item.clipsExhausted = item.skipSegments.length === cached.samples.length && !cached.busy;
}

// A few batches in flight per page. Share lightweight samples across notes with the same headword.
// Scope results to this scan, and keep Anki sentences on the device: only headwords leave it.
const retryWords = shallowReactive(new Set<string>());
const pendingWords = new Set<string>();
const SUGGESTION_WORKERS = 2;
let availabilityRun = 0;
let availabilityWorkers = 0;
// Opened once per account; until it is read, batches simply ask the server.
let exampleCache: { account: string; cache?: ExampleCache } | null = null;
function examples() {
  const id = account.userId ?? '';
  if (exampleCache?.account !== id) {
    const entry: { account: string; cache?: ExampleCache } = { account: id };
    exampleCache = entry;
    void openExampleCache(id).then(cache => {
      entry.cache = cache;
      if (cache) startSuggestions();
    }, () => {});
  }
  return exampleCache.cache;
}
// Read it while Anki is still answering, so the first batches can already use it.
onMounted(() => void examples());
function resetSuggestions() {
  availabilityRun++;
  retryWords.clear();
  suggestions.clear();
  pendingWords.clear();
  attentionFilter.value = 'ready';
  cleanupFilter.value = 'ready';
}
watch(sessionKey, resetSuggestions);
async function checkSuggestions() {
  if (availabilityWorkers >= SUGGESTION_WORKERS || disposed) return;
  availabilityWorkers++;
  try {
    while (!disposed) {
      const words = new Set<string>();
      for (const row of priorityCandidates.value) {
        const word = candidateWord(row);
        if (!suggestionsFor(row) && !pendingWords.has(word)) words.add(word);
        if (words.size === CARD_HEALTH_RESCUE_WORD_BATCH_SIZE) break;
      }
      if (!words.size) return;
      const run = availabilityRun;
      for (const word of words) pendingWords.add(word);
      try {
        const valid = [...words].filter(word => word.trim() && word.length <= 64);
        for (const word of words) {
          if (valid.includes(word)) continue;
          retryWords.delete(word);
          suggestions.set(word, { samples: [], busy: true });
        }
        // Words seen on an earlier visit answer at once; a retry always asks the server.
        const cache = examples();
        const headwords: string[] = [];
        for (const word of valid) {
          const cached = retryWords.has(word) ? undefined : cache?.get(word);
          if (cached) suggestions.set(word, { samples: cached });
          else headwords.push(word);
        }
        if (!headwords.length || disposed || run !== availabilityRun) continue;
        const results = new Map<string, Suggestions>();
        try {
          const response = await readWithTimeout(signal => $fetch<{ results: (Suggestions & { word: string })[] }>(
            '/v1/user/vocabulary/leeches/clips', { signal, method: 'POST', retry: 0, body: { headwords } },
          ), 20000);
          for (const result of response.results) if (Array.isArray(result.samples)) results.set(result.word, result);
        } catch {
          // Do not send every remaining batch while the server is unreachable.
          if (disposed || run !== availabilityRun) continue;
          for (const row of priorityCandidates.value) {
            if (!suggestionsFor(row)) suggestions.set(candidateWord(row), { samples: [], busy: true });
          }
          return;
        }
        if (disposed || run !== availabilityRun) continue;
        for (const word of headwords) {
          retryWords.delete(word);
          const result = results.get(word);
          suggestions.set(word, result ?? { samples: [], busy: true });
          if (result && !result.busy) cache?.put(word, result.samples);
        }
        void cache?.flush();
      } finally {
        for (const word of words) pendingWords.delete(word);
      }
    }
  } finally {
    availabilityWorkers--;
    if (!availabilityWorkers) void exampleCache?.cache?.flush({ force: true });
  }
}
function startSuggestions() {
  for (let i = 0; i < SUGGESTION_WORKERS; i++) void checkSuggestions();
}
watch(priorityCandidates, startSuggestions);
// Append ready notes without reordering the active card or changing the back stack.
function extendSession(ids: number[]) {
  if (!drawerOpen.value || standalone.value || !inAttention.value || allNotes.value ||
      availabilityFilter.value !== 'ready' || isFeedEnd.value) return;
  const present = new Set(session.value);
  for (const id of ids) {
    if (present.has(id)) continue;
    const item = byWordId.value.get(id);
    if (!item) continue;
    seedSuggestions(item);
    if (!item.busy && !item.clipsExhausted) session.value.push(id);
  }
}
function retrySuggestions() {
  for (const row of candidates.value) {
    if (availabilityOf(row) !== 'failed') continue;
    const item = row.review?.wordId != null ? byWordId.value.get(row.review.wordId) : undefined;
    if (item) { item.busy = false; item.clipsExhausted = false; }
    retryWords.add(candidateWord(row));
    suggestions.delete(candidateWord(row));
  }
  availabilityFilter.value = 'ready';
  startSuggestions();
}

const resetPreferences = {automatic:false,threshold:3,disabled:['offTarget' as const],autoplay:true,minimumLapses:DEFAULT_LAPSES};
const clearTargets = ['analysis','history','originals','all'] as const;
const clearTarget = ref<ClearTarget|null>(null);
const confirmation = ref('');
const clearing = ref(false);
const analysisPaused = ref(false);
let appliedEpoch = 0;
const canClear = computed(() => !!clearTarget.value && !accountBusy.value && !clearing.value && !locked.value &&
  (clearTarget.value !== 'all' || confirmation.value === 'DELETE'));
function openClear(target:ClearTarget) {
  confirmation.value = '';
  clearTarget.value = target;
}

async function applyReset(marker:ResetMarker) {
  const id = account.userId;
  if (!id || marker.epoch <= appliedEpoch) return;
  const previous = appliedEpoch;
  const tabKey='nd:health:reset:'+id;
  const lastTabEpoch = Number(sessionStorage.getItem(tabKey)) || 0;
  const lastBrowserEpoch = Number(localStorage.getItem(tabKey)) || 0;
  const initial = !previous && initializing.value;
  const last = initial ? lastTabEpoch : previous;
  const clearHistory = marker.history > (initial ? lastBrowserEpoch : previous);
  syncReady.value = false;
  if (marker.analysis > last) {
    analysisPaused.value = true;
    clearTimeout(fallbackTimer);
    fallbackPending = false;
    loadingMore.value = false;
    hiddenNotes.clear();
    resolvedNoteIdByWord.value = {};
    generation++;
    refreshId++;
    checkingAnki.value = false;
    loading.value = false;
    loadError.value = false;
    queueScan.value = null;
    changedNote.value = null;
    accountReport.value = undefined;
    healthSession.value = null;
    restoredTable.value = undefined;
    items.value = [];
    total.value = nextOffset.value = 0;
    live.value = ankiConnected.value = false;
    lastChecked.value = 0;
    metadata.value = {};
    noteSnapshotByNoteId.value = {};
    inFlightNotes = null;
    dated.clear();
    outcomes.clear();
    checksPanel.value?.clearAnalysis();
  }
  if (clearHistory) {
    tracked.value = {};
    syncedWords.value = {};
    syncedProgress.value = {};
    rescueDetails.value = {};
    undoByNoteId.value = {};
    undoByWordId.value = {};
    latestUndo.value = null;
    progressFilter.value = null;
    outcomes.clear();
    historyGeneration.value++;
    for (const details of Object.values(metadata.value)) delete details.followUp;
    metadata.value = {...metadata.value};
  }
  if (marker.all > last) {
    autoplay.value = true;
    allNotes.value = false;
    checksPanel.value?.applyPreferences(resetPreferences);
  }
  await nextTick();
  await clearLocalHealth(id,marker,last);
  if (account.userId !== id) return;
  sessionStorage.setItem(tabKey,String(marker.epoch));
  appliedEpoch = marker.epoch;
}

async function confirmClear() {
  const target = clearTarget.value;
  const id = account.userId;
  if (!canClear.value || !target || !id || !account.isLoggedIn) return;
  const client = syncClient ?? healthSync(id,'',()=>account.userId===id && account.isLoggedIn,()=>{});
  clearing.value = true;
  syncReady.value = false;
  try {
    const marker = await client.clear(target, target === 'all' ? confirmation.value : undefined);
    if (account.userId !== id) return;
    if (disposed) {
      await clearLocalHealth(id,marker,appliedEpoch);
      return;
    }
    if (target === 'originals' || target === 'all') originalIds.value = new Set();
    await applyReset(marker);
    clearTarget.value = null;
    if (syncClient === client) await readAccount();
    useToastSuccess(t('cardHealth.cleared'),POSITION.TOP_RIGHT);
  } catch {
    syncFailed.value = true;
    useToastError(t('cardHealth.syncError'),POSITION.TOP_RIGHT);
  } finally { clearing.value = false; }
}

let syncClient: ReturnType<typeof healthSync> | undefined;
const syncReady = ref(false);
const syncedMinimum = ref<number>();
const needsDesktop = computed(() => !ankiConnected.value && !connecting.value && (
  (syncedMinimum.value != null && minimumLapses.value < syncedMinimum.value) ||
  (accountReport.value && (accountReport.value.revision !== (vocabOverview.value?.revision ?? null) ||
    accountReport.value.checkedAt <= Date.now()-30*86400000)) ||
  (rescueTab.value === 'difficult' && accountReport.value?.checked == null)
));
const accountBusy = ref(false);
let readingAccount: typeof syncClient;
const syncFailed = ref(false);
const accountScope = computed(() => JSON.stringify([scope.value.decks, scope.value.word, scope.value.reading]));
const preferences = computed(() => {
  const checks = checksPanel.value?.preferences;
  return checks && { ...checks, autoplay: autoplay.value, minimumLapses: minimumLapses.value };
});
function savePreferences() {
  if (syncReady.value && preferences.value) syncClient?.write('settings', preferences.value);
}
watch(preferences, (value,old) => {
  if (syncReady.value && analysisPaused.value && value?.automatic && old && !old.automatic) void checkAnkiConnection(true);
  savePreferences();
});

function pendingReverts(key: string): ReturnType<typeof rescueEvents> {
  try { return JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { return []; }
}
function syncRevert(record: LeechUndoRecord) {
  if (!account.isLoggedIn) return;
  const key = trackingKey.value + ':reverted';
  const {noteId,updatedAt,headword} = record;
  const batch = [...pendingReverts(key), {noteId,updatedAt,headword,reverted:true}];
  try { localStorage.setItem(key, JSON.stringify(batch)); } catch { /* Still attempt the server write. */ }
  void syncClient?.events(batch).then(() => {
    if (pendingReverts(key).length === batch.length) localStorage.removeItem(key);
  }).catch(() => {});
}

async function initializeAccount() {
  const key = trackingKey.value;
  const profile = anki.activeProfile?.id;
  const local = loadUndoRecords().catch(() => null);
  if (!account.isLoggedIn || !profile || !account.userId) { await local; return; }
  const client = healthSync(account.userId,profile, () => trackingKey.value === key && account.isLoggedIn, () => { syncFailed.value = true; });
  syncClient = client;
  await Promise.all([local, nextTick()]);
  if (client === syncClient && !disposed) await readAccount();
}

async function readAccount() {
  const client = syncClient;
  if (!client || readingAccount === client || disposed) return;
  readingAccount = client;
  accountBusy.value = true;
  const key = trackingKey.value;
  const pendingKey = key + ':reverted';
  syncReady.value = false;
  syncFailed.value = false;
  try {
    const events = await client.read();
    originalIds.value = new Set(client.originals);
    if (disposed || client !== syncClient) return;
    await applyReset(client.marker);
    if (disposed || client !== syncClient) return;
    const pending = pendingReverts(pendingKey);
    const seen = new Map(events.map(e => [e.noteId+'-'+e.updatedAt,e]));
    for (const e of pending) seen.set(e.noteId+'-'+e.updatedAt,e);
    const additions = rescueEvents(tracked.value, undoByNoteId.value).filter(e => {
      const known = seen.get(e.noteId+'-'+e.updatedAt);
      return !known || (!known.reverted && !known.undo && !!e.undo && Date.now()-e.updatedAt < LEECH_UNDO_TTL_MS);
    });
    if (pending.length || additions.length) {
      await client.events([...pending,...additions]);
      if (disposed || client !== syncClient) return;
      try { localStorage.removeItem(pendingKey); } catch { /* Idempotent on next load. */ }
    }
    const saved = restoreRescues([...seen.values(),...additions],key);
    tracked.value = saved.dates;
    syncedWords.value = saved.words;
    undoByNoteId.value = saved.records;
    undoByWordId.value = Object.fromEntries(Object.values(saved.records).map(r=>[r.wordId,r]));
    if (latestUndo.value && saved.dates[latestUndo.value.noteId] !== latestUndo.value.updatedAt) latestUndo.value = null;
    const {settings,index,report,progress} = client.data;
    if (client.marker.analysis && !index && !report && !(client.marker.all === client.marker.analysis && settings?.automatic)) {
      analysisPaused.value = true;
      clearTimeout(fallbackTimer);
      loading.value = false;
    } else if (index || report || settings?.automatic) analysisPaused.value = false;
    if (client.marker.all && !settings) {
      autoplay.value = true;
      checksPanel.value?.applyPreferences(resetPreferences);
    }
    if (settings) {
      try {
        localStorage.setItem(autoplayKey(), settings.autoplay ? 'on':'off');
      } catch { /* The account remains authoritative. */ }
      autoplay.value = settings.autoplay;
      checksPanel.value?.applyPreferences(settings);
    }
    accountReport.value = report;
    syncedProgress.value = progress ?? {};
    if (index?.scope === accountScope.value && index.updatedAt > lastChecked.value && !ankiConnected.value) {
      syncedMinimum.value = index.minimumLapses;
      generation++;
      showIndex(index);
    }
    await nextTick();
    syncReady.value = true;
    if (!settings && !client.marker.all) savePreferences();
  } catch {
    syncFailed.value = true;
  } finally { if (readingAccount === client) { readingAccount = undefined; accountBusy.value = false; } }
}

// PostgreSQL jsonb can reorder object keys. Compare the actual report values.
function sameReport(a: HealthReport, b: HealthReport) {
  return a.rows.length === b.rows.length && a.rows.every((row,i) => {
    const r = b.rows[i]!;
    return row.id === r.id && row.word === r.word && row.reading === r.reading && row.sentence === r.sentence &&
      row.sentenceTarget === r.sentenceTarget && row.present === r.present && JSON.stringify(row.unknown) === JSON.stringify(r.unknown) &&
      row.issues.length === r.issues.length && row.issues.every((issue,j) => issue.key === r.issues[j]?.key && issue.detail === r.issues[j]?.detail);
  });
}
function syncReport(report: HealthReport) {
  if (!syncReady.value || !syncClient) return;
  const old = accountReport.value;
  if (old && old.scope === report.scope && old.revision === report.revision && old.checked === report.checked && old.unverified === report.unverified && old.plus === report.plus &&
      old.checkedAt > Date.now()-30*86400000 && sameReport(old, report)) return;
  accountReport.value = report;
  syncClient.write('report', report);
}

watch([rescueDetails,metadata,checkingAnki], () => {
  if (!syncReady.value || !syncClient || !ankiConnected.value || checkingAnki.value) return;
  const progress = {...syncedProgress.value};
  let changed = false;
  for (const {noteId,updatedAt} of historyRecords.value) {
    const details = rescueDetails.value[noteId] ?? metadata.value[noteId];
    const previous = progress[noteId];
    const outcome = details?.followUp;
    if (!outcome || outcome.since !== updatedAt || !details) continue;
    const last = previous?.followUp;
    if (last && last.since === updatedAt && last.total === outcome.total && last.passed === outcome.passed &&
      last.latestFailed === outcome.latestFailed && previous.lastLapse === details.lastLapse && previous.lapses === details.lapses &&
      JSON.stringify([previous.decks,last.before,last.recent]) === JSON.stringify([details.decks,outcome.before,outcome.recent])) continue;
    progress[noteId] = details;
    changed = true;
  }
  if (changed) {
    syncedProgress.value = progress;
    syncClient.write('progress',progress);
  }
});

function syncIndex(index: LeechIndex) {
  if (syncReady.value) syncClient?.write('index', { ...index, scope: accountScope.value, minimumLapses:minimumLapses.value });
}

function showIndex(index: LeechIndex, snapshots: Record<number, AnkiNoteSnapshot> = {}) {
  const previous = new Map(items.value.map(item => [item.ankiNoteId, item]));
  const selected = selectedItem.value?.ankiNoteId;
  if (!live.value && drawerOpen.value) closeEditor();
  live.value = true;
  lastChecked.value = index.updatedAt;
  const active = standalone.value?.ankiNoteId;
  const retained = active && noteSnapshotByNoteId.value[active];
  noteSnapshotByNoteId.value = active && retained && !snapshots[active] ? { ...snapshots, [active]: retained } : snapshots;
  metadata.value = Object.fromEntries(index.rows.map(row => {
    const lastLapse = dated.get(row.noteId) ?? row.details.lastLapse;
    const followUp = outcomes.get(row.noteId);
    return [row.noteId, lastLapse || followUp ? { ...row.details, lastLapse, followUp } : row.details];
  }));
  items.value = index.rows.filter(row => !hiddenNotes.has(row.noteId)).map(row => {
    const old = previous.get(row.noteId);
    const keep = old?.headword === row.headword ? old : null;
    return Object.assign(keep ?? {}, {
      // Negative IDs keep note-based rows distinct from dictionary IDs.
      wordId: -row.noteId, ankiNoteId: row.noteId, headword: row.headword, reading: row.reading ?? keep?.reading ?? null,
      lapses: row.lapses, isLeech: row.isLeech, suspendedCount: row.suspendedCount, cardCount: row.cardCount,
      state: keep?.state ?? 'unknown', gloss: keep?.gloss ?? '', rank: keep?.rank ?? null, jlpt: keep?.jlpt ?? null,
      dictionaryId: keep?.dictionaryId, lookedUp: keep?.lookedUp, clips: keep?.clips ?? [], busy: keep?.busy,
    });
  });
  total.value = items.value.length;
  nextOffset.value = total.value;
  if (selected && drawerOpen.value) {
    const position = sessionItems.value.findIndex(item => item.ankiNoteId === selected);
    if (position < 0) closeEditor();
    else currentIndex.value = position;
  }
  hasAnkiSource.value = true;
  loadError.value = false;
  loading.value = false;
}

async function checkAnkiConnection(force = false, initialPermission?: Promise<unknown>) {
  if (checkingAnki.value || locked.value || disposed || clearing.value || (analysisPaused.value && !force)) return;
  if (force) {
    analysisPaused.value = false;
    resetSuggestions();
    for (const item of items.value) {
      if (!item.clips.length) { item.busy = false; item.clipsExhausted = false; }
    }
    startSuggestions();
  }
  const id = ++refreshId;
  let key = cacheKey.value;
  const stale = () => disposed || refreshId !== id || key !== cacheKey.value;
  checkingAnki.value = true;
  let shownRows = 0;
  let finishQueue: ((snapshots: Record<number, AnkiNoteSnapshot> | null) => void) | undefined;
  try {
    if (!isMobile.value && await (initialPermission ??
      readWithTimeout(signal => anki.requestPermission(signal), 4000)) === 'granted') {
      if (stale()) return;
      // Once Anki grants access, a slow scan is not a reason to fetch the imported queue.
      clearTimeout(fallbackTimer);
      if (live.value) ankiConnected.value = true;
      const threshold = await readLeechThreshold((action, params, options) =>
        readWithTimeout(signal => anki.executeAction(action, params, { ...options, signal }))).catch(() => null);
      if (stale()) return;
      if (applyLeechThreshold(threshold ?? FALLBACK_LEECH_THRESHOLD)) key = cacheKey.value;
      const session: HealthSession = (!force && recentSession()) || {
        key: sessionKey.value, started: 0, rows: new Map(), snapshots: {}, otherNotes: new Map(),
      };
      dated.clear();
      outcomes.clear();
      historyGeneration.value++;
      const result = await scanLeeches({ ...scope.value, deferReviews: true, visibleNotes }, (action, params, options) =>
        readWithTimeout(signal => anki.executeAction(action, params, { ...options, signal })), stale,
        (rows, snapshots, completed, count) => {
          if (queueScan.value) queueScan.value.completed = completed;
          scanProgress.value = formatNumber(completed) + ' / ' + formatNumber(count);
          // Publish the first matches for either tab even when the first batch only
          // contained the other kind. Do not replace a complete cached collection.
          const newMatches = !lastChecked.value && rescueTab.value !== 'rescued' && !showCards.value && queue.value.length < PAGE_SIZE &&
            rows.slice(shownRows).some(row => row.isLeech === (rescueTab.value === 'leeches'));
          if (live.value && !newMatches) {
            inFlightNotes = snapshots;
            publishVisibleNotes();
            return;
          }
          // Keep an existing complete index while refreshing. Never cache a partial scan.
          if (!rows.length || drawerOpen.value) return;
          generation++;
          loadingMore.value = false;
          shownRows = rows.length;
          showIndex({ rows, updatedAt: 0 }, { ...snapshots });
          ankiConnected.value = true;
        }, ids => {
          // Start the model scan as soon as we know which notes the queue owns.
          // It can fetch the rest without ever asking for a queue note twice.
          if (stale()) return;
          const ready = new Promise<Record<number, AnkiNoteSnapshot> | null>(resolve => { finishQueue = resolve; });
          queueScan.value = shallowReactive({ ids: new Set(ids), ready, session, direct: 0, completed: 0 });
        }, session);
      if (stale()) return;
      if (result) {
        if (!live.value) generation++;
        loadingMore.value = false;
        const index = { rows: result.rows, updatedAt: Date.now() };
        saveLeechIndex(key, index);
        syncIndex(index);
        session.updatedAt = index.updatedAt;
        session.dates = dated;
        healthSession.value = session;
        showIndex(index, result.snapshots);
        finishQueue?.(result.snapshots);
        ankiConnected.value = true;
        // Urgency only reorders a loaded queue, so it never delays the scan.
        void readUrgency(scope.value, (action, params, options) =>
          readWithTimeout(signal => anki.executeAction(action, params, { ...options, signal })))
          .then(value => { if (!stale()) urgency.value = value; }, () => {});
        return;
      }
      // Legacy imports can still use individual note inspection.
      ankiConnected.value = !live.value;
    } else if (!stale()) ankiConnected.value = false;
  } catch {
    if (!stale()) ankiConnected.value = false;
  } finally {
    finishQueue?.(null);
    if (id === refreshId && !disposed) {
      checkingAnki.value = false;
      inFlightNotes = null;
      queueScan.value = null;
      scanProgress.value = '';
      if (stale()) void checkAnkiConnection();
      else if (!live.value && loading.value && !fallbackPending) await loadLeeches();
    }
  }
}

function retryLoading() {
  loading.value = true;
  loadError.value = false;
  if (checkingAnki.value) void loadLeeches();
  else void checkAnkiConnection();
}

async function refreshOnReturn() {
  if (document.hidden || syncing.value || locked.value || readingAccount || clearing.value || clearTarget.value) return;
  if (syncClient && !drawerOpen.value) await readAccount();
  if (!isMobile.value && rescueTab.value !== 'settings') void checkAnkiConnection();
}

function updateLocalNote(snap: AnkiNoteSnapshot) {
  noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, [snap.noteId]: snap };
  dated.delete(snap.noteId);
  outcomes.delete(snap.noteId);
  changedNote.value = snap;
  // The next automatic refresh must verify the changed note even after undo.
  if (healthSession.value) {
    healthSession.value.table = undefined;
    healthSession.value.updatedAt = undefined;
    healthSession.value.snapshots[snap.noteId] = snap;
    healthSession.value.rows.delete(snap.noteId);
  }
  healthSession.value?.otherNotes.delete(snap.noteId);
  if (!live.value) return;
  const item = items.value.find(row => row.ankiNoteId === snap.noteId);
  const index = readLeechIndex(cacheKey.value);
  const saved = index?.rows.find(row => row.noteId === snap.noteId);
  const changes = {
    suspendedCount: snap.suspendedCardIds.length,
    isLeech: snap.tags.some(tag => tag.toLowerCase() === 'leech'),
  };
  if (item) Object.assign(item, changes);
  if (index && saved) {
    Object.assign(saved, changes);
    saveLeechIndex(cacheKey.value, index);
    syncIndex({...index, updatedAt:Date.now()});
  }
}

async function inspectNoteForItem(item: LeechWordItem) {
  if (!ankiConnected.value) return;
  if (live.value) {
    // The selected row may be far beyond the current batch of a large collection.
    const id = item.ankiNoteId;
    if (!id || !checkingAnki.value || noteSnapshotByNoteId.value[id]) return;
    const refresh = refreshId;
    const key = cacheKey.value;
    try {
      const snap = await readWithTimeout(signal => anki.getNoteSnapshot(id, signal));
      if (!disposed && refresh === refreshId && checkingAnki.value && key === cacheKey.value &&
          snap?.noteId === id && !noteSnapshotByNoteId.value[id]) {
        noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, [id]: snap };
      }
    } catch {
      // The full scan can still supply this note.
    }
    return;
  }
  if (!anki.activeProfile) return;
  if (loadingNoteForWord.value === item.wordId) return;

  loadingNoteForWord.value = item.wordId;
  try {
    let noteId: number | null = item.ankiNoteId ?? resolvedNoteIdByWord.value[item.wordId] ?? null;
    if (!noteId) {
      noteId = await anki.findNoteForLeech(item.headword, {
        preferredField: vocabOverview.value?.ankiConfig?.word_field ?? anki.activeProfile.key ?? null,
        decksQuery: vocabOverview.value?.ankiConfig?.decks_query ?? null,
      });
    }
    resolvedNoteIdByWord.value = { ...resolvedNoteIdByWord.value, [item.wordId]: noteId };

    if (noteId && !(noteId in noteSnapshotByNoteId.value)) {
      const snap = await anki.getNoteSnapshot(noteId);
      noteSnapshotByNoteId.value = { ...noteSnapshotByNoteId.value, [noteId]: snap };
    }
  } catch {
    // Non-fatal: Anki may have been closed since initial connect check.
  } finally {
    if (loadingNoteForWord.value === item.wordId) {
      loadingNoteForWord.value = null;
    }
  }
}

async function fetchPage(offset: number): Promise<LeechRescueResponse> {
  return readWithTimeout(signal => $fetch<LeechRescueResponse>('/v1/user/vocabulary/leeches', {
    signal,
    retry: 0,
    query: {
      filter: 'all',
      minLapses: minimumLapses.value,
      watchedOnly: 'false',
      limit: PAGE_SIZE,
      offset,
      availabilityOnly: true,
    },
  }), 12000);
}

let generation = 0;
async function loadLeeches() {
  fallbackPending = true;
  const request = ++generation;
  loadingMore.value = false;
  stopPreview();
  drawerOpen.value = false;
  standalone.value = null;
  repeatSince.value = undefined;
  latestUndo.value = null;
  loading.value = true;
  loadError.value = false;
  try {
    const res = await fetchPage(0);
    if (request !== generation) return;
    total.value = res.total;
    hasAnkiSource.value = res.hasAnkiSource;
    items.value = res.items;
    nextOffset.value = res.items.length;
    currentIndex.value = 0;
  } catch (error) {
    if (request !== generation) return;
    loadError.value = true;
    handleApiError('mining.leeches.load', error, { toastKey: false });
  } finally {
    if (request === generation) {
      fallbackPending = false;
      loading.value = false;
    }
  }
}

/** Load additional results without changing an open session. */
async function maybeLoadMore() {
  if (loadingMore.value || loading.value) return;
  if (nextOffset.value >= total.value) return;

  const request = generation;
  loadingMore.value = true;
  try {
    const res = await fetchPage(nextOffset.value);
    if (request !== generation) return;
    const seen = new Set(items.value.map((i) => i.wordId));
    const fresh = res.items.filter((i) => !seen.has(i.wordId));
    items.value = [...items.value, ...fresh];
    nextOffset.value += res.items.length;
    total.value = res.total;
    if (res.items.length === 0) total.value = items.value.length;
  } catch (error) {
    handleApiError('mining.leeches.load', error, { toastKey: false });
  } finally {
    if (request === generation) loadingMore.value = false;
  }
}

async function loadMoreClips(item: LeechWordItem, background = false) {
  if (loadingMoreClipsFor.value.has(item.wordId)) return;
  const request = generation;
  loadingMoreClipsFor.value.add(item.wordId);
  try {
    const excludeSegmentIds = [...(item.skipSegments ?? []), ...item.clips.map((c) => c.result.segment.publicId)];
    const previous = item === standalone.value ? undoFor(item) : undefined;
    if (previous) excludeSegmentIds.push(previous.segmentPublicId);
    const res = await readWithTimeout(signal => $fetch<{ clips: LeechClipItem[]; busy: boolean }>('/v1/user/vocabulary/leeches/clips', {
      signal,
      method: 'POST',
      body: {
        wordId: item.dictionaryId ?? (item.wordId > 0 ? item.wordId : undefined),
        headword: item.headword,
        watchedOnly: false,
        limit: 4,
        excludeSegmentIds,
      },
    }), 12000);
    if (generation !== request || disposed) return;
    const seen = new Set(excludeSegmentIds);
    const fresh = res.clips.filter(({ result }) => {
      const id = result.segment.publicId;
      if (!id || seen.has(id)) return false;
      if (item === standalone.value && result.segment.textJa.content.trim() === oldCard.value?.sentence) return false;
      seen.add(id);
      return true;
    });
    if (item !== standalone.value && !item.clips.length && !fresh.length) {
      item.samples = [];
      suggestions.delete(item.headword);
    }
    item.busy = res.busy;
    item.clipsExhausted = !fresh.length && !res.busy;
    const firstNew = item.clips.length;
    item.clips.push(...fresh);
    if (selectedItem.value !== item || locked.value) return;
    if (!fresh.length) {
      if (waitingForNext.value) useToastInfo(t(res.busy ? 'mining.leeches.busyNotice' : 'mining.leeches.noMoreClips'), POSITION.TOP_RIGHT);
      return;
    }
    // A prefetch only extends the strip. Advance if the reader explicitly asked
    // for the next clip before it arrived, or this was the initial load.
    if (!firstNew || waitingForNext.value) {
      clipIndexByWord.value = { ...clipIndexByWord.value, [item.wordId]: firstNew };
      previewSelection();
    }
  } catch (error) {
    if (generation !== request || disposed) return;
    item.busy = true;
    if (selectedItem.value === item && (!background || waitingForNext.value)) {
      handleApiError('mining.leeches.moreClips', error);
    }
  } finally {
    if (selectedItem.value === item) waitingForNext.value = false;
    loadingMoreClipsFor.value.delete(item.wordId);
  }
}

async function applyAnkiUpdate() {
  const item = selectedItem.value;
  const clip = selectedClip.value;
  const noteId = activeNoteId.value;
  if (!item || !clip || !noteId || !canRescue.value || locked.value) return;

  updatingAnki.value = true;
  const request = ++quotaRequest;
  const key = cacheKey.value;
  let id = '';
  let reserved = false;
  let written = false;
  try {
    id = crypto.randomUUID();
    const options = {
      noteId,
      wordId: item.dictionaryId ?? item.wordId,
      headword: item.headword,
      mediaTitle: mediaName(clip.result.media),
      sentence: clip.result,
      allowedFieldKeys: selectedFieldKeys.value,
      removeLeechTag: removeLeechTag.value,
      unsuspendCards: unsuspendCards.value,
      wordAudio: replaceWordAudio.value && canReplaceWordAudio.value && wordAudioField.value && newWordAudio.value
        ? { fieldKey: wordAudioField.value.key, ...newWordAudio.value } : undefined,
    };
    let status: RescueQuota;
    try {
      status = await requestRescueQuota({ action: 'reserve', id });
    } catch {
      // A timeout can occur after the server debited this id, before Anki was called.
      void requestRescueQuota({ action: 'release', id }).catch(() => {});
      useToastError(t('cardHealth.quotaError'), POSITION.TOP_RIGHT);
      return;
    }
    if (request === quotaRequest) rescueQuota.value = status;
    if (!status.allowed) {
      if (status.remaining !== 0) useToastError(t('cardHealth.quotaError'), POSITION.TOP_RIGHT);
      return;
    }
    reserved = !isSmartSearchFilterAllowed(status);
    if (disposed || key !== cacheKey.value || activeNoteId.value !== noteId || selectedClip.value !== clip) return;
    const record = await anki.updateLeechNote(options);
    if (!record) {
      useToastError(t('mining.leeches.updateFailed'), POSITION.TOP_RIGHT);
      return;
    }
    written = true;
    if (reserved) void requestRescueQuota({ action: 'confirm', id }).catch(() => {});
    record.scope = trackingKey.value;
    const previous = undoByNoteId.value[noteId];
    record.previousRescueAt = historyDates.value[noteId];
    if (previous && previous.updatedAt !== record.updatedAt && Date.now() - previous.updatedAt < LEECH_UNDO_TTL_MS) {
      record.previousUndo = { ...toRaw(previous), scope: record.scope };
    }
    rescueDates(trackingKey.value, record);
    tracked.value = { ...tracked.value, [noteId]:record.updatedAt };
    const client = syncClient;
    void client?.events(rescueEvents({}, { [noteId]: record })).then(() => {
      if (client === syncClient) originalIds.value = new Set(client.originals);
    }).catch(() => {});
    await saveLeechUndo(record);
    undoByWordId.value = { ...undoByWordId.value, [item.wordId]: record };
    undoByNoteId.value = { ...undoByNoteId.value, [noteId]: record };

    latestUndo.value = record;
    const partial = (removeLeechTag.value && activeNoteHasLeechTag.value && !record.removedLeechTag)
      || (unsuspendCards.value && activeNoteSuspendedCount.value > 0 && !record.unsuspendedCardIds.length);
    if (partial) useToastError(t('mining.leeches.partialUpdate'), POSITION.TOP_RIGHT);
    else {
      // Say every change, so a removed leech tag or an unsuspended card is never silent.
      useToastSuccess([
        record.headword, t('mining.leeches.undoReady'),
        ...(record.removedLeechTag ? [t('mining.leeches.leechTagRemoved')] : []),
        ...(record.unsuspendedCardIds.length ? [t('mining.leeches.unsuspended')] : []),
      ].join(' · '), POSITION.TOP_RIGHT);
      nextWord();
    }
    void anki
      .getNoteSnapshot(noteId)
      .then((freshSnap) => {
        if (freshSnap && undoByNoteId.value[noteId]?.updatedAt === record.updatedAt) updateLocalNote(freshSnap);
      })
      .catch(() => {});

    usePostHog()?.capture('mining_leech_rescued', {
      action: 'updated_note',
      watched_match: clip.watchedMatch,
      removed_leech_tag: record.removedLeechTag,
      unsuspended: record.unsuspendedCardIds.length > 0,
      replaced_word_audio: !!options.wordAudio,
      field_count: options.allowedFieldKeys.length,
    });
  } catch (error) {
    handleApiError('mining.leeches.updateAnki', error, { toastKey: 'mining.leeches.updateFailed' });
  } finally {
    if (reserved && !written) {
      const status = await requestRescueQuota({ action: 'release', id }).catch(() => null);
      if (request === quotaRequest) rescueQuota.value = status;
      if (!status) useToastError(t('cardHealth.refundError'), POSITION.TOP_RIGHT);
    }
    updatingAnki.value = false;
  }
}

async function revertAnkiUpdate(record: LeechUndoRecord) {
  if (Date.now() - record.updatedAt >= LEECH_UNDO_TTL_MS || locked.value || checkingAnki.value || !ankiConnected.value || (record.scope && record.scope !== trackingKey.value)) return;
  revertingNoteId.value = record.noteId;
  try {
    if (!await anki.revertLeechNote(record)) {
      useToastError(t('mining.leeches.revertFailed'), POSITION.TOP_RIGHT);
      return;
    }
    const earlier = record.previousUndo && Date.now() - record.previousUndo.updatedAt < LEECH_UNDO_TTL_MS
      ? toRaw(record.previousUndo) : undefined;
    const timestamp = record.previousRescueAt;
    syncRevert(record);
    const remaining = { ...tracked.value };
    if (timestamp) remaining[record.noteId] = timestamp;
    else delete remaining[record.noteId];
    tracked.value = remaining;
    rescueDates(trackingKey.value, {
      noteId: record.noteId, updatedAt: timestamp && Date.now() - timestamp < 30 * 86400000 ? timestamp : null,
    });
    if (earlier) await saveLeechUndo(earlier);
    else await deleteLeechUndo(record.noteId, record.scope);
    if (latestUndo.value?.noteId === record.noteId) latestUndo.value = null;
    const nextWordMap = { ...undoByWordId.value };
    delete nextWordMap[record.wordId];
    if (earlier) nextWordMap[earlier.wordId] = earlier;
    undoByWordId.value = nextWordMap;
    const nextNoteMap = { ...undoByNoteId.value };
    delete nextNoteMap[record.noteId];
    if (earlier) nextNoteMap[record.noteId] = earlier;
    undoByNoteId.value = nextNoteMap;

    const freshSnap = await anki.getNoteSnapshot(record.noteId).catch(() => null);
    if (freshSnap) {
      updateLocalNote(freshSnap);
    }
    if (live.value && !items.value.some(item => item.ankiNoteId === record.noteId)) {
      void nextTick(() => checkAnkiConnection());
    }
    usePostHog()?.capture('card_rescue_undone', { restored_earlier: !!earlier });
    useToastSuccess(t('mining.leeches.revertSuccess', { word: record.headword }), POSITION.TOP_RIGHT);
  } catch (error) {
    handleApiError('mining.leeches.revertAnki', error, { toastKey: 'mining.leeches.revertFailed' });
  } finally {
    revertingNoteId.value = null;
  }
}

const openingAnki = ref(false);
async function openInAnki(noteId: number) {
  if (openingAnki.value) return;
  openingAnki.value = true;
  try {
    const cards = await anki.guiBrowse(`nid:${noteId}`);
    if (!cards?.length) {
      useToastError(t('cardHealth.ankiOpenFailed'), POSITION.TOP_RIGHT);
      return;
    }
    useToastSuccess(t('cardHealth.ankiOpened'), POSITION.TOP_RIGHT);
  } catch (error) {
    handleApiError('mining.leeches.openAnki', error, { toastKey: 'cardHealth.ankiOpenFailed' });
  } finally {
    openingAnki.value = false;
  }
}

async function handleMarkWord(wordId: number, state: 'known' | 'ignored') {
  if (locked.value) return;
  markingWordId.value = wordId;
  try {
    const row = items.value.find(item => item.wordId === wordId);
    const dictionaryId = row?.dictionaryId ?? wordId;
    if (dictionaryId <= 0 || (live.value && !ankiConnected.value)) return;
    await markWord(dictionaryId, state);
    if (state === 'ignored' && row?.ankiNoteId) hiddenNotes.add(row.ankiNoteId);
    useToastSuccess(state === 'known' ? t('mining.leeches.markedKnown') : t('mining.leeches.markedIgnored'), POSITION.TOP_RIGHT);
    if (state === 'ignored') {
      stopPreview();
      const idx = sessionItems.value.findIndex(item => item.wordId === wordId);
      items.value = items.value.filter((i) => i.wordId !== wordId);
      total.value = Math.max(0, total.value - 1);
      nextOffset.value = Math.max(0, nextOffset.value - 1);
      if (!items.value.length) {
        drawerOpen.value = false;
        if (!live.value) void loadLeeches();
      } else if (idx === currentIndex.value) {
        // Removing the current note shifts its successor into the same slot.
        void navigate(1, idx);
      } else if (idx >= 0 && idx < currentIndex.value) {
        currentIndex.value -= 1;
      }
    } else {
      items.value = items.value.map((i) => (i.wordId === wordId ? { ...i, state: 'known' } : i));
      nextWord();
    }
  } catch (error) {
    handleApiError('mining.leeches.markWord', error);
  } finally {
    markingWordId.value = null;
  }
}

function restartFeed() {
  void navigate(1, 0);
}

// --- Keyboard & gestures -------------------------------------------------

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el.isContentEditable;
}

function onKeydown(event: KeyboardEvent) {
  if (openModals.value.length > 1 || previewExpanded.value || isTokenTooltipOpen.value || openDropdownId.value || !drawerOpen.value || locked.value || (event.repeat && event.key === 'Enter')) return;
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  if (isTypingTarget(event.target)) return;
  if (event.target instanceof Element && event.target.closest('summary, a, [data-token]')) return;
  if (!selectedItem.value) {
    if (isFeedEnd.value && (event.key === 'ArrowUp' || event.key === 'k')) {
      event.preventDefault();
      prevWord();
    }
    return;
  }
  switch (event.key) {
    case 'ArrowDown':
    case 'j':
      event.preventDefault();
      skipWord();
      break;
    case 'ArrowUp':
    case 'k':
      event.preventDefault();
      prevWord();
      break;
    case 'ArrowRight':
    case 'l':
      event.preventDefault();
      cycleClip(1);
      break;
    case 'ArrowLeft':
    case 'h':
      event.preventDefault();
      cycleClip(-1);
      break;
    case ' ':
      if ((event.target as HTMLElement | null)?.tagName === 'BUTTON') return;
      event.preventDefault();
      toggleCurrentClip();
      break;
    case 'Enter':
      if ((event.target as HTMLElement | null)?.tagName === 'BUTTON') return;
      event.preventDefault();
      if (canRescue.value) void applyAnkiUpdate();
      break;
    case 'm':
      event.preventDefault();
      void handleMarkWord(selectedItem.value.wordId, 'known');
      break;
    case 'x':
      event.preventDefault();
      void handleMarkWord(selectedItem.value.wordId, 'ignored');
      break;
  }
}



// Never leave audio playing after its inline controls disappear.
function selectTab(id: RescueTab | 'all') {
  rescueTab.value = id === 'all' ? 'cards' : id;
  allNotes.value = id === 'all';
}
function tabPressed(id: RescueTab | 'all') {
  if (id === 'all') return rescueTab.value === 'cards' && allNotes.value;
  if (id === 'cards') return inAttention.value && !allNotes.value;
  return rescueTab.value === id;
}

watch(rescueTab, tab => {
  if (tab !== 'cards') allNotes.value = false;
  progressFilter.value = null;
  stopPreview();
  if (tab === 'settings') return;
  try { sessionStorage.setItem(lapseKey.value + ':tab', tab); } catch { /* Storage is optional. */ }
});

watch(oldCard, (card) => {
  if (!card) return;
  void loadAnkiMedia(card.imageFile);
  void loadAnkiMedia(card.audioFile);
});

watch([selectedItem, ankiConnected], ([item, connected]) => {
  if (item && connected) void inspectNoteForItem(item);
});

// Warm the next note. Foreground navigation shares the same in-flight request.
watch(selectedItem, async (item, _, cleanup) => {
  if (!item || (!live.value && !item.skipSegments)) return;
  let stale = false;
  cleanup(() => { stale = true; });
  await firstClips(item);
  if (item.busy || stale || disposed || seeking.value) return;
  const next = sessionItems.value[currentIndex.value + 1];
  if (next && needsFirstSearch(next)) await firstClips(next);
});

onMounted(async () => {
  void refreshQuota();
  if (import.meta.client) {
    markCardHealthVisited(authIntentStorage());
    const source = studioRoute.query.from === 'anki_export_nudge' ? 'anki_export_nudge' : 'direct';
    usePostHog()?.capture('card_health_viewed', { source });
    isMobile.value = isMobileBrowser(navigator.userAgent);
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('focus', refreshQuota);
  }
  loadPreferences();
  restoreThreshold();
  try {
    const stored = studioRoute.query?.tab ?? sessionStorage.getItem(lapseKey.value + ':tab');
    // Difficult sentences were a separate tab before.
    const tab = stored === 'difficult' ? 'issues' : stored;
    const saved = [...rescueTabs.value, ...attentionFilters.value].find(item => item.id === tab);
    if (saved) selectTab(saved.id);
  } catch { /* Storage is optional. */ }
  fallbackTimer = setTimeout(() => {
    if (!disposed && !analysisPaused.value && !accountBusy.value && loading.value && !live.value && !fallbackPending) void loadLeeches();
  }, 1500);
  // Permission and the vocabulary overview are independent. Do not serialize the two reads.
  const permission = isMobile.value ? undefined :
    readWithTimeout(signal => anki.requestPermission(signal), 4000).catch(() => null);
  tracked.value = rescueDates(trackingKey.value);
  const undoReady = initializeAccount();
  if (!vocabOverview.value) await readWithTimeout(() => loadOverview(), 3000).catch(() => null);
  if (disposed) return;
  if (syncClient) await undoReady;
  if (disposed) return;
  const savedIndex = syncClient?.data.index;
  if (savedIndex?.scope === accountScope.value && savedIndex.updatedAt > lastChecked.value) {
    generation++;
    syncedMinimum.value = savedIndex.minimumLapses;
    showIndex(savedIndex);
  }
  const recent = recentSession();
  const cached = analysisPaused.value ? null : recent?.updatedAt ? { rows: [...recent.rows.values()], updatedAt: recent.updatedAt } : readLeechIndex(cacheKey.value);
  if (cached && cached.updatedAt >= lastChecked.value) {
    generation++;
    if (recent) {
      restoredTable.value = recent.table;
      for (const [id, date] of recent.dates ?? []) dated.set(id, date);
    }
    showIndex(cached, recent?.snapshots);
    // Let the sorted table report its visible IDs before starting the first batch.
    await nextTick();
  }
  window.addEventListener('focus', refreshOnReturn);
  document.addEventListener('visibilitychange', refreshOnReturn);
  initializing.value = false;
  await Promise.allSettled([checkAnkiConnection(false, permission), undoReady]);
});

onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(fallbackTimer);
  for (const read of pendingReads) read.abort();
  generation++;
  window.removeEventListener('focus', refreshOnReturn);
  document.removeEventListener('visibilitychange', refreshOnReturn);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('focus', refreshQuota);
  stopPreview();
});
</script>

<template>
  <div data-testid="leech-rescue-page">
    <header class="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="text-2xl font-semibold tracking-tight text-ink">{{ t('mining.tabs.leeches') }} <span class="nd-beta ms-1">Beta</span></h1>
        <span v-if="live && suspendedCount" class="text-sm tabular-nums text-ink-muted" data-testid="suspended-count">
          {{ t('mining.leeches.suspendedTotal', { n: formatNumber(suspendedCount) }) }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <select v-if="anki.profiles.length > 1" class="nd-select max-w-48" :value="anki.activeProfile?.id"
          :aria-label="t('accountSettings.anki.profile')" :disabled="syncing || locked || drawerOpen"
          @change="anki.setActiveProfileId(($event.target as HTMLSelectElement).value)">
          <option v-for="profile in anki.profiles" :key="profile.id" :value="profile.id">{{ profile.name }}</option>
        </select>
        <!-- One status button: it reconnects Anki and, after a failed account sync, retries that too. -->
        <button v-if="isMobile && account.isLoggedIn && anki.activeProfile" type="button" class="nd-btn !px-2"
          :disabled="accountBusy" :aria-label="t('vocabulary.ankiDetect.checking')" @click="readAccount">
          <UiBaseIcon :path="mdiRefresh" size="14" :class="{ 'animate-spin': accountBusy }" />
        </button>
        <button v-if="!isMobile" type="button" class="nd-btn" data-testid="anki-status"
          :title="ankiConnected && lastChecked ? t('cardHealth.overview.checked', { when: formatRelativeTime(lastChecked) }) : undefined"
          :disabled="syncing || metadataLoading || locked" @click="checkAnkiConnection(true); if (syncFailed) readAccount()">
          <span class="size-2 shrink-0 rounded-full" :class="ankiConnected ? 'bg-emerald-400' : 'bg-ink-faint'" />
          {{ syncing ? (syncLabel ? 'Anki' : t('vocabulary.ankiDetect.checking')) : ankiConnected ? t('mining.leeches.ankiOnline') : t('mining.leeches.ankiOffline') }}
          <span v-if="syncing" class="tabular-nums" data-testid="health-progress" role="status" :aria-label="t('common.loading')">{{ syncLabel }}</span>
          <UiBaseIcon :path="mdiRefresh" size="14" :class="{ 'animate-spin': syncing }" />
        </button>
      </div>
    </header>

    <section v-if="!ankiConnected && !connecting && (lastChecked || accountReport)"
      class="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-yellow-500/15 bg-yellow-500/5 px-4 py-3 text-sm">
      <div class="flex flex-[1_1_36rem] items-start gap-2.5" role="status">
        <UiBaseIcon :path="mdiAlertCircleOutline" size="20" class="shrink-0 text-yellow-700 dark:text-yellow-300" />
        <div>
          <h2 class="font-semibold text-yellow-800 dark:text-yellow-200">{{ t('cardHealth.limitedTitle') }}</h2>
          <p class="mt-1 text-ink-muted">{{ t('cardHealth.limitedBody') }} {{ t(isMobile ? 'cardHealth.needsDesktop' : 'cardHealth.reconnectHint') }}</p>
        </div>
      </div>
      <div v-if="!isMobile" class="flex flex-wrap items-center gap-4">
        <button type="button" class="nd-btn" :disabled="syncing || metadataLoading || locked" @click="checkAnkiConnection(true)">
          <UiBaseIcon :path="mdiRefresh" size="16" />{{ t('cardHealth.reconnect') }}
        </button>
        <NuxtLink :to="localePath('/tools/anki')" class="inline-flex items-center gap-1 text-ink-muted hover:text-ink hover:underline">
          {{ t('cardHealth.connectionHelp') }}<UiBaseIcon :path="mdiChevronRight" size="16" />
        </NuxtLink>
      </div>
    </section>
    <p v-else-if="needsDesktop" class="mb-3 text-sm text-ink-muted" role="status">{{ t('cardHealth.needsDesktop') }}</p>

    <CardHealthSummary v-if="overview && overview.total && rescueTab !== 'settings'" :overview="overview" @select="showFromOverview" />

    <!-- Views, then Card Health's own settings at the end of the same row, away from the Anki connection. -->
    <div class="mb-4 flex flex-wrap items-center gap-2">
    <nav class="health-tabs nd-settings-segments flex-wrap" :aria-label="t('mining.tabs.leeches')">
      <button v-for="tab in rescueTabs" :key="tab.id" type="button" :data-testid="'tab-' + tab.id"
        :aria-pressed="tabPressed(tab.id)" @click="selectTab(tab.id)">
        {{ tab.label }}
        <span v-if="tab.count != null"
          class="ms-1 rounded bg-surface-lift px-1.5 tabular-nums">{{ formatNumber(tab.count) }}</span>
      </button>
    </nav>
    <!-- The balance and Settings stay together, so a narrow screen wraps them as one group. -->
    <div class="ms-auto flex min-w-0 items-center gap-1">
    <RescueAllowance v-if="rescueQuota?.remaining != null && !unlimited" class="min-w-0"
      :remaining="rescueQuota.remaining" :limit="rescueQuota.limit" :reset-at-utc="rescueQuota.resetAtUtc" :plus-to="localePath('/plus')" />
    <button type="button" class="nd-btn-ghost shrink-0" data-testid="tab-settings"
      :aria-pressed="rescueTab === 'settings'"
      :class="{ '!bg-[var(--control-hover)] !text-ink': rescueTab === 'settings' }"
      @click="selectTab(rescueTab === 'settings' ? 'cards' : 'settings')">
      <UiBaseIcon :path="mdiCogOutline" size="16" />{{ t('navbar.buttons.settings') }}
    </button>
    </div>
    </div>

    <CardHealthChecks :initial-note="studioRoute.query?.tab===rescueTab && typeof studioRoute.query?.note==='string' ? studioRoute.query.note : undefined" :key="trackingKey" ref="checksPanel" :sync-unavailable="syncFailed && !syncReady" :account-report="accountReport" @report="syncReport" :progress-filter="progressFilter" @rescue="replaceExample" v-show="showCards || rescueTab === 'rescued' || (!loading && !loadError && queue.length)"
      :data-testid="rescueTab === 'rescued' ? 'rescued-history' : 'health-checks'"
      :indexing="connecting" :progress-label="syncLabel" :awaiting-source="awaitingSource" :queue-scan="queueScan" :restored-table="restoredTable" :offline="!ankiConnected && !connecting" @progress="auditProgress = $event"
      :view="(rescueTab === 'cards' || (rescueTab === 'due' && dueCount == null)) && !allNotes ? 'attention' : rescueTab" :decks="scope.decks" :account="account.userId" :changed-note="changedNote"
      :vocabulary-revision="vocabOverview?.revision" :can-check-difficulty="unlimited" :known="vocabOverview?.counts?.known ?? 0" :mobile="isMobile"
      :availability="matchesAvailability" :availability-of="availabilityOf" @attention-rows="attentionRows = $event" @candidates="candidates = $event" @sequence="extendSession"
      :availability-pending="availabilityCounts.checking > 0" :availability-message="t('cardHealth.availability.none')"
      :reviews="reviews" :snapshots="noteSnapshotByNoteId" :snapshot-time="lastChecked" :undo-disabled="!ankiConnected || checkingAnki || locked || openingNote"
      @show-issues="cleanupFilter = 'all'; rescueTab = $event" @overview="$event && (overview = $event)" @attention="attentionCount = $event" @due="dueCount = $event" @total="allCardsCount = $event" @issues="issueCount = $event"
      @open="openInAnki" @review="openEditor" @undo="undoReview"
      @visible="visiblePage" @stop="stopPreview">
      <template #filters>
        <!-- Leeches and frequent lapses filter the one rescue list. -->
        <!-- Not while the Anki setup steps stand in for the list: there is nothing to filter yet. -->
        <UiSelectMenu v-if="inAttention && !allNotes && (ankiConnected || connecting || !!accountReport || items.length > 0)" :model-value="rescueTab === 'due' && dueCount == null ? 'cards' : rescueTab" test-id="attention-filter" align="end"
          :icon="mdiFilterOutline" :label="t('cardHealth.attention')"
          :options="attentionFilters.filter(filter => filter.id !== 'due' || dueCount != null).map(filter => ({ value: filter.id, label: filter.count != null && !loading && !loadError && !partialCount ? `${filter.label} · ${formatNumber(filter.count)}` : filter.label }))"
          @update:model-value="rescueTab = $event" />
        <template v-if="((inAttention && !allNotes) || rescueTab === 'issues') && candidates.length">
          <UiSelectMenu v-model="availabilityFilter" test-id="availability-filter" align="end"
            :icon="mdiCommentSearchOutline" :label="t('cardHealth.availability.label')" :options="availabilityOptions"
            :loading="availabilityCounts.checking > 0">
            <template #actions>
              <SearchDropdownItem v-if="availabilityCounts.failed" data-testid="retry-suggestions"
                :icon-path="mdiRefresh" :text="t('searchErrors.retry') + ' · ' + formatNumber(availabilityCounts.failed)"
                @click="retrySuggestions" />
            </template>
          </UiSelectMenu>
        </template>
      </template>
      <template #summary>
        <p v-if="rescueTab === 'rescued' && rescueImpact" class="rescue-impact basis-full" data-testid="rescue-impact">
          <strong class="font-semibold text-ink">{{ t('cardHealth.impact.improved', { n: rescueImpact.improved, total: rescueImpact.cards }, rescueImpact.cards) }}</strong>
          <span class="text-ink-muted"> · {{ t('cardHealth.impact.rate', { after: rescueImpact.after, before: rescueImpact.before }) }}</span>
        </p>
        <fieldset v-if="rescueTab === 'rescued' && summary.length" data-testid="rescue-summary"
          class="flex max-w-full basis-full flex-wrap gap-2"
          :class="{ 'max-sm:grid max-sm:grid-cols-2': summary.length > 1 }"
          :title="t('mining.leeches.historyHint')" :aria-label="t('mining.leeches.historyHint')">
          <button v-for="item in summary" :key="item.key" type="button" :data-testid="'filter-' + item.key"
            class="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg bg-surface px-3 py-1.5 text-sm text-ink-muted hover:bg-surface-lift aria-pressed:bg-surface-lift aria-pressed:text-ink aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-current max-sm:justify-between max-sm:gap-1 max-sm:px-2 max-sm:text-xs"
            :aria-pressed="progressFilter === item.key" @click="progressFilter = progressFilter === item.key ? null : item.key">
            <UiBaseIcon :path="item.icon" class="max-sm:!hidden" :class="item.tone" size="16" aria-hidden="true" />
            {{ t('cardHealth.' + item.key) }}
            <span class="font-semibold tabular-nums text-ink">{{ formatNumber(item.count) }}</span>
          </button>
        </fieldset>
      </template>
      <template #preferences>
        <section class="nd-settings-section" data-testid="rescue-preferences">
          <h3 class="nd-settings-section-label">{{ t('cardHealth.replaceExample') }}</h3>
          <div class="nd-settings-group">
            <label class="nd-settings-item flex cursor-pointer items-center justify-between gap-4">
              <span class="nd-settings-row-title">{{ t('cardHealth.rescueSettings.autoplay') }}</span>
              <input v-model="autoplay" type="checkbox" class="nd-settings-switch" data-testid="rescue-autoplay" />
            </label>
          </div>
        </section>
        <section class="nd-settings-section">
          <h3 class="nd-settings-section-label">{{ t('mining.leeches.frequentLapses') }}</h3>
          <div class="nd-settings-group">
            <div class="nd-settings-item flex items-center justify-between gap-4">
              <span>
                <span class="nd-settings-row-title block">{{ t('mining.leeches.minimumLapses') }}</span>
                <span class="nd-settings-row-desc block">{{ t('mining.leeches.minimumLapsesHint', { n: leechThreshold }) }}</span>
              </span>
              <span class="shrink-0 tabular-nums text-ink" data-testid="minimum-lapses">{{ minimumLapses }}</span>
            </div>
          </div>
        </section>
      </template>
    </CardHealthChecks>

    <section v-if="rescueTab === 'settings' && account.isLoggedIn" class="nd-settings-section mt-8" data-testid="health-danger">
      <h3 class="nd-settings-section-label">{{ t('vocabulary.reset.dangerZone') }}</h3>
      <p class="nd-settings-row-desc">{{ t('cardHealth.clear.scope') }}</p>
      <div class="nd-settings-group">
        <div v-for="target in clearTargets" :key="target" class="nd-settings-item">
          <div class="nd-settings-row">
            <div class="min-w-0 flex-1">
              <p class="nd-settings-row-title">{{ t('cardHealth.clear.' + target) }}</p>
              <p class="nd-settings-row-desc">{{ t('cardHealth.clear.' + target + 'Hint') }}</p>
            </div>
            <button type="button" class="nd-btn-danger shrink-0" :data-testid="'clear-'+target"
              :aria-label="t('cardHealth.clear.' + target)" :disabled="clearing || accountBusy || locked || checkingAnki"
              @click="openClear(target)">{{ t(target === 'all' ? 'cardHealth.clear.deleteAll' : 'cardHealth.clear.remove') }}</button>
          </div>
        </div>
      </div>
    </section>
    <CommonBaseModal :open="!!clearTarget" :label="clearTarget ? t('cardHealth.clear.' + clearTarget) : ''"
      :close-on-escape="!clearing" :close-on-backdrop="!clearing" @close="!clearing && (clearTarget = null)"
      panel-class="mx-4 w-full max-w-md rounded-xl border border-hairline bg-background p-5 shadow-xl">
      <form v-if="clearTarget" class="space-y-4" @submit.prevent="confirmClear">
        <h2 class="text-lg font-semibold">{{ t('cardHealth.clear.' + clearTarget) }}</h2>
        <p class="text-sm">{{ t('cardHealth.clear.' + clearTarget + 'Hint') }} {{ t('cardHealth.clear.scope') }}</p>
        <label v-if="clearTarget === 'all'" class="block text-sm">
          {{ t('cardHealth.clear.confirm') }}
          <input v-model="confirmation" autocomplete="off" spellcheck="false" class="nd-input mt-2 w-full" data-testid="clear-input" :disabled="clearing" />
        </label>
        <div class="flex flex-wrap justify-end gap-2">
          <button class="nd-btn" type="button" data-testid="clear-cancel" :disabled="clearing" @click="clearTarget=null">{{ t('common.cancel') }}</button>
          <button class="nd-btn-danger" type="submit" data-testid="clear-confirm" :disabled="!canClear">
            {{ t(clearTarget === 'all' ? 'cardHealth.clear.deleteAll' : 'cardHealth.clear.remove') }}
          </button>
        </div>
      </form>
    </CommonBaseModal>

    <template v-if="rescueTab === 'leeches' || rescueTab === 'risk' ||
      ((rescueTab === 'cards' || rescueTab === 'issues') && !connecting && !loading && !ankiConnected && !accountReport && !items.length && !historyRecords.length)">
      <!-- Loading -->
      <div v-if="awaitingSource || loading" class="leech-panel divide-y divide-line-subtle" :aria-busy="true">
        <div v-for="n in 6" :key="n" aria-hidden="true" class="flex items-center gap-5 px-4 py-4 motion-safe:animate-pulse">
          <div class="flex-1 space-y-2">
            <div class="h-4 w-20 rounded bg-surface-lift" />
            <div class="h-3 w-28 rounded bg-surface-lift" />
          </div>
          <div class="h-3 w-12 rounded bg-surface-lift" />
          <div class="hidden h-10 w-1/3 rounded bg-surface-lift md:block" />
          <div class="size-8 rounded-lg bg-surface-lift" />
        </div>
      </div>

      <!-- Error -->
      <div v-else-if="loadError" class="leech-panel px-5 py-12 text-center">
        <p class="text-sm text-ink-muted">{{ t('mining.leeches.loadError') }}</p>
        <button type="button" class="nd-btn mt-4" @click="retryLoading">
          <UiBaseIcon :path="mdiRefresh" size="15" />
          {{ t('searchContainer.retryButton') }}
        </button>
      </div>

      <CardHealthSetup v-else-if="!items.length && (!hasAnkiSource || (!ankiConnected && showCards))"
        :step="isMobile ? 'mobile' : 'connect'" @retry="retryLoading" />

      <div v-else>
        <template v-if="!queue.length && live && partialCount">
          <button v-if="!checkingAnki" type="button" class="nd-btn" @click="checkAnkiConnection(true)">{{ t('mining.leeches.retryAnki') }}</button>
        </template>
        <div v-else-if="!queue.length && nextOffset >= total" class="leech-panel px-5 py-12 text-center" data-testid="leeches-empty">
          <p class="text-base font-semibold text-ink">{{ rescueTab === 'leeches' ? t('mining.leeches.emptyTitle') : t('mining.leeches.emptyDesc') }}</p>
        </div>
        <div v-else-if="nextOffset < total" class="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
          {{ t('mining.leeches.scope', { n: items.length, total }) }}
          <button type="button" class="nd-btn" :disabled="loadingMore" @click="maybeLoadMore">{{ t('mining.leeches.more') }}</button>
        </div>
      </div>
    </template>

    <!-- A bottom sheet on phones (drag the handle or header down to close), a centred dialog from 640px. -->
    <CommonBaseModal data-testid="old-image-zoom" :open="!!zoomedOldImage" z-index-class="z-100"
      overlay-class="items-center justify-center bg-fixed-black/80" panel-class="flex items-center justify-center max-w-[90%] max-h-[90%]"
      :label="t('searchpage.main.labels.zoomedImage')" @close="zoomedOldImage = null">
      <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: Escape and the backdrop close it too -->
      <img v-if="zoomedOldImage" :src="zoomedOldImage" alt="" class="max-h-full max-w-full cursor-zoom-out object-contain" @click="zoomedOldImage = null" />
    </CommonBaseModal>
    <CommonBaseModal :open="drawerOpen" :label="t('cardHealth.replaceExample')"
      :transition="isPhone ? 'nd-sheet' : 'nd-modal'"
      overlay-class="items-center justify-center bg-fixed-scrim/70 sm:p-4"
      :panel-class="isPhone
        ? 'flex w-full h-[94dvh] flex-col overflow-hidden bg-background border-t border-line-subtle shadow-2xl'
        : 'flex w-full max-w-[1120px] h-[93dvh] max-h-[57rem] flex-col overflow-hidden bg-background rounded-2xl border border-line-subtle shadow-2xl'"
      @close="closeEditor">
      <!-- The dialog's title and actions; the word itself opens the body. -->
      <div data-sheet-drag class="flex shrink-0 flex-wrap items-center gap-2 border-b border-line-subtle px-4 pb-3 pt-1 sm:flex-nowrap sm:gap-3 sm:px-8 sm:pt-3">
        <h2 class="flex-1 text-base font-semibold text-ink">{{ t('cardHealth.replaceExample') }}</h2>
        <!-- Every header control is 36px: the view switch, Open in Anki and Close. -->
        <fieldset v-if="selectedItem && (canCompare || editorPending || clipIsBlurred)" class="rescue-view nd-settings-segments shrink-0 max-sm:order-last max-sm:basis-full max-sm:[&>button]:flex-1" :aria-label="t('cardHealth.compare')">
          <button type="button" :aria-pressed="!comparing" @click="comparing = false">{{ t('cardHealth.examples') }}</button>
          <button type="button" data-testid="compare-rescue" :disabled="!canCompare" class="disabled:opacity-50" :aria-pressed="comparing && canCompare" @click="comparing = true">{{ t('accountSettings.anki.preview') }}</button>
        </fieldset>
        <button v-if="selectedItem && ankiConnected && activeNoteId" type="button" class="nd-btn-ghost"
          data-testid="open-in-anki" :disabled="openingAnki" :aria-busy="openingAnki" :title="t('mining.leeches.openInAnki')" :aria-label="t('mining.leeches.openInAnki')"
          @click="openInAnki(activeNoteId)">
          <UiBaseIcon :path="mdiOpenInNew" size="16" />
          <span class="hidden sm:inline">{{ t('mining.leeches.openInAnki') }}</span>
        </button>
        <button type="button" class="nd-btn-ghost nd-btn-icon" :disabled="writing" :aria-label="t('adminLayout.close')" @click="closeEditor">
          <UiBaseIcon :path="mdiClose" size="19" />
        </button>
      </div>

      <!-- End of feed -->
      <div v-if="isFeedEnd" class="mx-5 my-auto leech-panel overflow-y-auto px-6 py-12 text-center" data-testid="leeches-feed-end">
        <p class="text-base font-semibold text-ink">{{ t('mining.leeches.doneTitle') }}</p>
        <p v-if="nextOffset < total" class="mt-1 text-sm text-ink-muted">{{ t('mining.leeches.scope', { n: items.length, total }) }}</p>
        <p v-else class="mt-1 text-sm text-ink-muted">{{ t('mining.leeches.doneDesc') }}</p>
        <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button v-if="nextOffset < total" type="button" class="nd-btn-accent" :disabled="locked || loadingMore" @click="closeEditor(); maybeLoadMore()">{{ t('mining.leeches.more') }}</button>
          <button v-if="hasPrevious" type="button" class="nd-btn" :disabled="locked" @click="restartFeed">{{ t('mining.leeches.doneAgain') }}</button>
          <!-- The last word has no footer after it: its undo stays here. -->
          <button v-if="undoTarget" type="button" class="nd-btn" data-testid="leech-undo-btn" :disabled="!ankiConnected || locked"
            :aria-label="t('mining.leeches.revertInAnki') + ' · ' + undoTarget.headword" @click="revertAnkiUpdate(undoTarget)">
            <UiBaseIcon :path="mdiUndoVariant" size="16" />
            {{ t('mining.leeches.revertInAnki') }} · <span lang="ja">{{ undoTarget.headword }}</span>
          </button>
        </div>
      </div>

      <article v-else-if="selectedItem" class="rescue-editor flex min-h-0 flex-1 flex-col" data-testid="leech-inspector">
        <div ref="editor" class="rescue-viewport flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [scrollbar-width:thin]" @scroll="onSuggestionScroll">
          <div class="rescue-body flex min-w-0 flex-auto flex-col gap-5 px-4 py-4 sm:gap-6 sm:px-8 sm:py-6">
            <template v-if="comparing && canCompare && activeSnapshot && selectedClip">
            <p class="break-words text-2xl font-semibold tracking-tight text-ink" data-testid="leech-word" lang="ja">
              <CardHealthText :text="selectedItem.headword" :reading="selectedItem.reading" single-word />
            </p>
            <CardHealthComparison v-model:expanded="previewExpanded" :snapshot="activeSnapshot" :clip="selectedClip.result"
              :fields="compatibleMappedFields.filter(field => selectedFieldKeys.includes(field.key))" :remove-tag="removeLeechTag">
              <template #audio="{ original }">
                <button v-if="original || !willReplace('audio')" type="button" class="nd-btn nd-btn-sm" :aria-pressed="playingOldAudio"
                  :disabled="!oldCard?.audioFile || !ankiMedia[oldCard.audioFile]" @click="toggleOldAudio">
                  <UiBaseIcon :path="playingOldAudio ? mdiPause : mdiPlay" size="16" />{{ t('mining.leeches.audio') }}
                </button>
                <button v-else type="button" class="nd-btn nd-btn-sm" :aria-pressed="isPlayingSegment(selectedClip.result.segment.publicId)" @click="toggleCurrentClip">
                  <UiBaseIcon :path="isPlayingSegment(selectedClip.result.segment.publicId) ? mdiPause : mdiPlay" size="16" />{{ t('mining.leeches.audio') }}
                </button>
              </template>
            </CardHealthComparison>
            </template>
            <div v-else class="rescue-examples flex flex-col gap-5 md:flex-auto sm:gap-6" data-testid="rescue-examples">
              <!-- Everything on the reader's card now, under one heading: the word and its audio, the sentence and
                   its audio, the picture. The candidates below are what can replace it. -->
              <section :key="selectedItem.wordId" class="rescue-current border-b border-line-subtle pb-4" data-testid="leech-old-card">
                <div class="mb-3 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">
                  <h3>{{ t('mining.leeches.beforeLabel') }}</h3>
                  <span v-if="currentUnknownWords.length" class="font-medium normal-case tracking-normal text-teal-600 dark:text-teal-400" data-testid="current-unfamiliar">
                    · {{ currentUnknownWords.length }} {{ t('cardHealth.unfamiliar') }}
                  </span>
                </div>
                <div class="flex items-stretch gap-4">
                  <button v-if="oldCard?.imageFile && ankiMedia[oldCard.imageFile]" type="button" data-testid="old-card-image"
                    class="leech-thumb hidden w-36 shrink-0 cursor-zoom-in self-start overflow-hidden rounded-md bg-surface-lift sm:block"
                    :aria-label="t('searchpage.main.labels.zoomedImage')" @click="zoomedOldImage = ankiMedia[oldCard.imageFile] ?? null">
                    <img :src="ankiMedia[oldCard.imageFile] ?? undefined" alt="" class="size-full object-cover hover:brightness-75" />
                  </button>
                  <div class="flex min-w-0 flex-1 flex-col justify-center gap-2">
                    <div class="flex min-w-0 items-center gap-2" data-testid="rescue-word">
                      <UiAudioButton v-if="currentWordAudio" data-testid="word-audio-current"
                        :disabled="!ankiMedia[currentWordAudio]" :playing="playingWordAudio === 'current'" :aria-pressed="playingWordAudio === 'current'"
                        :title="t('searchpage.main.buttons.wordaudio')" :aria-label="t('searchpage.main.buttons.wordaudio')" @click="toggleWordAudio('current')" />
                      <div class="ml-1 flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <p class="min-w-0 break-words text-2xl font-semibold tracking-tight text-ink" data-testid="leech-word"
                          :title="[(activeSnapshot?.suspendedCardIds.length ?? selectedItem.suspendedCount) ? t('mining.leeches.suspendedBadge') : null, selectedItem.jlpt, selectedItem.rank ? '#' + formatNumber(selectedItem.rank) : '', detailsFor(selectedItem)?.decks.join(', ')].filter(Boolean).join(' · ')" lang="ja">
                          <CardHealthText :text="selectedItem.headword" :reading="selectedItem.reading" single-word />
                        </p>
                        <span v-if="selectedItem.reading && selectedItem.reading !== selectedItem.headword" class="text-base text-ink-muted" lang="ja">{{ selectedItem.reading }}</span>
                        <span v-if="selectedItem.gloss" :title="selectedItem.gloss" class="min-w-0 basis-full truncate text-sm text-ink-muted sm:basis-auto sm:flex-1">{{ selectedItem.gloss }}</span>
                      </div>
                    </div>
                    <template v-if="oldCard">
                      <div class="flex items-center gap-2">
                      <UiAudioButton v-if="oldCard.audioFile" class="mr-0.5"
                        :disabled="!ankiMedia[oldCard.audioFile]" :playing="playingOldAudio" :aria-pressed="playingOldAudio" :title="t('accountSettings.anki.sentenceAudio')" :aria-label="t('accountSettings.anki.sentenceAudio')" @click="toggleOldAudio" />
                      <p data-testid="old-sentence" lang="ja" class="nd-sentence-ja ml-1 min-w-0 text-lg leading-snug text-ink">
                        <CardHealthText v-if="oldCard.sentence" :text="oldCard.sentence" :target="oldCard.sentenceTarget || selectedItem.headword" :unknown-words="currentUnknownWords" />
                        <span v-else class="text-base text-ink-muted">{{ t('mining.leeches.noSentence') }}</span>
                      </p>
                    </div>
                    <p v-if="oldCard.translation" class="mt-1 text-sm leading-snug text-ink-muted">{{ oldCard.translation }}</p>
                    </template>
                    <div v-else-if="rescueBlocker === 'loadingNote'" class="flex items-center gap-3"
                      role="status" :aria-label="t('accountSettings.anki.loading')">
                      <div class="flex-1 space-y-2">
                        <div class="h-3 w-24 motion-safe:animate-pulse rounded bg-surface-lift" />
                        <div class="h-4 w-3/4 motion-safe:animate-pulse rounded bg-surface-lift" />
                      </div>
                    </div>

                    <!-- One line on what is wrong, and the action that fixes it. -->
                    <div v-else class="flex flex-wrap items-center gap-3" role="status" data-testid="rescue-blocker">
                      <UiBaseIcon :path="rescueBlocker === 'offline' || rescueBlocker === 'mobile' ? mdiLanConnect : mdiAlertCircleOutline" size="18" class="shrink-0 text-ink-muted" />
                      <p class="min-w-0 flex-1 text-sm text-ink">
                        {{
                          rescueBlocker === 'mobile'
                            ? t('mining.leeches.mobileOfflineHint')
                            : rescueBlocker === 'offline'
                              ? t('mining.leeches.desktopOfflineHint')
                              : rescueBlocker === 'noFields'
                                ? t('mining.leeches.noMappedFieldsHint')
                                : t('mining.leeches.noteNotFoundHint')
                        }}
                      </p>
                      <div class="flex shrink-0 gap-2">
                        <button v-if="rescueBlocker === 'offline'" type="button" class="nd-btn-accent" data-testid="rescue-reconnect" @click="checkAnkiConnection(true)">
                          {{ t('cardHealth.reconnect') }}
                        </button>
                        <NuxtLink v-if="rescueBlocker === 'offline' || rescueBlocker === 'noFields'" :to="localePath('/tools/anki')"
                          :class="rescueBlocker === 'noFields' ? 'nd-btn-accent' : 'nd-btn'">
                          {{ t('mining.leeches.openAnkiSetup') }}
                        </NuxtLink>
                        <button v-if="rescueBlocker === 'noNote'" type="button" class="nd-btn" :disabled="locked || isFeedEnd" @click="skipWord">
                          {{ t('mining.leeches.nextWord') }}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <!-- Under the card: what is wrong with it, then plain facts. Each badge's tooltip has the full explanation. -->
                <div v-if="cardProblems.length || cardFacts?.due || cardFacts?.state || cardFacts?.rescued || cardFacts?.lastLapse" class="mt-3 flex min-w-0 flex-wrap items-center gap-1" data-testid="card-problems">
                  <template v-for="problem in cardProblems" :key="problem.key">
                    <span v-if="problem.key === 'status' || problem.key === 'lapses'" :data-problem="problem.key" :title="problem.description"
                      class="health-badge is-warn">
                      {{ problem.label }}<span v-if="problem.count" class="font-normal tabular-nums">· {{ t('cardHealth.lapsesShort', { n: problem.count }, problem.count) }}</span>
                      <span class="sr-only">{{ problem.description }}</span>
                    </span>
                  </template>
                  <span v-if="cardFacts?.due" data-testid="modal-due" class="health-badge is-due">{{ t('cardHealth.dueSoon') }}</span>
                  <span v-if="cardFacts?.state" data-testid="modal-outcome" class="health-badge"
                    :class="cardFacts.state === 'attention' ? 'is-warn' : cardFacts.state === 'improving' || cardFacts.state === 'recovered' ? 'is-good' : ''">{{ t('cardHealth.' + cardFacts.state) }}</span>
                  <template v-for="problem in cardProblems" :key="problem.key">
                    <span v-if="problem.key !== 'status' && problem.key !== 'lapses'" :data-problem="problem.key" :title="problem.description" class="health-badge is-issue">
                      <UiBaseIcon v-if="problem.icon" :path="problem.icon" size="13" w="w-3.5" h="h-3.5" class="shrink-0" />{{ problem.label }}
                      <span class="sr-only">{{ problem.description }}</span>
                    </span>
                  </template>
                  <!-- Plain facts close the same line, outlined so the problems lead. -->
                  <span v-if="cardFacts?.rescued" data-testid="card-fact" class="health-badge is-fact">{{ t('mining.leeches.rescued') }} {{ cardFacts.rescued }}</span>
                  <span v-if="cardFacts?.lastLapse" data-testid="card-fact" class="health-badge is-fact" :title="cardFacts.lastLapseTitle">{{ t('cardHealth.lastLapseAgo', { when: cardFacts.lastLapse }) }}</span>
                </div>
              </section>
              <RescueProgress v-if="activeProgress" :data="activeProgress" />
              <section class="rescue-side flex-1" :class="{ 'nd-settings-group p-3 sm:p-4': !selectedClip }" data-testid="leech-new-card">
                <div v-if="selectedClip" class="suggestion-picker" data-testid="clip-picker" :aria-busy="waitingForNext">
                  <!-- Same controls as /search: the tracker-style switch and the Sort dropdown. -->
                  <div class="suggestion-controls mb-4 flex flex-wrap items-center gap-2">
                    <h3 class="me-auto truncate text-base font-semibold text-ink">{{ t('cardHealth.chooseClip') }}</h3>
                    <UiSwitchButton v-model="onlyWatched" data-testid="watched-only-filter" :icon="mdiPlaylistCheck" :label="t('cardHealth.watchedOnly')" />
                    <UiSelectMenu v-model="clipSort" test-id="clip-sort" align="end" :icon="mdiFilterOutline"
                      :label="t('mining.leeches.order')" :options="clipSortOptions" />
                  </div>
                  <div ref="clipList" :key="selectedItem.wordId" class="suggestion-list min-h-0 overflow-x-hidden [scrollbar-width:thin]"
                    @scroll="onSuggestionScroll">
                    <div v-if="onlyWatched && !visibleClipEntries.length" class="py-8 text-center space-y-2">
                      <p class="text-sm text-ink-muted">{{ t('mining.leeches.none') }}</p>
                      <button type="button" class="nd-btn nd-btn-sm" @click="onlyWatched = false">
                        {{ t('cardHealth.sortDefault') }}
                      </button>
                    </div>
                    <SegmentContainer v-else :class="{ 'skip-image': rescueSkip.includes('image'), 'skip-sentence': rescueSkip.includes('sentence') }"
                      :search-data="suggestionResults" :selected-segment-id="selectedClip.result.segment.publicId"
                      :is-loading="loadingMoreClipsFor.has(selectedItem.wordId)" v-model:revealed-content="revealedSegments"
                      @preview="playClip">
                      <template #japanese="{ result }">
                        <CardHealthText :text="result.segment.textJa.content" :tokens="result.segment.textJa.tokens"
                          :target="selectedItem.headword" :result="result" />
                      </template>
                      <template #choice="{ index }">
                        <!-- Only this button picks the sentence: clicks on words, audio or the image do what they do on /search. -->
                        <button
                          type="button"
                          class="choose-sentence nd-btn-sm"
                          :class="visibleClipEntries[index]?.originalIndex === selectedClipIndex ? 'nd-btn-accent' : 'nd-btn'"
                          :aria-pressed="visibleClipEntries[index]?.originalIndex === selectedClipIndex"
                          :disabled="locked"
                          @click="selectVisibleClip(index)"
                        >
                          <UiBaseIcon v-if="visibleClipEntries[index]?.originalIndex === selectedClipIndex" :path="mdiCheck" size="15" />
                          {{ t(visibleClipEntries[index]?.originalIndex === selectedClipIndex ? 'cardHealth.selectedSentence' : 'cardHealth.useSentence') }}
                        </button>
                      </template>
                    </SegmentContainer>
                    <div v-if="selectedItem.busy && !loadingMoreClipsFor.has(selectedItem.wordId)" class="py-3 text-center">
                      <button type="button" class="nd-btn" @click="loadMoreClips(selectedItem)">{{ t('searchErrors.retry') }}</button>
                    </div>
                    <div v-else-if="selectedItem.clipsExhausted" class="text-center mt-4 mb-8 yomitan-ignore">
                      <p class="text-sm text-ink-muted">{{ t('searchContainer.endOfResults') }}</p>
                    </div>
                  </div>
                  <div v-if="oldCard && (!willReplace('sentence') || !willReplace('image'))" class="pt-2 text-xs text-ink-muted">
                    <p v-if="!willReplace('sentence') && oldCard.sentence">
                      {{ t('mining.leeches.unchanged') }} · <CardHealthText :text="oldCard.sentence" :target="oldCard.sentenceTarget || selectedItem.headword" plain />
                    </p>
                    <p v-if="!willReplace('image')">{{ t('mining.leeches.imageNotSaved') }}</p>
                  </div>
                </div>
                <div v-else-if="clipsPending" class="rescue-example flex flex-col motion-safe:animate-pulse"
                  role="status" :aria-label="t('accountSettings.anki.loading')">
                  <div class="leech-frame" />
                  <div class="min-h-[4.625rem] flex-1 space-y-3 pt-3 sm:min-h-[5.5rem]">
                    <div class="h-5 w-3/4 rounded bg-surface-lift" />
                    <div class="h-3 w-1/2 rounded bg-surface-lift" />
                  </div>
                  <div class="h-8 w-16 rounded bg-surface-lift" />
                </div>
                <div v-else class="m-auto flex max-w-xs flex-col items-center px-2 py-6 text-center" role="status">
                  <span class="mb-4 grid size-14 place-items-center rounded-full bg-surface-lift text-ink-muted" aria-hidden="true">
                    <UiBaseIcon :path="selectedItem.busy ? mdiRefresh : mdiCommentSearchOutline" size="28" />
                  </span>
                  <h3 class="text-base font-semibold text-ink">
                    {{ selectedItem.busy ? t('mining.leeches.busyNotice') : t('mining.leeches.findSentence') }}
                  </h3>
                  <div class="mt-5 flex flex-wrap justify-center gap-2">
                    <button
                      v-if="selectedItem.busy"
                      type="button"
                      class="nd-btn-accent"
                      :disabled="loadingMoreClipsFor.has(selectedItem.wordId)"
                      @click="loadMoreClips(selectedItem)"
                    >
                      <UiBaseIcon :path="mdiRefresh" size="15" :class="{ 'animate-spin': loadingMoreClipsFor.has(selectedItem.wordId) }" />
                      {{ t('searchErrors.retry') }}
                    </button>
                    <NuxtLink
                      :to="examplePath(selectedItem)"
                      target="_blank"
                      rel="noopener"
                      :class="selectedItem.busy ? 'nd-btn' : 'nd-btn-accent'"
                    >
                      {{ t('mining.leeches.searchExamples') }}
                      <UiBaseIcon :path="mdiOpenInNew" size="15" />
                    </NuxtLink>
                    <button type="button" class="nd-btn" data-testid="empty-next-word" :disabled="locked || isFeedEnd" @click="skipWord">
                      {{ t('mining.leeches.nextWord') }}
                    </button>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>

        <footer class="rescue-footer flex shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-2 border-t border-line-subtle px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8 sm:py-4">
          <!-- The day's free rescues are done: one quiet line, like the other blockers. Browsing stays open. -->
          <div v-if="showRescueUpsell" role="status" data-testid="rescue-limit"
            class="me-auto flex min-w-0 items-center gap-3 max-sm:order-first max-sm:basis-full"
            :title="formatDate(rescueQuota?.resetAtUtc, 'dateTime')">
            <UiBaseIcon :path="mdiCheckCircleOutline" size="18" class="shrink-0 text-ink-muted" />
            <p class="min-w-0 text-sm text-ink">{{ rescueLimitText }}</p>
          </div>
          <!-- Undo sits by the thumb, next to the navigation, for this word or the one just updated. -->
          <button v-if="undoTarget" type="button" class="rescue-undo nd-btn-ghost" data-testid="leech-undo-btn" :disabled="!ankiConnected || locked"
            :title="t('mining.leeches.revertInAnki') + ' · ' + undoTarget.headword"
            :aria-label="t('mining.leeches.revertInAnki') + ' · ' + undoTarget.headword"
            @click="revertAnkiUpdate(undoTarget)">
            <UiBaseIcon :path="mdiUndoVariant" size="16" class="shrink-0" />
            <span class="truncate">{{ t('mining.leeches.revertInAnki') }}<span v-if="undoTarget !== activeUndoRecord" lang="ja"> · {{ undoTarget.headword }}</span></span>
          </button>
          <!-- What Update card changes, beside it: the parts of the chosen sentence it replaces, then changes to the card itself.
               An unticked part keeps what Anki has. -->
          <div v-if="(rescueOptions.length || canReplaceWordAudio || cardOptions.length) && selectedClip && !rescueBlocker && !showRescueUpsell"
            class="rescue-options me-auto max-sm:order-first max-sm:basis-full" data-testid="rescue-parts">
            <!-- Two named groups: what the chosen sentence replaces, then changes to the card itself. -->
            <fieldset v-if="rescueOptions.length || canReplaceWordAudio" class="rescue-group">
              <legend class="rescue-options-label">{{ t('cardHealth.rescueParts') }}</legend>
              <label v-for="option in rescueOptions" :key="option.key" class="rescue-check">
                <input type="checkbox" :checked="!rescueSkip.includes(option.key)" :disabled="locked" :data-testid="option.testid"
                  @change="toggleRescueSkip(option.key)" />
                {{ option.label }}
              </label>
              <label v-if="canReplaceWordAudio" class="rescue-check">
                <input v-model="replaceWordAudio" type="checkbox" :disabled="locked" data-testid="rescue-word-audio" />
                {{ t('searchpage.main.buttons.wordaudio') }}
              </label>
              <!-- The recording that would replace it, to hear beside the one by the word. -->
              <UiAudioButton v-if="canReplaceWordAudio" size="sm" data-testid="word-audio-new" class="-ms-1.5"
                :playing="playingWordAudio === 'new'" :aria-pressed="playingWordAudio === 'new'"
                :aria-label="t('cardHealth.wordAudioNew') + ' · ' + t('searchpage.main.buttons.wordaudio')"
                :title="t('cardHealth.wordAudioNew')" @click="toggleWordAudio('new')" />
            </fieldset>
            <fieldset v-if="cardOptions.length" class="rescue-group">
              <legend class="rescue-options-label">{{ t('cardHealth.cardOptions') }}</legend>
              <label v-for="option in cardOptions" :key="option.key" class="rescue-check">
                <input type="checkbox" :checked="!rescueSkip.includes(option.key)" :disabled="locked" :data-testid="option.testid"
                  @change="toggleRescueSkip(option.key)" />
                {{ option.label }}
              </label>
            </fieldset>
          </div>
          <div class="ms-auto flex shrink-0 items-center gap-1 max-sm:w-full sm:gap-2" data-testid="rescue-primary-actions">
            <div class="me-1 flex items-center gap-0.5 sm:me-2 sm:border-e sm:border-line-subtle sm:pe-2">
              <button type="button" class="nd-btn-ghost nd-btn-icon" :disabled="locked || !hasPrevious" :aria-busy="seeking === -1"
                :title="t('mining.leeches.prevWord') + ' (↑)'" :aria-label="t('mining.leeches.prevWord')" @click="prevWord">
                <UiBaseIcon :path="seeking === -1 ? mdiSync : mdiChevronLeft" :class="{ 'animate-spin': seeking === -1 }" size="17" />
              </button>
              <span class="px-1 text-xs tabular-nums text-ink-muted max-sm:text-[11px]">
                {{ t('mining.leeches.position', { n: Math.min(currentIndex + 1, sessionItems.length), total: formatNumber(sessionItems.length) }) }}
              </span>
              <button type="button" class="nd-btn-ghost nd-btn-icon" data-testid="leech-skip-btn" :disabled="locked || isFeedEnd" :aria-busy="seeking === 1"
                :title="t('mining.leeches.nextWord') + ' (↓)'" :aria-label="t('mining.leeches.nextWord')" @click="skipWord">
                <UiBaseIcon :path="seeking === 1 ? mdiSync : mdiChevronRight" :class="{ 'animate-spin': seeking === 1 }" size="17" />
              </button>
            </div>
            <NuxtLink v-if="showRescueUpsell" :to="localePath('/plus')" class="nd-btn-accent max-sm:flex-1 max-sm:justify-center"
              data-testid="rescue-plus" @click="onRescuePlusClick">
              {{ t('plusLimit.seePlus') }}
            </NuxtLink>
            <button
              v-else
              type="button"
              class="nd-btn-accent relative max-sm:flex-1 max-sm:justify-center"
              :disabled="locked || !canRescue"
              :title="`${t('mining.leeches.rescue')} (Enter)`"
              data-testid="leech-update-anki-btn"
              @click="applyAnkiUpdate"
            >
              <span :class="{ invisible: updatingAnki }">{{ t('mining.leeches.rescue') }}</span>
              <span v-if="updatingAnki" class="absolute inset-0 grid place-items-center">
                <UiBaseIcon :path="mdiSync" size="15" class="animate-spin" />
                <span class="sr-only">{{ t('mining.leeches.updatingAnki') }}</span>
              </span>
            </button>
          </div>
        </footer>
      </article>
    </CommonBaseModal>
  </div>
</template>

<style scoped>
/* The answer to "did rescuing help?", above the rescued cards. */
.rescue-impact {
  margin: 0;
  font-size: 0.9375rem;
  line-height: 1.5;
}
@container (max-width: 38rem) {
  .health-tabs {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .health-tabs > button {
    white-space: normal;
    min-width: 0;
    overflow-wrap: anywhere;
  }
}
.leech-panel {
  background: var(--card-background);
  border-radius: 0.875rem;
  border: 1px solid color-mix(in srgb, var(--ink) 9%, transparent);
}

@media (min-width: 48rem) and (max-height: 53rem) {
  .rescue-editor .rescue-side.nd-settings-group { padding-block: 0.75rem; }
  .rescue-editor footer { padding-block: 0.625rem; }
  .rescue-editor .rescue-body { gap: 0.875rem; padding-bottom: 0.875rem; }
}
.rescue-side {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.rescue-heading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--ink);
}
.rescue-current {
  flex: none;
  overflow-wrap: anywhere;
}
.leech-thumb {
  aspect-ratio: 16 / 9;
}
.suggestion-picker {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
/* The whole body is one scroll area; the list controls stay in view while the candidates scroll under them. */
.suggestion-controls {
  position: sticky;
  top: 0;
  z-index: 20; /* above the candidates' screenshots (z-10) */
  margin-inline: -0.25rem;
  padding: 0.5rem 0.25rem;
  background: var(--background);
}
/* Radio-style choice in each candidate's top corner: an empty ring, filled with the brand colour when chosen. */
/* Undo is an nd-btn-ghost that may truncate the word it undoes. */
.rescue-undo {
  min-width: 0;
  max-width: 100%;
  margin-inline-start: -0.5rem;
}
/* A skipped part fades on the chosen sentence, so the card shows what it will take. */
.skip-image :deep(.segment-choice[data-selected="true"] .segment-visual),
.skip-sentence :deep(.segment-choice[data-selected="true"] [data-testid="segment-japanese-text"]) {
  opacity: 0.35;
  transition: opacity 0.15s ease;
}
.rescue-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 1rem;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.rescue-options-label {
  /* A floated legend joins the fieldset's flex row instead of sitting on its border. */
  float: inline-start;
  padding: 0;
  font-size: 0.8125rem;
  color: var(--ink-muted);
}
.rescue-group {
  margin: 0;
  padding: 0;
  border: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 1rem;
  min-width: 0;
}
.rescue-group + .rescue-group {
  padding-inline-start: 1rem;
  border-inline-start: 1px solid var(--line-subtle);
}
/* The view switch matches the 36px header controls beside it. */
.rescue-view > button { min-height: 1.875rem; }
.rescue-check {
  display: inline-flex;
  align-items: center;
  gap: 0.4375rem;
  min-height: 2rem;
  font-size: 0.875rem;
  color: var(--ink);
  cursor: pointer;
}
.rescue-check input {
  width: 1rem;
  height: 1rem;
  accent-color: rgb(var(--c-brand-solid));
  cursor: pointer;
}
.rescue-check:has(input:disabled) { opacity: 0.5; cursor: default; }
.leech-frame {
  position: relative;
  aspect-ratio: 16 / 9;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 0.5rem;
  background: var(--surface-lift);
}

@media (max-width: 39.99rem) {
  .rescue-words li { padding-inline: 0.4375rem; }
}
</style>
