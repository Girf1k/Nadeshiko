<script setup lang="ts">
import CardHealthText from './CardHealthText.vue';
import RescueProgress from './RescueProgress.vue';
import { mdiChevronLeft, mdiChevronRight, mdiClose, mdiEyeOutline, mdiImageOffOutline, mdiMagnify, mdiPause, mdiVolumeHigh, mdiMessageTextOutline, mdiUndoVariant, mdiCardsOutline, mdiFilterOutline, mdiSortAscending, mdiSortDescending, mdiClockOutline } from '@mdi/js';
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
const order = ref('most');
const orderOptions = computed(() => [
  { value: 'most', label: t('mining.leeches.most'), icon: mdiSortDescending },
  { value: 'least', label: t('mining.leeches.least'), icon: mdiSortAscending },
  { value: 'recent', label: t('mining.leeches.recent'), icon: mdiClockOutline },
]);

watch(() => props.preferenceKey, key => {
  if (!key || !import.meta.client) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    order.value = ['least', 'recent'].includes(saved?.order) ? saved.order : 'most';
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
const tableRows = computed(() => visible.value.map(row => ({
  row, followUp: row.review?.followUp, state: rescueState(row.review?.followUp), waiting: props.indexing && row.summaryOnly,
  lapses: row.review?.lapses ?? history.value[row.id]?.lapses,
  lastLapse: row.review?.lastLapse ?? history.value[row.id]?.lastLapse,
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
      <div class="relative min-w-0 flex-1 basis-48">
        <UiBaseIcon :path="mdiMagnify" size="16" class="absolute start-3 top-2.5 text-ink-muted" />
        <input v-model="search" type="search" class="nd-input !h-9 !rounded-full !ps-9 w-full" :placeholder="t('cardHealth.search')" :aria-label="t('cardHealth.search')" />
      </div>
      <!-- Deck and order use the /search Sort control (UiSelectMenu). -->
      <slot name="filters" />
      <UiSelectMenu v-if="decks.length" v-model="deck" test-id="deck-filter" align="end" class="sm:max-w-56"
        :icon="mdiCardsOutline" :label="t('mining.leeches.deck')"
        :options="[{ value: '', label: t('mining.leeches.allDecks') }, ...decks.map(name => ({ value: name, label: name }))]" />
      <UiSelectMenu v-if="queue" v-model="order" test-id="order-filter" align="end"
        :icon="mdiFilterOutline" :label="t('mining.leeches.order')" :options="orderOptions" />
    </div>
    <p v-if="failed" role="status" class="text-sm text-ink-muted">{{ t('accountSettings.anki.noRecording') }}</p>
    <div class="nd-settings-group nd-settings-table-wrap">
      <table class="nd-settings-table health-table" :class="{ 'is-offline': offline, 'has-rescues': !queue }" data-testid="leeches-list" :aria-label="t('mining.leeches.listTitle', { n: filtered.length })">
        <thead><tr>
          <th>{{ t('vocabulary.wordsTable.colWord') }}</th>
          <th>{{ t('mining.leeches.beforeLabel') }}</th>
          <th>{{ t('mining.leeches.audio') }}</th>
          <th>{{ t(view === 'rescued' ? 'mining.leeches.rescued' : 'mining.leeches.minLapsesLabel') }}</th>
          <th>{{ t(view === 'rescued' ? 'cardHealth.reviews' : 'mining.leeches.last') }}</th>
          <th>{{ t(view === 'rescued' ? 'cardHealth.progress' : view === 'difficult' ? 'cardHealth.unfamiliar' : 'cardHealth.status') }}</th>
          <th v-if="!offline" />
        </tr></thead>
        <tbody>
          <tr v-for="{ row, waiting, lapses, lastLapse, followUp, state } in tableRows" :aria-busy="waiting || undefined" :key="row.id" class="is-clickable" :data-note="row.id"
            :data-testid="row.review?.wordId != null ? 'leech-row-' + row.review.wordId : undefined"
            :class="{ 'is-active': selected?.id === row.id }" @click="activate(row)">
            <td>
              <strong :title="[row.review?.gloss, decksFor(row).join(', ')].filter(Boolean).join(' · ')" class="block text-xl font-semibold leading-snug break-words" lang="ja">{{ row.word || '#' + row.id }}</strong>
              <span v-if="row.reading && row.reading !== row.word" class="mt-0.5 block text-sm text-ink-muted" lang="ja">{{ row.reading }}</span>
            </td>
            <td>
              <div v-if="waiting" class="flex items-center gap-4" aria-hidden="true">
                <span class="health-placeholder h-[4.5rem] w-32 shrink-0 rounded-lg" />
                <span class="health-placeholder h-3 w-2/3 rounded" />
              </div>
              <span v-else-if="row.summaryOnly" class="text-ink-muted">—</span>
              <div v-else class="flex items-center gap-4">
                <button v-if="!offline" type="button" class="group relative grid h-[4.5rem] w-32 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-lg bg-surface-lift text-ink-faint"
                  :title="t('accountSettings.anki.preview')" :aria-label="t('accountSettings.anki.preview') + ' ' + row.word"
                  @click.stop="selected = row; $emit('stop')">
                  <img v-if="row.image && images.has(row.image)" :src="images.get(row.image)" class="size-full object-cover" alt="" />
                  <span v-else-if="row.image && pendingImages.has(row.image)" class="health-placeholder size-full" aria-hidden="true" />
                  <UiBaseIcon v-else :path="mdiImageOffOutline" size="22" />
                  <span class="absolute inset-0 hidden place-items-center bg-black/50 text-white group-hover:grid group-focus-visible:grid">
                    <UiBaseIcon :path="mdiMagnify" size="20" />
                  </span>
                </button>
                <span lang="ja" class="line-clamp-3 break-words"><CardHealthText :text="row.sentence || '—'" :target="row.sentenceTarget || row.word" plain /></span>
              </div>
            </td>
            <td>
              <div v-if="waiting" class="flex gap-1.5" aria-hidden="true">
                <span v-for="key in sounds" :key="key" class="health-placeholder size-8 rounded-lg" />
              </div>
              <div v-else class="flex gap-1.5">
                <button v-for="key in sounds" :key="key" type="button" class="nd-btn !size-8 !px-0 disabled:opacity-30"
                  :disabled="!row[key]" :title="soundLabel(key)" :aria-label="soundLabel(key) + ' ' + row.word"
                  :aria-pressed="!!row[key] && playing === row[key]" @click.stop="row[key] && play(row[key])">
                  <UiBaseIcon :path="row[key] && playing === row[key] ? mdiPause : key === 'wordAudio' ? mdiVolumeHigh : mdiMessageTextOutline" size="15" />
                </button>
              </div>
            </td>
            <template v-if="view === 'rescued'">
              <td class="text-ink-muted">
                <span class="metric-label">{{ t('mining.leeches.rescued') }} · </span>{{ date(row.review?.updatedAt) || '—' }}
              </td>
              <td class="tabular-nums">
                <span class="metric-label">{{ t('cardHealth.reviews') }} · </span>
                <span v-if="followUp?.total" :title="t('cardHealth.passed', { passed: followUp.passed, total: followUp.total })">{{ followUp.passed }}/{{ followUp.total }}</span>
                <span v-else>—</span>
              </td>
            </template>
            <template v-else>
              <td class="tabular-nums">
                <span class="metric-label">{{ t('mining.leeches.minLapsesLabel') }} · </span>{{ lapses ?? '—' }}
              </td>
              <td class="text-ink-muted" :title="lastLapse ? new Date(lastLapse).toLocaleString(locale) : undefined">
                <span class="metric-label">{{ t('mining.leeches.last') }} · </span>
                <span v-if="indexing && lapses && !lastLapse" class="health-placeholder inline-block h-3 w-14 rounded" aria-hidden="true" />
                <template v-else>{{ date(lastLapse) || '—' }}</template>
              </td>
            </template>
            <td v-if="view === 'difficult'" lang="ja" class="text-sm">
              <button type="button" class="block max-w-full cursor-pointer truncate text-start hover:underline" :title="row.issues.find(issue => issue.key === 'difficult')?.detail"
                @click.stop="selected = row; $emit('stop')">
                {{ row.issues.find(issue => issue.key === 'difficult')?.detail }}
              </button>
            </td>
            <td v-else :class="{ 'no-issues': !row.issues.length && !row.review }">
              <div v-if="row.review?.updatedAt" data-testid="rescue-outcome" class="text-xs font-medium"
                :class="state === 'attention' ? 'text-amber-600 dark:text-amber-400' :
                  ['improving', 'recovered'].includes(state) ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink-muted'">
                {{ t('cardHealth.' + state) }}
                <span v-if="view === 'rescued' && followUp?.latestFailed" class="block font-normal">{{ t('cardHealth.again') }}</span>
              </div>
              <span v-if="waiting" class="health-placeholder block h-3 w-2/3 rounded" aria-hidden="true" />
              <button v-else-if="row.issues.length && view !== 'rescued'" type="button" data-testid="status-details"
                class="flex max-w-full cursor-pointer items-center gap-1.5 text-start text-xs hover:underline"
                :aria-label="issueSummary(row)" :title="issueSummary(row)" @click.stop="selected = row; $emit('stop')">
                <span v-if="statusLabel(row) && !selectedIssue" class="truncate font-medium text-amber-600 dark:text-amber-400">{{ statusLabel(row) }}</span>
                <span v-else class="truncate">{{ t('cardHealth.' + mainIssue(row)?.key) }}</span>
                <span v-if="row.issues.length > 1 || statusLabel(row)" class="shrink-0 rounded bg-surface-lift px-1.5 tabular-nums text-ink-muted">+{{ row.issues.length - (statusLabel(row) ? 0 : 1) }}</span>
              </button>
              <p v-else-if="statusLabel(row)" class="text-xs font-medium text-amber-600 dark:text-amber-400">{{ statusLabel(row) }}</p>
              <span v-else-if="!row.review" class="text-ink-muted">—</span>
            </td>
            <td v-if="!offline" class="text-end">
              <div v-if="canReplace(row)" class="inline-flex max-w-full items-center gap-1.5">
                <button type="button" class="nd-btn min-w-0 !h-8 !px-2 !text-xs" data-testid="rescue-again" :disabled="undoDisabled"
                  :title="t(row.review ? 'cardHealth.againAction' : 'cardHealth.replaceExample')"
                  :aria-label="t(row.review ? 'cardHealth.againAction' : 'cardHealth.replaceExample') + ' ' + row.word"
                  @click.stop="stop(); $emit('stop'); $emit('rescue', row)">
                  <span class="preview-label truncate">{{ t(row.review ? 'cardHealth.againAction' : 'mining.leeches.review') }}</span>
                  <UiBaseIcon :path="mdiChevronRight" size="15" />
                </button>
                <button v-if="row.review?.canUndo" data-testid="undo-rescue" type="button"
                class="nd-btn shrink-0 max-w-full !h-8 !px-2 !text-xs" :disabled="undoDisabled" :title="t('mining.leeches.revertInAnki')"
                :aria-label="t('mining.leeches.revertInAnki') + ' ' + row.word" @click.stop="$emit('undo', row.id)">
                  <UiBaseIcon :path="mdiUndoVariant" size="16" />
                </button>
                <button
                  v-if="!row.summaryOnly"
                  type="button"
                  class="nd-btn shrink-0 !size-8 !px-0"
                  data-testid="row-preview"
                  :title="t('accountSettings.anki.preview')"
                  :aria-label="t('accountSettings.anki.preview') + ' ' + row.word"
                  @click.stop="selected = row; $emit('stop')"
                >
                  <UiBaseIcon :path="mdiEyeOutline" size="16" />
                </button>
              </div>
              <div v-else-if="row.review?.wordId != null" class="inline-flex max-w-full items-center gap-1.5">
                <button type="button" class="nd-btn max-w-full !h-8 !px-2 !text-xs" :aria-label="t('mining.leeches.review') + ' ' + row.word">
                  <span class="preview-label truncate">{{ t('mining.leeches.review') }}</span><UiBaseIcon :path="mdiChevronRight" size="15" />
                </button>
                <button
                  v-if="!row.summaryOnly"
                  type="button"
                  class="nd-btn shrink-0 !size-8 !px-0"
                  data-testid="row-preview"
                  :title="t('accountSettings.anki.preview')"
                  :aria-label="t('accountSettings.anki.preview') + ' ' + row.word"
                  @click.stop="selected = row; $emit('stop')"
                >
                  <UiBaseIcon :path="mdiEyeOutline" size="16" />
                </button>
              </div>
              <button v-else type="button" class="nd-btn max-w-full !h-8 !px-2 !text-xs" :aria-label="t('accountSettings.anki.preview') + ' ' + row.word">
                <span class="preview-label truncate">{{ t('accountSettings.anki.preview') }}</span><UiBaseIcon :path="mdiChevronRight" size="15" />
              </button>
            </td>
          </tr>
          <tr v-if="!visible.length"><td :colspan="offline ? 6 : 7" class="text-center text-ink-muted">{{ t('mining.leeches.none') }}</td></tr>
        </tbody>
      </table>
    </div>
    <div v-if="filtered.length > size" class="flex items-center justify-end gap-2">
      <button type="button" class="nd-btn !size-8 !px-0" :aria-label="t('mining.leeches.prevWord')" :disabled="!page" @click="page--"><UiBaseIcon :path="mdiChevronLeft" size="15" /></button>
      <span class="text-sm tabular-nums">{{ page + 1 }} / {{ Math.ceil(filtered.length / size) }}</span>
      <button type="button" class="nd-btn !size-8 !px-0" :aria-label="t('mining.leeches.next')" :disabled="(page + 1) * size >= filtered.length" @click="page++"><UiBaseIcon :path="mdiChevronRight" size="15" /></button>
    </div>
    <CommonBaseModal :open="!!selected" transition="nd-drawer" :label="t('accountSettings.anki.preview')"
      overlay-class="items-stretch justify-end bg-fixed-scrim/60"
      panel-class="h-full w-full max-w-[36rem] overflow-y-auto border-s border-line-subtle bg-background p-5"
      @close="selected = null">
      <article v-if="selected" class="space-y-5" data-testid="health-preview">
        <header class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <h2 lang="ja" class="break-words text-xl font-semibold">{{ selected.word || '#' + selected.id }}</h2>
            <span class="text-sm text-ink-muted">{{ selected.reading }}<span v-if="previewModel"> · {{ previewModel }}</span></span>
          </div>
          <button type="button" class="nd-btn !size-8 !px-0" :aria-label="t('adminLayout.close')" @click="selected = null"><UiBaseIcon :path="mdiClose" size="16" /></button>
        </header>
        <p v-if="selected.review?.gloss || decksFor(selected).length" class="text-sm text-ink-muted">
          {{ [selected.review?.gloss, decksFor(selected).join(', ')].filter(Boolean).join(' · ') }}
        </p>
        <ul v-if="selected.issues.length" class="space-y-1 text-sm" data-testid="all-statuses">
          <li v-if="statusLabel(selected)" class="text-amber-600 dark:text-amber-400">{{ statusLabel(selected) }}</li>
          <li v-for="issue in selected.issues" :key="issue.key" class="break-words">
            {{ t('cardHealth.' + issue.key) }}
            <span v-if="issue.key === 'difficult'" lang="ja" class="text-ink-muted">{{ issue.detail }}</span>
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
        <div class="flex flex-wrap gap-2">
          <NuxtLink v-if="selected.word" :to="localePath('/search/' + encodeURIComponent(selected.word))" target="_blank" rel="noopener" class="nd-btn">
            {{ t('mining.leeches.searchExamples') }}
          </NuxtLink>
          <button v-if="!offline" class="nd-btn-accent" type="button" @click="$emit('open', selected.id)">{{ t('mining.leeches.openInAnki') }}</button>
        </div>
      </article>
    </CommonBaseModal>
  </section>
</template>

<style scoped>
.health-placeholder { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.health-table { table-layout: fixed; }
.health-table > thead > tr > th { text-align: center; }
.health-table > tbody > tr > td { padding-block: 1rem; }
.health-table.is-offline :is(th,td):nth-child(3) { display:none; }
.health-table th:first-child { width: 15%; }
.health-table th:nth-child(3) { width: 6.5rem; }
.health-table th:nth-child(4) { width: 5rem; }
.health-table th:nth-child(5) { width: 8rem; }
.health-table th:nth-child(6) { width: 16%; }
.metric-label { display: none; }
.health-table th:nth-child(7) { width: 10.5rem; }
.health-table.has-rescues th:nth-child(7) { width: 13.5rem; }
.health-table :is(th, td) { overflow-wrap: anywhere; }
@container (max-width: 66rem) {
  .preview-label { display: none; }
  .health-table th:nth-child(7) { width: 2.25rem; }
  .health-table.has-rescues th:nth-child(7) { width: 6rem; }
}
@container (max-width: 54rem) {
  .health-table, .health-table tbody { display: block; }
  .health-table thead { display: none; }
  .health-table tbody tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: 0.625rem;
    padding-block: 0.875rem;
  }
  .health-table tbody tr + tr { border-top: 1px solid var(--line-subtle); }
  .health-table tr > td { padding: 0 !important; border: 0 !important; min-width: 0; }
  .health-table td:nth-child(2) { grid-area: 2 / 1 / 3 / -1; }
  .health-table td:first-child { grid-area: 1 / 1 / 2 / 3; }
  .health-table td:nth-child(3) { grid-area: 1 / 3; }
  .health-table td:nth-child(7) { grid-area: 1 / 4; }
  .health-table td:nth-child(4) { grid-area: 3 / 1 / 4 / 2; }
  .health-table td:nth-child(5) { grid-area: 3 / 2 / 4 / -1; }
  .health-table td:nth-child(6) { grid-area: 4 / 1 / 5 / -1; }
  .health-table td.no-issues { display: none; }
  .health-table td:is(:nth-child(4), :nth-child(5)) { font-size: 0.75rem; }
  .metric-label { display: inline; color: var(--ink-muted); }
  .health-table td[colspan] { grid-column: 1 / -1; }
}
</style>
