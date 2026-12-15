<script setup lang="ts">
import CardHealthText from './CardHealthText.vue';
import RescueProgress from './RescueProgress.vue';
import { mdiChevronLeft, mdiChevronRight, mdiClose, mdiImageOffOutline, mdiMagnify, mdiVolumeOff, mdiMusicNoteOff, mdiTextBoxRemoveOutline, mdiAlphabeticalOff, mdiBookAlertOutline, mdiFileAlertOutline, mdiContentDuplicate, mdiPause, mdiPlay, mdiVolumeHigh, mdiUndoVariant, mdiCardsOutline, mdiSortAscending, mdiSortDescending, mdiClockOutline, mdiAlertCircleOutline } from '@mdi/js';
import { rescueState, readLeechMetadata, type LeechMetadata } from '~/utils/leechMetadata';
import { ankiStore } from '~/stores/anki';
import type { Check, HealthRow, createHealthCache } from '~/utils/cardHealth';
import AnkiCardPreview from './AnkiCardPreview.vue';
import { renderedDesign, readCardDesign, escapeCardText } from '~/utils/ankiCardPreview';

const props = defineProps<{
  initialNote?: string;
  offline?: boolean; preferenceKey?: string;
  cache: ReturnType<typeof createHealthCache>;
  rows: HealthRow[]; selectedIssue?: Check | null; model: string;
  progressFilter?: string | null; view?: string; undoDisabled?: boolean; indexing?: boolean;
}>();
const emit = defineEmits<{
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
  if (!query && !deck.value && !props.progressFilter) return ordered.value;
  return ordered.value.filter(row => {
    if (props.progressFilter && rescueState(row.review?.followUp) !== props.progressFilter) return false;
    if (deck.value && !decksFor(row).includes(deck.value)) return false;
    return !query || [row.word, row.reading, row.sentence, row.review?.gloss ?? '', String(row.id)].some(s => s.toLowerCase().includes(query));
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
  return state === 'attention' ? 'is-leech' : state === 'improving' || state === 'recovered' ? 'is-good' : '';
}
function beforeAfter(data: LeechMetadata['followUp']) {
  if (!data?.total || !data.before.length) return null;
  const before = data.before.filter(Boolean).length;
  const ready = data.total >= 3 && data.before.length >= 3;
  const change = data.passed / data.total - before / data.before.length;
  return {
    text: `${before}/${data.before.length} → ${data.passed}/${data.total}`,
    tone: !ready ? '' : change > 0 ? 'is-good' : change < 0 ? 'is-leech' : '',
  };
}
const tableRows = computed(() => visible.value.map(row => ({
  row, followUp: row.review?.followUp, state: rescueState(row.review?.followUp), waiting: props.indexing && row.summaryOnly,
  lapses: row.review?.lapses ?? history.value[row.id]?.lapses,
  lastLapse: row.review?.lastLapse ?? history.value[row.id]?.lastLapse,
  change: beforeAfter(row.review?.followUp),
})));
watch([search, () => props.progressFilter, () => props.selectedIssue, deck, order], () => { page.value = 0; });
watch([search, () => props.progressFilter, () => props.selectedIssue, deck, order, page], () => emit('stop'));
watch([decks, () => props.indexing], ([names, scanning]) => {
  if (!scanning && !names.includes(deck.value)) deck.value = '';
}, { immediate: true });
watch(() => filtered.value.length, n => { page.value = Math.min(page.value, Math.max(0, Math.ceil(n / size) - 1)); });
function reviewIds(rows: HealthRow[]) {
  return rows.flatMap(row => row.review?.wordId != null && row.review.status !== 'rescued' ? [row.review.wordId] : []);
}
function canReplace(row: HealthRow) {
  return row.id > 0 && !!row.word && (row.review?.status === 'rescued' ||
    (!row.review && row.issues.some(issue => issue.key === 'difficult')));
}
function activate(row: HealthRow) {
  stop();
  emit('stop');
  if (!props.offline && row.review?.wordId != null && row.review.status !== 'rescued') {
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
watch([pageFiles, () => props.cache], async (_, __, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  stop();
  failed.value = '';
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
        <UiBaseIcon :path="mdiMagnify" size="16" class="absolute start-3 top-2.5 text-ink-muted" />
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
      <li v-for="{ row, waiting, lapses, lastLapse, followUp, state, change } in tableRows" :key="row.id" :aria-busy="waiting || undefined"
        class="health-row" :class="{ 'is-active': selected?.id === row.id }" :data-note="row.id" :data-lapses="lapses ?? ''"
        :data-testid="row.review?.wordId != null ? 'leech-row-' + row.review.wordId : undefined" @click="activate(row)">
        <!-- Thumbnail: opens the card preview; the sentence audio plays from its corner. -->
        <!-- Without Anki there is nothing to show or play: the row is the word alone. -->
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
          <button v-if="!offline && !waiting && row.sentenceAudio" type="button" data-testid="sound-sentenceAudio"
            class="health-play" :aria-pressed="playing === row.sentenceAudio"
            :title="soundLabel('sentenceAudio')" :aria-label="soundLabel('sentenceAudio') + ' ' + row.word"
            @click.stop="play(row.sentenceAudio)">
            <UiBaseIcon :path="playing === row.sentenceAudio ? mdiPause : mdiPlay" size="14" />
          </button>
        </div>
        <!-- What the card is: word first, its sentence as muted context, badges for why it is listed. -->
        <div class="min-w-0 flex-1 space-y-1.5 self-center" data-testid="row-meta">
          <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-testid="row-word">
            <strong :title="[row.review?.gloss, decksFor(row).join(', ')].filter(Boolean).join(' · ')" lang="ja"
              class="break-words text-xl font-semibold leading-snug">{{ row.word || '#' + row.id }}</strong>
            <span v-if="row.reading && row.reading !== row.word" class="text-sm text-ink-muted" lang="ja">{{ row.reading }}</span>
            <button v-if="!offline && !waiting && row.wordAudio" type="button" data-testid="sound-wordAudio"
              class="health-icon" :aria-pressed="playing === row.wordAudio"
              :title="soundLabel('wordAudio')" :aria-label="soundLabel('wordAudio') + ' ' + row.word"
              @click.stop="play(row.wordAudio)">
              <UiBaseIcon :path="playing === row.wordAudio ? mdiPause : mdiVolumeHigh" size="15" />
            </button>
            <!-- Beside the word, only what decides whether to act now: the card's status and whether Anki shows it soon. -->
            <div class="flex min-w-0 flex-wrap items-center gap-1">
              <template v-if="view === 'rescued'">
                <span v-if="row.review?.updatedAt" data-testid="rescue-outcome" class="health-badge" :class="outcomeTone(state)">
                  {{ t('cardHealth.' + state) }}<template v-if="followUp?.latestFailed"> · {{ t('cardHealth.again') }}</template>
                </span>
              </template>
              <template v-else-if="view !== 'issues' && !waiting">
                <span v-if="statusLabel(row)" data-testid="row-status" class="health-badge" :class="{ 'is-leech': row.review?.status === 'leeches' }">
                  {{ statusLabel(row) }}<span v-if="lapses != null" class="font-normal tabular-nums">· {{ t('cardHealth.lapsesShort', { n: lapses }, lapses) }}</span>
                </span>
                <span v-if="row.review?.urgency === 0 || row.review?.urgency === 1" data-testid="row-due" class="health-badge is-due">{{ t('cardHealth.dueSoon') }}</span>
              </template>
            </div>
          </div>
          <span v-if="waiting" class="health-placeholder block h-3 w-2/3 rounded" aria-hidden="true" />
          <p v-else-if="!row.summaryOnly && row.sentence" data-testid="row-sentence" lang="ja" class="line-clamp-1 break-all text-sm text-ink-muted">
            <CardHealthText :text="row.sentence" :target="row.sentenceTarget || row.word" plain />
          </p>
          <!-- The row's footer: the supporting facts, quieter and after the sentence. -->
          <div v-if="!waiting" class="health-facts" data-testid="row-facts">
            <template v-if="view === 'rescued'">
              <span data-testid="row-rescued" class="health-badge">{{ t('mining.leeches.rescued') }} {{ date(row.review?.updatedAt) || '—' }}</span>
              <span v-if="change" data-testid="row-passed" class="health-badge tabular-nums" :class="change.tone"
                :title="t('cardHealth.beforeAfter')" :aria-label="t('cardHealth.beforeAfter') + ' ' + change.text">{{ change.text }}</span>
              <span v-else-if="followUp?.total" data-testid="row-passed" class="health-badge tabular-nums">{{ t('cardHealth.passed', { passed: followUp.passed, total: followUp.total }) }}</span>
            </template>
            <template v-else-if="view !== 'issues'">
              <span v-if="indexing && lapses && !lastLapse" class="health-placeholder h-[1.375rem] w-24 rounded-md" aria-hidden="true" />
              <span v-else-if="lastLapse" data-testid="row-last" class="health-badge" :title="new Date(lastLapse).toLocaleString(locale)">{{ t('cardHealth.lastLapseAgo', { when: date(lastLapse) }) }}</span>
              <span v-else-if="row.review?.urgency === 0 || row.review?.urgency === 2" data-testid="row-failed" class="health-badge">{{ t('cardHealth.failedRecently') }}</span>
              <span v-if="row.review?.updatedAt" data-testid="rescue-outcome" class="health-badge" :class="outcomeTone(state)">
                {{ t('cardHealth.' + state) }}
              </span>
            </template>
            <button v-if="view === 'difficult'" type="button" lang="ja" class="health-badge max-w-full cursor-pointer hover:text-ink"
              :title="row.issues.find(issue => issue.key === 'difficult')?.detail" @click.stop="selected = row; $emit('stop')">
              <UiBaseIcon :path="mdiBookAlertOutline" size="13" w="w-3.5" h="h-3.5" class="shrink-0" />
              <span class="truncate">{{ row.issues.find(issue => issue.key === 'difficult')?.detail }}</span>
            </button>
            <button v-else-if="row.issues.length && view !== 'rescued'" type="button" data-testid="status-details"
              class="health-badge min-w-0 cursor-pointer hover:text-ink"
              :aria-label="issueSummary(row)" :title="issueSummary(row)" @click.stop="selected = row; $emit('stop')">
              <UiBaseIcon v-if="issueIcons[mainIssue(row)?.key ?? '']" :path="issueIcons[mainIssue(row)?.key ?? '']" size="13" w="w-3.5" h="h-3.5" class="shrink-0" />
              <span class="truncate">{{ t('cardHealth.' + mainIssue(row)?.key) }}</span>
              <span v-if="row.issues.length > 1" class="tabular-nums">+{{ row.issues.length - 1 }}</span>
            </button>
          </div>
        </div>
        <div v-if="!offline" class="flex shrink-0 items-center gap-1.5 self-center" data-testid="row-actions">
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
          <button v-else-if="row.review?.wordId != null" type="button" class="row-primary nd-btn !h-8 !px-3 !text-xs"
            :aria-label="t('cardHealth.rescueAction') + ' ' + row.word">
            <span class="action-label">{{ t('cardHealth.rescueAction') }}</span><UiBaseIcon :path="mdiChevronRight" size="15" />
          </button>
          <button v-else type="button" class="row-primary nd-btn !h-8 !px-3 !text-xs" :aria-label="t('accountSettings.anki.preview') + ' ' + row.word">
            <span class="action-label">{{ t('accountSettings.anki.preview') }}</span><UiBaseIcon :path="mdiChevronRight" size="15" />
          </button>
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
      panel-class="h-full w-full max-w-[36rem] overflow-y-auto border-s border-line-subtle bg-background p-5"
      @close="selected = null">
      <article v-if="selected" class="space-y-6" data-testid="health-preview">
        <!-- Who the card is: the word, its reading and meaning, then where it lives in Anki. -->
        <header class="flex items-start justify-between gap-3">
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
          <button type="button" class="nd-btn !size-8 shrink-0 !px-0" :aria-label="t('adminLayout.close')" @click="selected = null"><UiBaseIcon :path="mdiClose" size="16" /></button>
        </header>
        <!-- Why it is listed, in the same badges as its row. -->
        <ul v-if="statusLabel(selected) || selected.issues.length" class="flex flex-wrap gap-1.5" data-testid="all-statuses">
          <li v-if="statusLabel(selected)" class="health-badge" :class="{ 'is-leech': selected.review?.status === 'leeches' }">
            {{ statusLabel(selected) }}<span v-if="selected.review?.lapses != null" class="font-normal tabular-nums">· {{ t('cardHealth.lapsesShort', { n: selected.review.lapses }, selected.review.lapses) }}</span>
          </li>
          <li v-for="issue in selected.issues" :key="issue.key" class="health-badge max-w-full">
            <UiBaseIcon v-if="issueIcons[issue.key]" :path="issueIcons[issue.key]!" size="13" w="w-3.5" h="h-3.5" class="shrink-0" />
            <span class="truncate">{{ t('cardHealth.' + issue.key) }}<template v-if="issue.key === 'difficult' && issue.detail"> · <span lang="ja">{{ issue.detail }}</span></template></span>
          </li>
        </ul>
        <RescueProgress v-if="selectedProgress" :data="selectedProgress" />
        <p v-if="loading" role="status">{{ t('accountSettings.anki.loadingTemplate') }}</p>
        <div v-else-if="preview && design && values" class="space-y-3">
          <UiSelectMenu v-if="design.cards.length > 1" v-model="ordinal" block :label="t('accountSettings.anki.preview')"
            :options="design.cards.map((card, index) => ({ value: index, label: card.name }))" />
          <AnkiCardPreview v-model:back="back" :card="preview" :css="design.css" :values="values"
            :ordinal="(preview.rendered?.ord ?? ordinal) + 1" :images="images" />
        </div>
        <div v-else class="space-y-3 rounded-xl bg-surface p-4">
          <img v-if="selected.image && images.has(selected.image)" :src="images.get(selected.image)" alt="" class="max-h-60 rounded-lg object-contain" />
          <p lang="ja"><CardHealthText :text="selected.sentence" :target="selected.sentenceTarget || selected.word" plain /></p>
          <p class="text-xs text-ink-muted">{{ t('accountSettings.anki.previewHint') }}</p>
        </div>
        <div v-if="!offline" class="flex flex-wrap gap-2">
          <button v-for="key in sounds" :key="key" class="nd-btn !text-xs" type="button" :disabled="!previewAudio[key]"
            :aria-pressed="!!previewAudio[key] && playing === previewAudio[key]" @click="previewAudio[key] && play(previewAudio[key])">
            <UiBaseIcon :path="previewAudio[key] && playing === previewAudio[key] ? mdiPause : mdiVolumeHigh" size="15" />{{ soundLabel(key) }}
          </button>
          <span v-if="failed" role="status">{{ t('accountSettings.anki.noRecording') }}</span>
        </div>
        <div class="flex flex-wrap gap-2 border-t border-line-subtle pt-4">
          <button v-if="!offline && canReplace(selected)" type="button" class="nd-btn-accent" data-testid="preview-rescue"
            @click="stop(); $emit('stop'); $emit('rescue', selected); selected = null">
            {{ t(selected.review ? 'cardHealth.againAction' : 'cardHealth.rescueAction') }}
          </button>
          <button v-if="!offline" type="button" :class="canReplace(selected) ? 'nd-btn' : 'nd-btn-accent'" @click="$emit('open', selected.id)">{{ t('mining.leeches.openInAnki') }}</button>
          <NuxtLink v-if="selected.word" :to="localePath('/search/' + encodeURIComponent(selected.word))" target="_blank" rel="noopener" class="nd-btn">
            {{ t('mining.leeches.searchExamples') }}
          </NuxtLink>
        </div>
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
.health-play {
  position: absolute;
  inset-inline-start: 0.375rem;
  inset-block-end: 0.375rem;
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: 9999px;
  color: #fff;
  background: rgb(0 0 0 / 0.6);
  cursor: pointer;
}
.health-play:hover, .health-play[aria-pressed="true"] { background: rgb(0 0 0 / 0.8); }
.health-icon {
  display: inline-grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 0.375rem;
  color: var(--ink-muted);
  cursor: pointer;
}
.health-icon:hover, .health-icon[aria-pressed="true"] { color: var(--ink); background: var(--surface-lift); }
@container (max-width: 40rem) {
  .health-row { gap: 0.75rem; padding-inline: 0.75rem; }
  .health-thumb { width: 5.5rem; }
  .action-label { display: none; }
}
</style>
