<script setup lang="ts">
import CardHealthText from './CardHealthText.vue';
import RescueProgress from './RescueProgress.vue';
import { mdiChevronLeft, mdiChevronRight, mdiClose, mdiImageOffOutline, mdiMagnify, mdiVolumeOff, mdiMusicNoteOff, mdiTextBoxRemoveOutline, mdiAlphabeticalOff, mdiBookAlertOutline, mdiFileAlertOutline, mdiContentDuplicate, mdiUndoVariant, mdiHistory, mdiCardsOutline, mdiSortAscending, mdiSortDescending, mdiClockOutline, mdiAlertCircleOutline } from '@mdi/js';
import { rescueState, readLeechMetadata, type LeechMetadata } from '~/utils/leechMetadata';
import { ankiStore } from '~/stores/anki';
import { sentenceKey, type Availability, type Check, type HealthRow, type createHealthCache } from '~/utils/cardHealth';
import { originalCardKey } from '~/utils/cardHealthSync';
import AnkiCardPreview from './AnkiCardPreview.vue';
import { renderedDesign, readCardDesign, escapeCardText } from '~/utils/ankiCardPreview';

const props = defineProps<{
  initialNote?: string;
  availabilityOf?: (row: HealthRow) => Availability;
  offline?: boolean; preferenceKey?: string;
  cache: ReturnType<typeof createHealthCache>;
  rows: HealthRow[]; selectedIssue?: Check | null; model: string;
  progressFilter?: string | null; view?: string; undoDisabled?: boolean; indexing?: boolean;
}>();
const emit = defineEmits<{
  filterIssue: [issue: Check];
  sequence: [ids: number[]];
  rescue: [row: HealthRow]; page: [ids: number[]]; open: [id: number]; review: [wordId: number, sequence: number[]];
  undo: [id: number]; visible: [ids: number[], recent: boolean, historyIds: number[]]; stop: [];
}>();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const anki = ankiStore();
const search = ref(props.initialNote ?? '');
const page = ref(0);
const size = 20;
const selected = ref<HealthRow | null>(null);
// The page keeps each note's original card; the panel offers it back, asking once before it writes.
const originals = inject(originalCardKey, null);
const confirmingRestore = ref(false);
// A rescued card's panel has two views: the card as Anki shows it, and how the rescue is going.
const panelTab = ref<'preview' | 'progress'>('preview');
watch(selected, () => { confirmingRestore.value = false; panelTab.value = 'preview'; });
const canRestore = computed(() => !props.offline && !!selected.value && !!originals?.ids.value.has(selected.value.id));
async function restoreSelected() {
  const row = selected.value;
  if (!row || !originals) return;
  stop();
  if (await originals.restore(row.id)) selected.value = null;
  else confirmingRestore.value = false;
}
const deck = ref('');
const order = ref('urgent');
const orderOptions = computed(() => [
  { value: 'urgent', label: t('mining.leeches.urgent'), icon: mdiAlertCircleOutline },
  { value: 'most', label: t('mining.leeches.most'), icon: mdiSortDescending },
  { value: 'least', label: t('mining.leeches.least'), icon: mdiSortAscending },
  { value: 'recent', label: t('mining.leeches.recent'), icon: mdiClockOutline },
]);

watch(() => props.preferenceKey, key => {
  if (!key || !import.meta.client) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    order.value = ['most', 'least', 'recent'].includes(saved?.order) ? saved.order : 'urgent';
    deck.value = typeof saved?.deck === 'string' ? saved.deck : '';
  } catch { /* Invalid preferences use defaults. */ }
}, { immediate: true });
watch([deck, order], () => {
  if (!props.preferenceKey) return;
  try {
    sessionStorage.setItem(props.preferenceKey, JSON.stringify({ deck: deck.value, order: order.value }));
  } catch { /* Storage is optional. */ }
});
const queue = computed(() => props.view === 'leeches' || props.view === 'risk');
// Non-queue notes have card IDs but no deck metadata. Resolve the names
// without fetching rendered cards or review logs for the entire collection.
const deckNames = shallowRef(new Map<number, string>());
const missingDecks = computed(() => props.rows.flatMap(row => row.review?.decks?.length ? [] : row.cards ?? []));
watch([() => missingDecks.value.join(','), () => props.indexing, () => props.cache], async (_, __, cleanup) => {
  if (props.offline || props.indexing || !missingDecks.value.length) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const cards = missingDecks.value;
  const names = new Map<number, string>();
  try {
    for (let i = 0; i < cards.length; i += 2000) {
      const response = await anki.executeAction('getDecks', { cards: cards.slice(i, i + 2000) },
        { silent: true, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
      if (controller.signal.aborted || !response?.result || Array.isArray(response.result)) return;
      for (const [name, ids] of Object.entries(response.result)) {
        if (Array.isArray(ids)) for (const id of ids) names.set(id, name);
      }
    }
    deckNames.value = names;
  } catch { /* Deck filtering is optional on older AnkiConnect versions. */ }
}, { immediate: true });
function decksFor(row: HealthRow) {
  if (row.review?.decks?.length) return row.review.decks;
  return [...new Set(row.cards?.flatMap(id => deckNames.value.get(id) ?? []) ?? [])];
}
const decks = computed(() => [...new Set(props.rows.flatMap(decksFor))].sort());
const relativeTime = computed(() => new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto' }));
function date(timestamp?: number | null) {
  if (!timestamp) return '';
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return relativeTime.value
    .format((day(new Date(timestamp)) - day(new Date())) / 86400000, 'day');
}
// Sort only when the source or order changes, not for each keystroke.
const ordered = computed(() => {
  return props.rows.slice().sort((a, b) => {
    const x = a.review;
    const y = b.review;
    if (props.view === 'rescued') return (y?.updatedAt ?? 0) - (x?.updatedAt ?? 0);
    if (!queue.value && !!x !== !!y) return x ? -1 : 1;
    if (!x || !y) return 0;
    if (order.value === 'recent') return (y.lastLapse ?? 0) - (x.lastLapse ?? 0);
    if (order.value === 'urgent' && x.urgency !== y.urgency) return (x.urgency ?? 3) - (y.urgency ?? 3);
    return ((x.lapses ?? 0) - (y.lapses ?? 0)) * (order.value === 'least' ? 1 : -1);
  });
});
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  const phrase = sentenceKey(query);
  if (!query && !deck.value && !props.progressFilter) return ordered.value;
  return ordered.value.filter(row => {
    if (props.progressFilter && rescueState(row.review?.followUp) !== props.progressFilter) return false;
    if (deck.value && !decksFor(row).includes(deck.value)) return false;
    return !query || (!!phrase && sentenceKey(row.sentence.toLowerCase()).includes(phrase)) || [row.word, row.reading, row.sentence, row.review?.gloss ?? '', String(row.id)].some(s => s.toLowerCase().includes(query));
  });
});
const visible = computed(() => filtered.value.slice(page.value * size, (page.value + 1) * size));
// Queue notes have review data from the live scan. Read the rest a page at a
// time, keeping review logs out of the full collection scan.
const history = shallowRef<Record<number, LeechMetadata>>({});
const missingIds = computed(() => visible.value.filter(row =>
  row.id > 0 && row.review?.lapses == null && !row.summaryOnly && !row.review?.updatedAt).map(row => row.id));
watch([() => missingIds.value.join(','), () => props.cache], async (_, __, cleanup) => {
  const cache = props.cache.history;
  const cached: Record<number, LeechMetadata> = {};
  const ids: number[] = [];
  for (const id of missingIds.value) {
    const entry = cache.get(id);
    if (entry && !entry.followUp) cached[id] = entry;
    else ids.push(id);
  }
  history.value = cached;
  if (props.offline || !ids.length) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
  try {
    const known = new Map(visible.value.map(row => [row.id, row.cards]));
    const cardIds = ids.every(id => known.get(id)?.length) ? ids.flatMap(id => known.get(id)!) : undefined;
    const data = await readLeechMetadata(ids, (action, params, options) =>
      anki.executeAction(action, params, { ...options, signal }), undefined, { cardIds });
    if (signal.aborted) return;
    for (const id of ids) {
      const entry = data[id];
      if (entry) cache.set(id, entry);
    }
    while (cache.size > 200) cache.delete(cache.keys().next().value!);
    history.value = { ...cached, ...data };
  } catch { /* Offline or unsupported review history stays unknown. */ }
}, { immediate: true });
function mainIssue(row: HealthRow) {
  return row.issues.find(issue => issue.key === props.selectedIssue) ?? row.issues[0];
}
function issueSummary(row: HealthRow) {
  return [statusLabel(row), ...row.issues.map(issue => t('cardHealth.' + issue.key) + (issue.key === 'difficult' ? ' · ' + issue.detail : ''))].filter(Boolean).join(' · ');
}
// Anki shows the card this week: the same rule as the row's Due badge.
function dueSoon(row: HealthRow) {
  return row.review?.urgency === 0 || row.review?.urgency === 1;
}
function statusLabel(row: HealthRow) {
  if (row.review?.status === 'leeches') return t('vocabulary.wordsTable.leechBadge');
  if (row.review?.status === 'risk') return t('mining.leeches.frequentLapses');
  return '';
}
const selectedProgress = computed(() => {
  const row = selected.value;
  if (!row?.review?.updatedAt) return;
  const data = props.rows.find(entry => entry.id === row.id)?.review?.followUp;
  return data?.since === row.review.updatedAt ? data : undefined;
});
/** Passed reviews before the rescue against after it, with a tone only once both sides have 3 reviews. */
function outcomeTone(state: string) {
  return state === 'attention' ? 'is-warn' : state === 'improving' || state === 'recovered' ? 'is-good' : '';
}
function beforeAfter(data: LeechMetadata['followUp']) {
  if (!data?.total || !data.before.length) return null;
  const before = data.before.filter(Boolean).length;
  const ready = data.total >= 3 && data.before.length >= 3;
  const change = data.passed / data.total - before / data.before.length;
  return {
    text: `${before}/${data.before.length} → ${data.passed}/${data.total}`,
    tone: !ready ? '' : change > 0 ? 'is-good' : change < 0 ? 'is-warn' : '',
  };
}
const tableRows = computed(() => visible.value.map(row => ({
  row, followUp: row.review?.followUp, state: rescueState(row.review?.followUp), waiting: props.indexing && row.summaryOnly,
  lapses: row.review?.lapses ?? history.value[row.id]?.lapses,
  lastLapse: row.review?.lastLapse ?? history.value[row.id]?.lastLapse,
  change: beforeAfter(row.review?.followUp),
  when: lastFailed(row, row.review?.lastLapse ?? history.value[row.id]?.lastLapse),
})));
// When the card was last failed, shown as a plain timestamp beside the actions.
function lastFailed(row: (typeof props.rows)[number], lastLapse?: number | null) {
  if (props.view === 'issues' || props.view === 'rescued') return null;
  if (lastLapse) {
    return { id: 'row-last', text: t('cardHealth.lastLapseAgo', { when: date(lastLapse) }), title: new Date(lastLapse).toLocaleString(locale.value) };
  }
  if (row.review?.urgency === 0 || row.review?.urgency === 2) return { id: 'row-failed', text: t('cardHealth.failedRecently'), title: undefined };
  return null;
}
watch([search, () => props.progressFilter, () => props.selectedIssue, deck, order], () => { page.value = 0; });
watch([search, () => props.progressFilter, () => props.selectedIssue, deck, order, page], () => emit('stop'));
watch([decks, () => props.indexing], ([names, scanning]) => {
  if (!scanning && !names.includes(deck.value)) deck.value = '';
}, { immediate: true });
watch(() => filtered.value.length, n => { page.value = Math.min(page.value, Math.max(0, Math.ceil(n / size) - 1)); });
function reviewIds(rows: HealthRow[]) {
  return rows.flatMap(row => row.review?.wordId != null && canReview(row) ? [row.review.wordId] : []);
}
// Keep deck, search and sort constraints when new suggestions arrive during a rescue.
watch(filtered, rows => emit('sequence', reviewIds(rows)));
function canReview(row: HealthRow) {
  return row.review?.wordId != null && row.review.status !== 'rescued' &&
    (!props.availabilityOf || props.availabilityOf(row) === 'ready');
}
function canReplace(row: HealthRow) {
  if (props.availabilityOf) {
    return row.id > 0 && !!row.word && row.review?.wordId == null && props.availabilityOf(row) === 'ready';
  }
  return row.id > 0 && !!row.word && (row.review?.status === 'rescued' ||
    (!row.review && row.issues.some(issue => issue.key === 'difficult')));
}
function activate(row: HealthRow) {
  stop();
  emit('stop');
  if (!props.offline && row.review?.wordId != null && canReview(row)) {
    emit('review', row.review.wordId, reviewIds(filtered.value));
  } else selected.value = row;
}
watch([visible, order], ([rows, sort]) => {
  const historyIds = rows.filter(row => row.review?.status === 'rescued').map(row => row.id);
  emit('page', rows.map(row => row.id));
  emit('visible', reviewIds(rows), sort === 'recent', historyIds);
}, { immediate: true });

const images = shallowRef(new Map<string, string>());
const pendingImages = shallowRef(new Set<string>());
const playing = ref('');
const failed = ref('');
let player: HTMLAudioElement | undefined;
let playback = 0;
function stop() {
  playback++;
  player?.pause();
  player = undefined;
  playing.value = '';
}
async function play(file: string) {
  emit('stop');
  const wasPlaying = playing.value === file;
  stop();
  failed.value = '';
  if (wasPlaying) return;
  const token = playback;
  playing.value = file;
  try {
    const url = await anki.retrieveMediaDataUrl(file, AbortSignal.timeout(8000));
    if (token !== playback) return;
    if (!url) throw new Error('Missing audio');
    player = new Audio(url);
    player.onended = () => { if (token === playback) stop(); };
    await player.play();
  } catch {
    if (token === playback) { failed.value = file; stop(); }
  }
}
// Enriching a gloss must not interrupt playback or reload thumbnails.
const pageFiles = computed(() => JSON.stringify(visible.value.map(row => [row.id, row.image])));
watch(pageFiles, () => {
  stop();
  failed.value = '';
});
// A rescue starts a scan that floods AnkiConnect, and thumbnail reads time out meanwhile. Each time a
// scan ends, read again the ones that failed, so a fresh rescue never keeps a missing picture.
const imageRetry = ref(0);
watch(() => props.indexing, (busy, was) => {
  if (!busy && was && visible.value.some(row => row.image && !images.value.has(row.image))) imageRetry.value++;
});
watch([pageFiles, () => props.cache, imageRetry], async (_, __, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const cache = props.cache;
  const files = new Set(visible.value.map(row => row.image));
  const loaded = new Map<string, string>();
  const pending: string[] = [];
  const retried = new Map<string, number>();
  for (const file of files) {
    if (!file) continue;
    const url = cache.image(file);
    if (url) loaded.set(file, url);
    else pending.push(file);
  }
  images.value = loaded;
  pendingImages.value = new Set(pending);
  async function loadNext() {
    while (!controller.signal.aborted) {
      const file = pending.shift();
      if (!file) return;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const url = await anki.retrieveMediaDataUrl(file, signal).catch(() => null);
      if (controller.signal.aborted) return;
      // AnkiConnect refuses or delays connections while a scan floods it: try twice more after a pause.
      const tries = retried.get(file) ?? 0;
      if (!url && tries < 2) {
        retried.set(file, tries + 1);
        pending.push(file);
        await new Promise(resolve => setTimeout(resolve, 1500));
        continue;
      }
      const remaining = new Set(pendingImages.value);
      remaining.delete(file);
      pendingImages.value = remaining;
      if (url && !signal.aborted) {
        cache.remember(file, url);
        loaded.set(file, url);
        images.value = new Map(loaded);
      }
    }
  }
  // Limit concurrent reads so audio and opening a note stay responsive.
  await Promise.all([loadNext(), loadNext(), loadNext()]);
}, { immediate: true });

onBeforeUnmount(stop);
const sounds = ['wordAudio', 'sentenceAudio'] as const;
// Cleanup badges tell problems apart by icon; colour stays for urgency.
const issueIcons: Record<string, string> = {
  image: mdiImageOffOutline, wordAudio: mdiVolumeOff, sentenceAudio: mdiMusicNoteOff, sentence: mdiTextBoxRemoveOutline,
  word: mdiAlphabeticalOff, difficult: mdiBookAlertOutline, missing: mdiFileAlertOutline, duplicates: mdiContentDuplicate,
};
const soundLabel = (key: typeof sounds[number]) => key === 'wordAudio'
  ? t('searchpage.main.buttons.wordaudio') : t('accountSettings.anki.sentenceAudio');

const design = shallowRef<ReturnType<typeof readCardDesign>>(null);
const values = shallowRef<Map<string, string> | null>(null);
const previewModel = ref('');
const previewAudio = shallowRef<Partial<Record<typeof sounds[number], string>>>({});
const loading = ref(false);
const back = ref(true);
const ordinal = ref(0);
watch(selected, async (row, _, cleanup) => {
  stop();
  values.value = null;
  design.value = null;
  previewModel.value = '';
  previewAudio.value = row ?? {};
  if (!row || props.offline) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
  loading.value = true;
  ordinal.value = 0;
  back.value = true;
  try {
    // The review queue also contains notes from models other than the export profile.
    const snapshot = await anki.getNoteSnapshot(row.id, signal, true);
    if (signal.aborted || snapshot?.noteId !== row.id) return;
    previewModel.value = snapshot.modelName;
    const audio = { wordAudio: row.wordAudio, sentenceAudio: row.sentenceAudio };
    for (const [field, value] of Object.entries(snapshot.fields)) {
      const file = value.match(/\[sound:([^\]/\\:]+)\]/i)?.[1];
      if (!file) continue;
      if (/sentence|example|例文/i.test(field)) audio.sentenceAudio ??= file;
      else if (/word|vocab|expression|単語/i.test(field)) audio.wordAudio ??= file;
    }
    previewAudio.value = audio;
    const actions = ['modelTemplates', 'modelStyling'].map(action => ({
      action, version: 6, params: { modelName: snapshot.modelName },
    }));
    const response = await anki.executeAction('multi', { actions }, { silent: true, signal }).catch(() => null);
    if (controller.signal.aborted) return;
    const model = readCardDesign(response);
    if (snapshot.renderedCards?.length) {
      design.value = renderedDesign(snapshot.renderedCards, model);
      values.value = new Map();
      return;
    }
    design.value = model;
    const data = new Map(Object.entries(snapshot.fields));
    data.set('Type', escapeCardText(snapshot.modelName));
    data.set('Tags', escapeCardText(snapshot.tags.join(' ')));
    values.value = data;
  } catch {
    // The scanned summary remains available when Anki has closed.
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
});
const preview = computed(() => design.value?.cards[ordinal.value]);
</script>

<template>
  <section class="space-y-3">
    <div class="flex flex-wrap items-center gap-2">
      <slot name="summary" />
      <div class="relative min-w-0 flex-1 basis-48 max-lg:basis-full">
        <UiBaseIcon :path="mdiMagnify" size="16" w="w-4" h="h-4" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
        <input v-model="search" type="search" class="nd-input !h-9 !rounded-full !ps-9 w-full" :placeholder="t('cardHealth.search')" :aria-label="t('cardHealth.search')" />
      </div>
      <!-- Deck and order use the /search Sort control (UiSelectMenu). -->
      <slot name="filters" />
      <UiSelectMenu v-if="decks.length" v-model="deck" test-id="deck-filter" align="end" class="sm:max-w-56"
        :icon="mdiCardsOutline" :label="t('mining.leeches.deck')"
        :options="[{ value: '', label: t('mining.leeches.allDecks') }, ...decks.map(name => ({ value: name, label: name }))]" />
      <UiSelectMenu v-if="queue || view === 'attention' || view === 'due'" v-model="order" test-id="order-filter" align="end"
        :icon="mdiSortDescending" :label="t('mining.leeches.order')" :options="orderOptions" />
    </div>
    <p v-if="failed" role="status" class="text-sm text-ink-muted">{{ t('accountSettings.anki.noRecording') }}</p>
    <ul class="health-list nd-settings-group divide-y divide-line-subtle" :class="{ 'is-offline': offline }" data-testid="leeches-list"
      :aria-label="t('mining.leeches.listTitle', { n: filtered.length })">
      <!-- biome-ignore lint/a11y/useKeyWithClickEvents: a larger pointer target; each row's buttons are the keyboard path -->
      <li v-for="{ row, waiting, lapses, lastLapse, followUp, state, change, when } in tableRows" :key="row.id" :aria-busy="waiting || undefined"
        class="health-row" :class="{ 'is-active': selected?.id === row.id }" :data-note="row.id" :data-lapses="lapses ?? ''"
        :data-testid="row.review?.wordId != null ? 'leech-row-' + row.review.wordId : undefined" @click="activate(row)">
        <!-- Thumbnail: opens the card preview. Each sound plays from a button left of its text. -->
        <!-- Without Anki there is nothing to show or play: the row is the word alone. -->
        <div class="health-lead">
          <div v-if="waiting || (!offline && !row.summaryOnly) || (row.image && images.has(row.image))" class="health-thumb">
            <span v-if="waiting" class="health-placeholder size-full" aria-hidden="true" />
            <button v-else-if="!offline && !row.summaryOnly" type="button" data-testid="row-preview"
              class="group grid size-full cursor-pointer place-items-center text-ink-faint"
              :title="t('accountSettings.anki.preview')" :aria-label="t('accountSettings.anki.preview') + ' ' + row.word"
              @click.stop="selected = row; $emit('stop')">
              <img v-if="row.image && images.has(row.image)" :src="images.get(row.image)" class="size-full object-cover" alt="" />
              <span v-else-if="row.image && pendingImages.has(row.image)" class="health-placeholder size-full" aria-hidden="true" />
              <UiBaseIcon v-else :path="mdiImageOffOutline" size="20" />
            </button>
            <UiBaseIcon v-else :path="mdiImageOffOutline" size="20" class="text-ink-faint" />
          </div>
          <!-- Narrow rows: the timestamp sits under the thumbnail so the sentence keeps its width. -->
          <span v-if="when && !waiting" class="row-when is-under" :title="when.title" aria-hidden="true">{{ when.text }}</span>
        </div>
        <!-- What the card is: word first, its sentence as muted context, badges for why it is listed. -->
        <div class="min-w-0 flex-1 space-y-1.5 self-center" data-testid="row-meta">
          <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-testid="row-word">
            <UiAudioButton v-if="!offline && !waiting && row.wordAudio" size="sm" data-testid="sound-wordAudio" :playing="playing === row.wordAudio" :aria-pressed="playing === row.wordAudio"
              :title="soundLabel('wordAudio')" :aria-label="soundLabel('wordAudio') + ' ' + row.word" @click.stop="play(row.wordAudio)" />
            <strong :title="[row.review?.gloss, decksFor(row).join(', ')].filter(Boolean).join(' · ')" lang="ja"
              class="break-words text-xl font-semibold leading-snug">{{ row.word || '#' + row.id }}</strong>
            <span v-if="row.reading && row.reading !== row.word" class="text-sm text-ink-muted" lang="ja">{{ row.reading }}</span>
            <!-- Beside the word, every problem: status, whether Anki shows it soon, how a rescue went, what Cleanup found. -->
            <div v-if="!waiting" class="flex min-w-0 flex-wrap items-center gap-1">
              <template v-if="view === 'rescued'">
                <span v-if="row.review?.updatedAt" data-testid="rescue-outcome" class="health-badge" :class="outcomeTone(state)">
                  {{ t('cardHealth.' + state) }}<template v-if="followUp?.latestFailed"> · {{ t('cardHealth.again') }}</template>
                </span>
              </template>
              <template v-else-if="view !== 'issues'">
                <span v-if="statusLabel(row)" data-testid="row-status" class="health-badge is-warn">
                  {{ statusLabel(row) }}<span v-if="lapses != null" class="font-normal tabular-nums">· {{ t('cardHealth.lapsesShort', { n: lapses }, lapses) }}</span>
                </span>
                <span v-if="dueSoon(row)" data-testid="row-due" class="health-badge is-due">{{ t('cardHealth.dueSoon') }}</span>
                <span v-if="row.review?.updatedAt" data-testid="rescue-outcome" class="health-badge" :class="outcomeTone(state)">
                  {{ t('cardHealth.' + state) }}
                </span>
              </template>
              <button v-if="view === 'difficult'" type="button" lang="ja" class="health-badge is-issue min-w-0 max-w-full cursor-pointer hover:text-ink"
                :title="row.issues.find(issue => issue.key === 'difficult')?.detail" @click.stop="selected = row; $emit('stop')">
                <UiBaseIcon :path="mdiBookAlertOutline" size="13" w="w-3.5" h="h-3.5" class="shrink-0" />
                <span class="truncate">{{ row.issues.find(issue => issue.key === 'difficult')?.detail }}</span>
              </button>
              <button v-else-if="row.issues.length && view !== 'rescued'" type="button" data-testid="status-details"
                class="health-badge is-issue min-w-0 cursor-pointer hover:text-ink"
                :aria-label="issueSummary(row)" :title="issueSummary(row)" @click.stop="selected = row; $emit('stop')">
                <UiBaseIcon v-if="issueIcons[mainIssue(row)?.key ?? '']" :path="issueIcons[mainIssue(row)?.key ?? '']" size="13" w="w-3.5" h="h-3.5" class="shrink-0" />
                <span class="truncate">{{ t('cardHealth.' + mainIssue(row)?.key) }}</span>
                <span v-if="row.issues.length > 1" class="tabular-nums">+{{ row.issues.length - 1 }}</span>
              </button>
            </div>
          </div>
          <span v-if="waiting" class="health-placeholder block h-3 w-2/3 rounded" aria-hidden="true" />
          <div v-else-if="!row.summaryOnly && row.sentence" class="flex min-w-0 items-center gap-2">
            <UiAudioButton v-if="!offline && row.sentenceAudio" size="sm" data-testid="sound-sentenceAudio" :playing="playing === row.sentenceAudio" :aria-pressed="playing === row.sentenceAudio"
              :title="soundLabel('sentenceAudio')" :aria-label="soundLabel('sentenceAudio') + ' ' + row.word" @click.stop="play(row.sentenceAudio)" />
            <p data-testid="row-sentence" lang="ja" class="line-clamp-1 min-w-0 break-all text-sm text-ink-muted">
              <CardHealthText :text="row.sentence" :target="row.sentenceTarget || row.word" plain />
            </p>
          </div>
          <!-- The row's footer: plain facts only, never a problem. -->
          <div v-if="!waiting && view === 'rescued'" class="health-facts" data-testid="row-facts">
            <span data-testid="row-rescued" class="health-badge">{{ t('mining.leeches.rescued') }} {{ date(row.review?.updatedAt) || '—' }}</span>
            <span v-if="change" data-testid="row-passed" class="health-badge tabular-nums"
              :title="t('cardHealth.beforeAfter')" :aria-label="t('cardHealth.beforeAfter') + ' ' + change.text">{{ change.text }}</span>
            <span v-else-if="followUp?.total" data-testid="row-passed" class="health-badge tabular-nums">{{ t('cardHealth.passed', { passed: followUp.passed, total: followUp.total }) }}</span>
          </div>
        </div>
        <!-- When the card was last failed: a plain timestamp beside the actions, like a mail list. -->
        <div class="row-side">
          <template v-if="!waiting && view !== 'issues' && view !== 'rescued'">
            <span v-if="indexing && lapses && !lastLapse" class="health-placeholder h-4 w-20 rounded" aria-hidden="true" />
            <span v-else-if="when" :data-testid="when.id" class="row-when" :title="when.title">{{ when.text }}</span>
          </template>
          <div v-if="!offline" class="flex shrink-0 items-center gap-1.5" data-testid="row-actions">
            <button v-if="row.review?.canUndo" data-testid="undo-rescue" type="button" class="nd-btn !size-8 !px-0"
              :disabled="undoDisabled" :title="t('mining.leeches.revertInAnki')"
              :aria-label="t('mining.leeches.revertInAnki') + ' ' + row.word" @click.stop="$emit('undo', row.id)">
              <UiBaseIcon :path="mdiUndoVariant" size="16" />
            </button>
            <button v-if="canReplace(row)" type="button" class="row-primary nd-btn !h-8 !px-3 !text-xs" data-testid="rescue-again" :disabled="undoDisabled"
              :title="t(row.review ? 'cardHealth.againAction' : 'cardHealth.replaceExample')"
              :aria-label="t(row.review ? 'cardHealth.againAction' : 'cardHealth.replaceExample') + ' ' + row.word"
              @click.stop="stop(); $emit('stop'); $emit('rescue', row)">
              <span class="action-label">{{ t(row.review ? 'cardHealth.againAction' : 'cardHealth.rescueAction') }}</span>
              <UiBaseIcon :path="mdiChevronRight" size="15" />
            </button>
            <button v-else-if="canReview(row)" type="button" class="row-primary nd-btn !h-8 !px-3 !text-xs"
              :aria-label="t('cardHealth.rescueAction') + ' ' + row.word">
              <span class="action-label">{{ t('cardHealth.rescueAction') }}</span><UiBaseIcon :path="mdiChevronRight" size="15" />
            </button>
            <button v-else type="button" class="row-primary nd-btn !h-8 !px-3 !text-xs" :aria-label="t('accountSettings.anki.preview') + ' ' + row.word">
              <span class="action-label">{{ t('accountSettings.anki.preview') }}</span><UiBaseIcon :path="mdiChevronRight" size="15" />
            </button>
          </div>
        </div>
      </li>
      <li v-if="!visible.length" class="px-4 py-6 text-center text-sm text-ink-muted">{{ t('mining.leeches.none') }}</li>
    </ul>
    <div v-if="filtered.length > size" class="flex items-center justify-end gap-2">
      <button type="button" class="nd-btn !size-8 !px-0" :aria-label="t('mining.leeches.prevWord')" :disabled="!page" @click="page--"><UiBaseIcon :path="mdiChevronLeft" size="15" /></button>
      <span class="text-sm tabular-nums">{{ page + 1 }} / {{ Math.ceil(filtered.length / size) }}</span>
      <button type="button" class="nd-btn !size-8 !px-0" :aria-label="t('mining.leeches.next')" :disabled="(page + 1) * size >= filtered.length" @click="page++"><UiBaseIcon :path="mdiChevronRight" size="15" /></button>
    </div>
    <CommonBaseModal :open="!!selected" transition="nd-drawer" :label="t('accountSettings.anki.preview')"
      overlay-class="items-stretch justify-end bg-fixed-scrim/60"
      panel-class="flex h-full w-full max-w-[36rem] flex-col border-s border-line-subtle bg-background"
      @close="selected = null">
      <article v-if="selected" class="flex min-h-0 flex-1 flex-col" data-testid="health-preview">
        <!-- Who the card is: the word, its reading and meaning, where it lives in Anki, and the badges of its row. -->
        <header class="shrink-0 space-y-3 border-b border-line-subtle px-5 pb-4 pt-5">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 space-y-1">
              <div class="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
                <h2 lang="ja" class="break-words text-2xl font-semibold tracking-tight">{{ selected.word || '#' + selected.id }}</h2>
                <span v-if="selected.reading && selected.reading !== selected.word" lang="ja" class="text-base text-ink-muted">{{ selected.reading }}</span>
                <span v-if="selected.review?.gloss" class="text-base text-ink-muted">{{ selected.review.gloss }}</span>
              </div>
              <p v-if="previewModel || decksFor(selected).length" class="truncate text-xs text-ink-faint"
                :title="[previewModel, decksFor(selected).join(', ')].filter(Boolean).join(' · ')">
                {{ [previewModel, decksFor(selected).join(', ')].filter(Boolean).join(' · ') }}
              </p>
            </div>
            <button type="button" class="nd-btn-ghost nd-btn-icon -me-2 shrink-0" :aria-label="t('adminLayout.close')" @click="selected = null"><UiBaseIcon :path="mdiClose" size="19" /></button>
          </div>
          <ul v-if="statusLabel(selected) || selected.issues.length || dueSoon(selected)" class="flex flex-wrap gap-1" data-testid="all-statuses">
            <li v-if="statusLabel(selected)" class="health-badge is-warn">
              {{ statusLabel(selected) }}<span v-if="selected.review?.lapses != null" class="font-normal tabular-nums">· {{ t('cardHealth.lapsesShort', { n: selected.review.lapses }, selected.review.lapses) }}</span>
            </li>
            <li v-if="dueSoon(selected)" class="health-badge is-due">{{ t('cardHealth.dueSoon') }}</li>
            <li v-for="issue in selected.issues" :key="issue.key">
              <button type="button" class="health-badge is-issue max-w-full cursor-pointer hover:text-ink" :data-testid="'filter-issue-' + issue.key" @click="search = ''; emit('filterIssue', issue.key); selected = null">
              <UiBaseIcon v-if="issueIcons[issue.key]" :path="issueIcons[issue.key]!" size="13" w="w-3.5" h="h-3.5" class="shrink-0" />
              <span class="truncate">{{ t('cardHealth.' + issue.key) }}<template v-if="issue.key === 'difficult' && issue.detail"> · <span lang="ja">{{ issue.detail }}</span></template></span>
              </button>
            </li>
          </ul>
          <div v-if="selectedProgress" class="nd-settings-segments nd-settings-inset [&>button]:min-h-[1.875rem]" data-testid="panel-tabs">
            <button v-for="tab in (['preview', 'progress'] as const)" :key="tab" type="button" :data-testid="'panel-' + tab"
              :aria-pressed="panelTab === tab" @click="panelTab = tab">
              {{ tab === 'preview' ? t('accountSettings.anki.preview') : t('cardHealth.progressTab') }}
            </button>
          </div>
        </header>

        <div class="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 [scrollbar-width:thin]">
          <RescueProgress v-if="selectedProgress && panelTab === 'progress'" :data="selectedProgress" />
          <template v-else>
          <p v-if="loading" role="status" class="text-sm text-ink-muted">{{ t('accountSettings.anki.loadingTemplate') }}</p>
          <div v-else-if="preview && design && values" class="space-y-3">
            <UiSelectMenu v-if="design.cards.length > 1" v-model="ordinal" block :label="t('accountSettings.anki.preview')"
              :options="design.cards.map((card, index) => ({ value: index, label: card.name }))" />
            <!-- The card's own sounds sit in the preview's toolbar, beside the theme and full-screen buttons. -->
            <AnkiCardPreview v-model:back="back" :card="preview" :css="design.css" :values="values"
              :ordinal="(preview.rendered?.ord ?? ordinal) + 1" :images="images">
              <template v-if="!offline" #tools>
                <UiAudioButton v-for="key in sounds" :key="key" :data-testid="'preview-' + key" :disabled="!previewAudio[key]"
                  :playing="!!previewAudio[key] && playing === previewAudio[key]" :aria-pressed="!!previewAudio[key] && playing === previewAudio[key]"
                  :title="soundLabel(key)" :aria-label="soundLabel(key)" @click="previewAudio[key] && play(previewAudio[key])" />
              </template>
            </AnkiCardPreview>
          </div>
          <div v-else class="nd-settings-group space-y-3 p-4">
            <img v-if="selected.image && images.has(selected.image)" :src="images.get(selected.image)" alt="" class="max-h-60 rounded-lg object-contain" />
            <div class="flex items-center gap-2">
              <template v-if="!offline">
                <UiAudioButton v-for="key in sounds" v-show="previewAudio[key]" :key="key" :data-testid="'preview-' + key"
                  :playing="!!previewAudio[key] && playing === previewAudio[key]" :aria-pressed="!!previewAudio[key] && playing === previewAudio[key]"
                  :title="soundLabel(key)" :aria-label="soundLabel(key)" @click="previewAudio[key] && play(previewAudio[key])" />
              </template>
              <p lang="ja" class="min-w-0"><CardHealthText :text="selected.sentence" :target="selected.sentenceTarget || selected.word" plain /></p>
            </div>
            <p class="text-xs text-ink-muted">{{ t('accountSettings.anki.previewHint') }}</p>
          </div>
          <p v-if="failed" role="status" class="text-sm text-ink-muted">{{ t('accountSettings.anki.noRecording') }}</p>
          </template>
        </div>

        <!-- Always in reach: rescue first, then Anki, then a search for more examples. -->
        <footer v-if="confirmingRestore" class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line-subtle px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]" data-testid="restore-confirm">
          <p class="me-auto text-sm text-ink">{{ t('cardHealth.restoreConfirm') }}</p>
          <button type="button" class="nd-btn" :disabled="originals?.busy.value != null" @click="confirmingRestore = false">{{ t('common.cancel') }}</button>
          <button type="button" class="nd-btn-accent" data-testid="restore-original-confirm" :disabled="originals?.busy.value != null" @click="restoreSelected">
            {{ t('cardHealth.restoreOriginal') }}
          </button>
        </footer>
        <footer v-else class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line-subtle px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button v-if="!offline && canReplace(selected)" type="button" class="nd-btn-accent" data-testid="preview-rescue"
            @click="stop(); $emit('stop'); $emit('rescue', selected); selected = null">
            {{ t(selected.review ? 'cardHealth.againAction' : 'cardHealth.rescueAction') }}
          </button>
          <button v-if="!offline" type="button" :class="canReplace(selected) ? 'nd-btn' : 'nd-btn-accent'" @click="$emit('open', selected.id)">{{ t('mining.leeches.openInAnki') }}</button>
          <NuxtLink v-if="selected.word" :to="localePath('/search/' + encodeURIComponent(selected.word))" target="_blank" rel="noopener"
            :class="offline ? 'nd-btn' : 'nd-btn nd-btn-icon'" data-testid="preview-search" :title="t('mining.leeches.searchExamples')">
            <UiBaseIcon :path="mdiMagnify" size="18" />
            <!-- Without Anki it is the only action, so it keeps its words. -->
            <span :class="{ 'sr-only': !offline }">{{ t('mining.leeches.searchExamples') }}</span>
          </NuxtLink>
          <button v-if="canRestore" type="button" class="nd-btn-ghost ms-auto" data-testid="restore-original" @click="confirmingRestore = true">
            <UiBaseIcon :path="mdiHistory" size="17" />{{ t('cardHealth.restoreOriginal') }}
          </button>
        </footer>
      </article>
    </CommonBaseModal>
  </section>
</template>

<style scoped>
.health-placeholder { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.health-list { container-type: inline-size; }
.health-row {
  display: flex;
  align-items: flex-start;
  gap: 1rem;
  padding: 0.875rem 1rem;
  cursor: pointer;
}
.health-row:hover, .health-row.is-active { background: color-mix(in srgb, var(--ink) 3%, transparent); }
.health-thumb {
  position: relative;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 8rem;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 0.5rem;
  background: var(--surface-lift);
}
.row-side {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.75rem;
  align-self: center;
}
.row-when {
  font-size: 0.75rem;
  white-space: nowrap;
  color: var(--ink-muted);
}
.row-side:empty { display: none; }
/* Wide rows: the thumbnail is a direct flex item and the copy under it is hidden. */
.health-lead { display: contents; }
.row-when.is-under { display: none; }
@container (max-width: 40rem) {
  .health-row { gap: 0.75rem; padding-inline: 0.75rem; }
  .health-thumb { width: 5.5rem; }
  .action-label { display: none; }
  .health-lead { display: flex; flex-direction: column; flex-shrink: 0; gap: 0.375rem; width: 5.5rem; }
  .health-lead:empty { display: none; }
  .row-when.is-under { display: block; white-space: normal; line-height: 1.25; }
  .row-side .row-when { display: none; }
}
</style>
