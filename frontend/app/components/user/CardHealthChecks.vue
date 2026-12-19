<script setup lang="ts">
import { CARD_HEALTH_EXAMPLE_BATCH_SIZE } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import type { HealthPreferences, HealthReport } from '~/utils/cardHealthSync';
import { rescueState } from '~/utils/leechMetadata';
import { openAnalysisCache, saveEditedAnalysis, type AnalysisCache, type ExampleAnalysis } from '~/utils/cardHealthCache';
import { assessAnalysis, loadCardHealthVocabulary, type CardHealthVocabulary } from '~/utils/cardHealthVocabulary';
import CardHealthSetup from './CardHealthSetup.vue';
import CardHealthTable from './CardHealthTable.vue';
import type { HealthSession, QueueScan } from '~/utils/liveLeeches';
import { ankiStore, type AnkiNoteSnapshot } from '~/stores/anki';
import {
  contentChecks, createAudit, createHealthCache, healthOverview, mappings,
  type Availability, type HealthOverview, type Assessment, type Example, type Check, type HealthNote, summarizeNote, type HealthRow, type ReviewInfo,
} from '~/utils/cardHealth';

const props = defineProps<{
  initialNote?: string;
  availability?: (row: HealthRow) => boolean;
  availabilityMessage?: string;
  availabilityOf?: (row: HealthRow) => Availability;
  vocabularyRevision?: number; decks: string; canCheckDifficulty: boolean; known: number; account: string | null; mobile: boolean; view: string;
  progressFilter?: string | null; reviews?: ReviewInfo[]; snapshots?: Record<number, AnkiNoteSnapshot | null>;
  accountReport?: HealthReport; syncUnavailable?: boolean;
  /** The page is still asking which cards have scenes: show loading rows instead of an empty message. */
  availabilityPending?: boolean;
  restoredTable?: HealthSession['table'];
  awaitingSource?: boolean;
  changedNote?: AnkiNoteSnapshot | null; queueScan?: QueueScan | null; offline?: boolean; indexing?: boolean; progressLabel?: string | null; undoDisabled?: boolean; refresh?: number; snapshotTime?: number;
}>();
const emit = defineEmits<{
  attentionRows: [rows: HealthRow[]]; candidates: [rows: HealthRow[]]; sequence: [ids: number[]];
  report: [report: HealthReport]; rescue: [row: HealthRow]; open: [id: number]; showIssues: [view: 'issues' | 'difficult']; attention: [count: number | null]; due: [count: number | null]; difficult: [count: number | null]; total: [count: number | null]; issues: [count: number | null]; review: [wordId: number, sequence: number[]];
  undo: [id: number]; visible: [ids: number[], recent: boolean, historyIds: number[]]; stop: []; progress: [value: string | null];
  overview: [value: HealthOverview | null];
}>();
const { t } = useI18n();
const localePath = useLocalePath();
const anki = ankiStore();
const profile = computed(() => anki.activeProfile);
const fields = computed(() => profile.value ? mappings(profile.value) : null);
const storageKey = computed(() => 'nd:health:1:' + JSON.stringify([props.account, profile.value?.id, profile.value?.model]));
const pageCache = shallowRef(createHealthCache());
watch([storageKey, () => profile.value?.serverAddress, () => props.decks, () => props.refresh], () => {
  pageCache.value = createHealthCache();
});
let visibleNotes: number[] = [];
const difficultyKey = computed(() => storageKey.value + ':difficulty:' + profile.value?.serverAddress);
const automatic = ref(true);
const paused = ref(false);
watch([automatic, difficultyKey, () => props.refresh, () => props.queueScan], () => { paused.value = false; });
const threshold = ref(3);
const thresholds = [2, 3, 4, 5];
watch(difficultyKey, key => {
  automatic.value = true;
  threshold.value = 3;
  if (!import.meta.client) return;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    automatic.value = saved?.automatic !== false;
    if (thresholds.includes(saved?.threshold)) threshold.value = saved.threshold;
  } catch { /* Keep the defaults when storage is unavailable. */ }
}, { immediate: true });
watch([automatic, threshold], () => {
  try {
    localStorage.setItem(difficultyKey.value, JSON.stringify({ automatic: automatic.value, threshold: threshold.value }));
  } catch { /* Session-only preferences. */ }
});
const controls = computed(() => props.view === 'settings');
const disabled = ref<Check[]>([]);
const checks: Check[] = ['word', ...contentChecks];
const languageChecks: Check[] = ['difficult', 'offTarget'];
// In memory we can compare exact inputs directly. Across sessions use fingerprints.
// `analysis` does not depend on the vocabulary, so a new vocabulary revision only recomputes `result` from it.
type CheckedExample = { word: string; sentence: string; result: NonNullable<Assessment>; analysis?: ExampleAnalysis };
let assessments: Map<number, CheckedExample> | null = null;
const checked = ref<number | null>(null);
const unverified = ref(0);
const checkingSentences = ref(false);
const sentenceError = ref<number | null>(null);
const difficultyRequested = ref(false);
function clearAssessments() {
  difficultyRequested.value = false;
  sentenceError.value = null;
  assessments = null;
  checked.value = null;
  unverified.value = 0;
}

const pending = ref<Check[]>([]);
const rows = shallowRef<HealthRow[] | null>(null);
const preview = shallowRef<HealthRow[]>([]);
const modelIds = shallowRef<number[] | null>(null);

const busy = ref(false);
const error = ref(false);
const progress = ref('');
watch([busy, progress], () => emit('progress', busy.value ? progress.value : null));
const skipped = ref(0);
let scan: AbortController | null = null;

function available(key: Check) {
  const map = fields.value;
  if (!map?.word || (key === 'difficult' && !props.canCheckDifficulty)) return false;
  if (key === 'offTarget' || key === 'difficult') return !!map.sentence.length && props.known > 0;
  if (key === 'wordAudio' || key === 'sentenceAudio' || key === 'image' || key === 'sentence') return map[key].length > 0;
  return true;
}
const autoEnabled = computed(() => automatic.value && !props.syncUnavailable && !paused.value && available('difficult') && !props.mobile && !props.offline);
const visibleChecks = computed(() => contentChecks.filter(key => key !== 'difficult' && (
  available(key) || (languageChecks.includes(key) && !!fields.value?.sentence.length && !!fields.value.word))));
const enabled = computed(() => checks.filter(key => key !== 'difficult' && available(key) && !disabled.value.includes(key)));
const localChecks = computed(() => enabled.value.filter(key => !languageChecks.includes(key)).join(','));
const sendsExamples = computed(() => enabled.value.some(key => languageChecks.includes(key)));
function label(key: Check) {
  return t(`cardHealth.${key}`);
}

const edits = new Map<number, AnkiNoteSnapshot>();
const editsInFlight = new Map<number, AbortController>();
function reset() {
  cancelEdits();
  scan?.abort();
  scan = null;
  busy.value = false;
  checkingSentences.value = false;
  rows.value = null;
  preview.value = [];
  modelIds.value = null;
  pending.value = [];
  error.value = false;
  skipped.value = 0;
}

watch(storageKey, key => {
  clearAssessments();
  reset();
  disabled.value = ['offTarget'];
  if (!import.meta.client) return;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(saved?.disabled)) disabled.value = contentChecks.filter(k => saved.disabled.includes(k));
  } catch { /* Storage unavailable. */ }
}, { immediate: true });
watch([() => props.decks, () => profile.value?.serverAddress, fields], () => {
  clearAssessments();
  reset();
});
// Sentence analyses stay valid when the vocabulary changes: recount unknown words from them, keeping the table up.
watch(() => props.vocabularyRevision, () => {
  if (!assessments || !rows.value) return;
  // A result without its analysis (from a synced report) was counted against the old vocabulary.
  for (const [id, hit] of assessments) if (!hit.analysis) assessments.delete(id);
  scan?.abort();
  scan = null;
  busy.value = false;
  void run();
});
// A quota response may arrive when opening the drawer. Local checks don't depend
// on that response. Discard language results only if access or vocabulary is lost.
watch([() => props.known, () => props.canCheckDifficulty], ([known, access], [previousKnown, previousAccess]) => {
  if ((previousKnown && !known) || (previousAccess && !access)) {
    clearAssessments();
    reset();
  }
});
watch(disabled, () => {
  if (!autoEnabled.value) clearAssessments();
  reset();
  try {
    localStorage.setItem(storageKey.value, JSON.stringify({ disabled: disabled.value }));
  } catch { /* Session-only preferences. */ }
}, { deep: true });
onBeforeUnmount(() => scan?.abort());

// Reuse only local diagnostics with the same account, profile, mapping and
// enabled checks. The page verifies the session scope and age before restoring.
watch(() => props.restoredTable, table => {
  if (!table || table.checks !== localChecks.value || rows.value) return;
  pageCache.value = table.cache;
  rows.value = table.rows;
});

function snapshotNote(snap: AnkiNoteSnapshot): HealthNote {
  return {
    noteId: snap.noteId, modelName: snap.modelName, cards: snap.cards,
    fields: Object.fromEntries(Object.entries(snap.fields).map(([key, value]) => [key, { value }])),
  };
}

const assessmentScope = computed(() => JSON.stringify([difficultyKey.value, props.decks, fields.value, props.canCheckDifficulty]));
const reportScope = computed(() => JSON.stringify([1, profile.value?.model, props.decks, fields.value]));
const synced = computed(() => props.accountReport?.scope === reportScope.value ? props.accountReport : undefined);
const reusable = computed(() => {
  const saved = synced.value;
  return saved?.checked != null && saved.revision != null && saved.revision === props.vocabularyRevision &&
    saved.plus === props.canCheckDifficulty && saved.checkedAt > Date.now() - 30 * 86400000 &&
    (props.canCheckDifficulty || sendsExamples.value) ? saved : undefined;
});
const offlineReport = computed(() => (props.offline || props.mobile) && !rows.value ? synced.value : undefined);
const hasRows = computed(() => !!rows.value || !!offlineReport.value);
const preferences = computed(() => ({
  automatic: automatic.value, threshold: threshold.value, disabled: disabled.value,
}));
function applyPreferences(saved: HealthPreferences) {
  automatic.value = saved.automatic;
  threshold.value = saved.threshold;
  if (JSON.stringify(disabled.value) !== JSON.stringify(saved.disabled)) disabled.value = saved.disabled;
}
function publishReport() {
  if (!rows.value || busy.value || error.value || props.offline || props.mobile) return;
  if (sentenceError.value != null && synced.value?.checked != null) return;
  const report: HealthReport = {
    scope: reportScope.value, revision: props.vocabularyRevision ?? null,
    checkedAt: reusable.value?.checkedAt ?? Date.now(), checked: checked.value, unverified: unverified.value, plus: props.canCheckDifficulty,
    rows: rows.value.map(({ id, word, reading, sentence, sentenceTarget, issues }) => {
      const hit = assessments?.get(id);
      // Only retain examples that were actually submitted for analysis.
      const match = hit && hit.word === word.replace(/\s/g, '') && hit.sentence === sentence ? hit.result : undefined;
      return { id, word, reading, sentence: match ? sentence : '', sentenceTarget: match ? sentenceTarget : undefined,
        issues: issues.filter(i => i.key !== 'offTarget' || !!match),
        present: match?.present, unknown: match?.unknown };
    }),
  };
  emit('report', report);
}
watch([rows, busy], () => { if (props.account) publishReport(); }, { flush: 'post' });
type ExampleResult = { present: boolean; unknown: string[]; tokens?: ExampleAnalysis['tokens'] } | null;
// The vocabulary-independent part of a result. Without `tokens` a difficulty count cannot be redone, so a Plus
// result that lacks them (an older server) is kept only as a result for this vocabulary revision.
function analysisOf(result: NonNullable<ExampleResult>): ExampleAnalysis | undefined {
  if (!props.canCheckDifficulty) return { present: result.present };
  return Array.isArray(result.tokens) ? { present: result.present, tokens: result.tokens } : undefined;
}
async function requestExamples(batch: Example[], signal: AbortSignal) {
  const response = await $fetch<{ analysis?: string; results: ExampleResult[] }>('/v1/user/vocabulary/card-health/examples', {
    method: 'POST', body: { examples: batch.map(({ word, sentence }) => ({ word, sentence })) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]), retry: 0,
  });
  signal.throwIfAborted();
  if (response.results?.length !== batch.length) throw new Error('examples');
  return response;
}

async function run(manual = false) {
  const includeExamples = manual || autoEnabled.value;
  const current = profile.value;
  const queue = !manual ? props.queueScan : null;
  if ((props.indexing && !queue) || busy.value || !current?.model || !fields.value?.word) return;
  cancelEdits();
  // An automatic refresh (e.g. returning to the tab) keeps the loaded thumbnails: media file names
  // do not change between scans, and dropping them blanks every row while they reload.
  if (manual) pageCache.value = createHealthCache();
  // Keep the previous complete table usable while refreshing the same collection.
  error.value = false;
  pending.value = [];
  skipped.value = 0;
  const controller = new AbortController();
  scan = controller;
  const { signal } = controller;
  // Manual mode may display previous results, but only an explicit check may submit new examples.
  const reuse = reusable.value;
  const selected = new Set<Check>(enabled.value.filter(key => includeExamples || reuse || assessments !== null || !languageChecks.includes(key)));
  if (available('difficult') && (reuse || autoEnabled.value || (manual && difficultyView.value) || difficultyRequested.value)) selected.add('difficult');
  if ((includeExamples || reuse) && selected.has('difficult')) difficultyRequested.value = true;
  checkingSentences.value = includeExamples;
  if (includeExamples) sentenceError.value = null;
  busy.value = true;
  progress.value = '';
  async function invoke<T>(action: string, params: object) {
    signal.throwIfAborted();
    const response = await anki.executeAction(action, params, {
      silent: true, signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    signal.throwIfAborted();
    if (response?.result == null || response.error) throw new Error(action);
    return response.result as T;
  }
  try {
    const model = current.model.replace(/["\\]/g, '\\$&');
    const query = (props.decks.trim() ? '(' + props.decks.trim() + ') ' : '') + '"note:' + model + '"';
    const ids = await invoke<number[]>('findNotes', { query });
    if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw new Error('findNotes');
    modelIds.value = ids;
    const map = mappings(current);
    const age = Date.now() - (props.snapshotTime ?? 0);
    const recent = !manual && !queue && age >= 0 && age < 30000 ? props.snapshots : undefined;
    const cachedNotes = queue?.session?.otherNotes;
    const reused: HealthNote[] = [];
    const direct: number[] = [];
    const shared: number[] = [];
    for (const id of ids) {
      if (queue?.ids.has(id) || recent?.[id]?.modelName === current.model) shared.push(id);
      else {
        const note = cachedNotes?.get(id);
        if (note) reused.push(note);
        else direct.push(id);
      }
    }
    if (cachedNotes?.size) {
      const valid = new Set(ids);
      for (const id of cachedNotes.keys()) if (!valid.has(id)) cachedNotes.delete(id);
    }
    const mapped = new Set(current.fields.filter(field => field.value.trim()).map(field => field.key));
    if (map.word) mapped.add(map.word);

    const directCount = ids.length - shared.length;
    const progressFor = (n: number) => {
      const read = queue && !props.queueScan ? Math.min(ids.length, n + shared.length) : n;
      return read + ' / ' + ids.length;
    };
    // While the queue is running, count the intersection only once. The
    // remaining progress comes from the queue's own batches in the page header.
    if (queue) queue.shared = shared.length;
    progress.value = progressFor(0);
    async function readBatch(batch: number[]) {
      const notes = await invoke<HealthNote[]>('notesInfo', { notes: batch });
      if (!Array.isArray(notes) || notes.length !== batch.length || notes.some(note => !note?.noteId || !note.fields)) {
        throw new Error('notesInfo');
      }
      if (cachedNotes && ids.length <= 10000) {
        for (const { noteId, modelName, cards, fields } of notes) {
          cachedNotes.set(noteId, {
            noteId, modelName, cards,
            fields: Object.fromEntries(Object.entries(fields).filter(([key]) => mapped.has(key))),
          });
        }
      }
      return notes;
    }

    // Prioritize the visible page when refreshing a restored or filtered collection.
    const visible = new Set(visibleNotes);
    if (visible.size) direct.sort((a, b) => Number(visible.has(b)) - Number(visible.has(a)));
    // Paint the first page before enumerating media, even when a small queue
    // overlaps the model. Queue notes arrive independently from the parent.
    const first = !rows.value && shared.length < 20
      ? (reused.length ? reused.splice(0, 20) : direct.length ? await readBatch(direct.splice(0, 20)) : [])
      : [];
    if (first.length) {
      preview.value = first.map(note => summarizeNote(note, map, null));
      progress.value = progressFor(first.length);
      if (queue) queue.direct = first.length;
    }
    let files: Set<string> | null = null;
    if (selected.has('missing') && ids.length) {
      try {
        const names = await invoke<string[]>('getMediaFilesNames', { pattern: '*' });
        if (!Array.isArray(names)) throw new Error('media');
        // Lower case too: see hasMediaFile.
        files = new Set(names.flatMap(name => [name.normalize('NFC'), name.normalize('NFC').toLowerCase()]));
      } catch {
        signal.throwIfAborted();
        pending.value.push('missing');
      }
    }
    const audit = createAudit(current, selected, files);
    const summaries = new Map<number, HealthRow>();
    function inspect(notes: HealthNote[]) {
      for (const note of notes) {
        if (note.modelName !== current?.model) continue;
        audit.inspect(note);
        summaries.set(note.noteId, summarizeNote(note, map, files));
      }
      if (queue) queue.direct = Math.min(directCount, summaries.size);
      progress.value = progressFor(summaries.size);
    }
    const batchSize = 300;
    if (first.length) inspect(first);
    for (let start = 0; start < reused.length; start += batchSize) {
      inspect(reused.slice(start, start + batchSize));
      if (start + batchSize < reused.length) {
        await new Promise(resolve => setTimeout(resolve, 0));
        signal.throwIfAborted();
      }
    }
    // Let people search and page through completed batches. Keep a restored
    // table intact, and never persist partial checks as a finished scan.
    let published = preview.value.length;
    for (let start = 0; start < direct.length; start += batchSize) {
      inspect(await readBatch(direct.slice(start, start + batchSize)));
      if (!rows.value && !includeExamples && summaries.size - published >= (published < batchSize ? batchSize : batchSize * 3)) {
        preview.value = Array.from(summaries.values());
        published = summaries.size;
      }
    }
    // Wait only for the intersection. Queue notes with no usable headword still
    // belong to All, so fetch any missing snapshots as part of the audit.
    const snapshots = queue ? await queue.ready : recent;
    signal.throwIfAborted();
    // The page owns connection failures and the imported fallback. A cancelled
    // queue is not an independent failure of the checks.
    if (queue && !snapshots) {
      preview.value = [];
      modelIds.value = null;
      return;
    }
    for (let start = 0; start < shared.length; start += batchSize) {
      const cached: HealthNote[] = [];
      const missing: number[] = [];
      for (const id of shared.slice(start, start + batchSize)) {
        const snap = snapshots?.[id];
        if (snap?.modelName === current.model) cached.push(snapshotNote(snap));
        else missing.push(id);
      }
      if (missing.length) cached.push(...await readBatch(missing));
      inspect(cached);
      if (start + batchSize < shared.length) {
        await new Promise(resolve => setTimeout(resolve, 0));
        signal.throwIfAborted();
      }
    }
    if (includeExamples || assessments || reuse) {
      const next = new Map<number, CheckedExample>();
      const scope = assessmentScope.value;
      let vocabulary: CardHealthVocabulary | null = null;
      let cache: AnalysisCache | undefined;
      if (props.account) {
        try {
          vocabulary = await loadCardHealthVocabulary(signal);
          // Fingerprinting the deck is the costly part: skip it when every example is already in memory.
          const unseen = audit.examples.some(example => {
            const hit = assessments?.get(example.id);
            return !hit || hit.word !== example.word || hit.sentence !== example.sentence;
          });
          if (unseen) cache = await openAnalysisCache(scope, vocabulary.analysis, audit.examples, signal);
        } catch {
          // Without the version or the sets, fall back to asking the server for every example.
          signal.throwIfAborted();
          vocabulary = null;
        }
      }
      const sets = vocabulary?.sets ?? null;
      // A difficulty count needs the words of the sentence and the reader's vocabulary to count them against.
      const usable = (analysis: ExampleAnalysis | undefined) =>
        analysis && vocabulary && (!props.canCheckDifficulty || (!!analysis.tokens && !!sets)) ? analysis : undefined;
      const remember = (example: Example, result: NonNullable<Assessment>, analysis?: ExampleAnalysis) => {
        next.set(example.id, { word: example.word, sentence: example.sentence, result, analysis });
        audit.assess(example, result);
      };
      try {
        const remote = reuse ? new Map(reuse.rows.map(row => [row.id, row])) : undefined;
        const missing = audit.examples.filter(example => {
          const hit = assessments?.get(example.id);
          if (hit && hit.word === example.word && hit.sentence === example.sentence) {
            const analysis = usable(hit.analysis);
            // An analysis that cannot be recounted (no sets this time) may be stale: analyze it again.
            if (hit.analysis && !analysis) return true;
            remember(example, analysis ? assessAnalysis(analysis, sets) : hit.result, hit.analysis);
            return false;
          }
          const cached = usable(cache?.get(example.id));
          if (cached) {
            remember(example, assessAnalysis(cached, sets), cached);
            return false;
          }
          const row = remote?.get(example.id);
          if (row?.present != null && row.unknown && row.word.replace(/\s/g, '') === example.word && row.sentence === example.sentence) {
            remember(example, { present: row.present, unknown: row.unknown });
            return false;
          }
          return true;
        });
        // Only new or edited examples reach the server. Each batch is kept as it arrives, so leaving the page
        // part way loses nothing already analyzed.
        if (includeExamples) {
          for (let start = 0; start < missing.length; start += CARD_HEALTH_EXAMPLE_BATCH_SIZE) {
            signal.throwIfAborted();
            const batch = missing.slice(start, start + CARD_HEALTH_EXAMPLE_BATCH_SIZE);
            progress.value = t('cardHealth.sentences') + ' · ' + (start + batch.length) + ' / ' + missing.length;
            try {
              const response = await requestExamples(batch, signal);
              if (response.analysis) cache?.adopt(response.analysis);
              batch.forEach((example, i) => {
                const result = response.results[i];
                if (!result) return;
                const analysis = analysisOf(result);
                if (analysis) cache?.put(example.id, analysis);
                remember(example, { present: result.present, unknown: result.unknown }, analysis);
              });
              void cache?.flush();
            } catch (err) {
              signal.throwIfAborted();
              sentenceError.value = (err as { status?: number } | null)?.status ?? 0;
              break;
            }
          }
        }
      } finally {
        void cache?.flush({ force: true });
      }
      signal.throwIfAborted();
      if (selected.has('difficult')) {
        for (const [id, hit] of next) {
          const row = summaries.get(id);
          if (row && hit.result.present) row.unknown = hit.result.unknown;
        }
      }
      assessments = next;
      checked.value = next.size;
      unverified.value = audit.examples.length - next.size;
      if (!unverified.value) sentenceError.value = null;
    }
    signal.throwIfAborted();
    preview.value = [];
    if (ids.length && !summaries.size) throw new Error('No matching model');
    const result = audit.finish();
    for (const key of selected) {
      if (pending.value.includes(key)) continue;
      for (const issue of result.report[key]) {
        const row = summaries.get(issue.id);
        row?.issues.push({ key, detail: issue.detail });
      }
    }

    // Priority affects read order only, never the order of equally ranked rows.
    rows.value = ids.flatMap(id => summaries.get(id) ?? []).sort((a, b) => b.issues.length - a.issues.length);
    if (queue?.session && !assessments && ids.length <= 10000 && !pending.value.length) {
      queue.session.table = { rows: rows.value, checks: localChecks.value, cache: pageCache.value };
    }
    skipped.value = result.skipped;
    if (manual && controls.value && selected.has('offTarget')) {
      selectedIssue.value = 'offTarget';
      emit('showIssues', 'issues');
    }
  } catch {
    if (!signal.aborted) {
      modelIds.value = null;
      // Preserve the first usable rows on a later batch failure.
      error.value = true;
    }
  } finally {
    if (scan === controller) { checkingSentences.value = false; busy.value = false; scan = null; }
  }
}
function toggle(key: Check) {
  disabled.value = disabled.value.includes(key) ? disabled.value.filter(v => v !== key) : [...disabled.value, key];
}
// The live queue already contains full fields. Show it immediately without
// waiting for the wider collection scan or uploading any sentences.
const localRows = computed(() => {
  const result = new Map<number, HealthRow>();
  const current = profile.value;
  const map = fields.value;
  if (!current || !map || !props.snapshots) return result;
  const local = enabled.value.filter(key => !languageChecks.includes(key) && key !== 'missing');
  const audit = createAudit(current, new Set(local), null);
  for (const snap of Object.values(props.snapshots)) {
    if (!snap) continue;
    const note = snapshotNote(snap);
    audit.inspect(note);
    result.set(note.noteId, summarizeNote(note, map, null));
  }
  const { report } = audit.finish();
  for (const key of local) {
    for (const issue of report[key]) result.get(issue.id)?.issues.push({ key, detail: issue.detail });
  }
  return result;
});

// Keep all 2+ results in memory so a threshold change never sends examples again.
const scanned = computed(() => {
  const result = new Map<number, HealthRow>();
  for (const source of rows.value ?? offlineReport.value?.rows ?? preview.value) {
    const row = offlineReport.value ? { ...source, issues: source.issues.filter(issue =>
      !disabled.value.includes(issue.key) && (issue.key !== 'difficult' || props.canCheckDifficulty)) } : source;
    result.set(row.id, row.unknown && row.unknown.length >= 2 && row.unknown.length < threshold.value
      ? { ...row, issues: row.issues.filter(issue => issue.key !== 'difficult') }
      : row);
  }
  return result;
});
// Count a note once even when it has several issues or also belongs to a queue.
const collection = computed(() => {
  const result = new Map(scanned.value);
  for (const review of props.reviews ?? []) {
    const id = review.id;
    const row = scanned.value.get(id) ?? (props.snapshots?.[id] ? localRows.value.get(id) : undefined);
    result.set(id, {
      id, sentence: '', issues: [], ...row, review, summaryOnly: !row,
      word: row?.word || review.word,
      get reading() { return row?.reading || review.reading || ''; },
    });
  }
  return [...result.values()];
});
function unknownFor(id: number, sentence: string) {
  const row = scanned.value.get(id);
  return row?.sentence === sentence.normalize('NFKC') ? row.unknown : undefined;
}
function clearAnalysis() {
  reset();
  clearAssessments();
  pageCache.value = createHealthCache();
  selectedIssue.value = null;
}
/** The checked row for a note, so the replace dialog can say why the card is here. */
function rowFor(noteId: number): HealthRow | undefined {
  return collection.value.find(row => row.id === noteId);
}
defineExpose({ unknownFor, rowFor, preferences, applyPreferences, clearAnalysis });
const issueView = computed(() => props.view === 'issues');
const selectedIssue = ref<Check | null>(null);
async function filterIssue(issue: Check) {
  emit('showIssues', 'issues');
  await nextTick();
  selectedIssue.value = issue;
}
// Difficult sentences live in Cleanup as one more filter. A card only needs
// attention when it is failed in review, whatever its other issues.
const difficultyView = computed(() => props.view === 'difficult' || (issueView.value && selectedIssue.value === 'difficult'));
const collectionView = computed(() => ['attention', 'due', 'cards', 'difficult'].includes(props.view));
const difficult = computed(() => collection.value.filter(row => row.issues.some(issue => issue.key === 'difficult')));
const affected = computed(() => collection.value.filter(row => row.issues.length));
// A rescued card leaves the list until it fails again: its lapse count never goes down.
const attention = computed(() => collection.value.filter(row =>
  row.review && (!row.review.updatedAt || rescueState(row.review.followUp) === 'attention')));
const due = computed(() => attention.value.filter(row => row.review?.urgency === 0 || row.review?.urgency === 1));
watch(attention, rows => emit('attentionRows', rows), { immediate: true });
watch(() => {
  if (!hasRows.value) return null;
  if (!props.availabilityOf) return attention.value.length;
  let count = 0;
  for (const row of attention.value) {
    const state = props.availabilityOf(row);
    if (state === 'checking') return null;
    if (state === 'ready') count++;
  }
  return count;
}, count => emit('attention', count), { immediate: true });
watch(() => hasRows.value && attention.value.some(row => row.review?.urgency != null) ? due.value.length : null, count => emit('due', count), { immediate: true });
watch(() => offlineReport.value?.checked != null || (difficultyRequested.value && checked.value !== null && rows.value && (!unverified.value || difficult.value.length))
  ? difficult.value.length : null, count => emit('difficult', count), { immediate: true });
// Count the same union as All, independently of pagination or the active tab.
const total = computed(() => {
  if (rows.value && !busy.value && !props.queueScan) return collection.value.length;
  if (!modelIds.value) return hasRows.value ? collection.value.length : null;
  const ids = new Set(modelIds.value);
  if (props.queueScan) {
    for (const id of props.queueScan.ids) ids.add(id);
  }
  for (const review of props.reviews ?? []) {
    if (!props.queueScan || review.status === 'rescued') ids.add(review.id);
  }
  return ids.size;
});
watch(total, count => emit('total', count));
watch(() => hasRows.value ? affected.value.length : null, count => emit('issues', count));
// The summary above the tabs: the whole collection, whatever tab or page is open.
watch(() => hasRows.value && total.value != null
  ? healthOverview(collection.value, new Set(attention.value.map(row => row.id)), total.value) : null,
count => emit('overview', count), { immediate: true });

const sentenceFilter = computed(() => difficultyView.value || (issueView.value && selectedIssue.value === 'offTarget'));
const breakdown = computed(() => {
  const totals = new Map<Check, number>();
  for (const row of affected.value) {
    for (const { key } of row.issues) totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  // Opted-in sentence filters remain discoverable before a scan and at zero.
  const filters = languageChecks.filter(key => key === 'difficult' ? !!fields.value?.sentence.length && !!fields.value.word : enabled.value.includes(key));
  const local = [...totals].filter(([key]) => !languageChecks.includes(key)).sort((a, b) => b[1] - a[1]);
  return [...filters.map(key => [key, totals.get(key) ?? 0] as const), ...local];
});
watch(() => props.view, view => { if (view !== 'issues') selectedIssue.value = null; });
watch(() => selectedIssue.value && breakdown.value.some(([key]) => key === selectedIssue.value), exists => {
  if (exists === false) selectedIssue.value = null;
});
const unfilteredRows = computed(() => {
  if (props.view === 'attention') return attention.value;
  if (props.view === 'due') return due.value;
  if (difficultyView.value) return difficult.value;
  if (props.view === 'cards') return collection.value;
  if (!issueView.value) return collection.value.filter(row => row.review?.status === props.view);
  if (!selectedIssue.value) return affected.value;
  return affected.value.filter(row => row.issues.some(issue => issue.key === selectedIssue.value));
});

const rescueRows = computed(() => ['attention', 'due', 'leeches', 'risk', 'issues'].includes(props.view) ? unfilteredRows.value : null);
watch(rescueRows, rows => emit('candidates', rows ?? []), { immediate: true });
const displayRows = computed(() => rescueRows.value && props.availability
  ? rescueRows.value.filter(props.availability) : unfilteredRows.value);

function cancelCheck() {
  if (autoEnabled.value) paused.value = true;
  reset();
}
watch(autoEnabled, active => {
  if (!active) cancelEdits();
  if (!active && checkingSentences.value) reset();
});

const missingHistory = computed(() => props.view === 'rescued' &&
  props.reviews?.some(row => row.status === 'rescued' && !props.snapshots?.[row.id]));
// Rescue and undo only edit one note. Keep the other rows and the collection
// total in place instead of fetching every Anki field again after each edit.
function cancelEdits() {
  edits.clear();
  for (const controller of editsInFlight.values()) controller.abort();
  editsInFlight.clear();
}
onBeforeUnmount(cancelEdits);
watch(() => props.changedNote, snap => {
  if (!snap) return;
  if (busy.value) edits.set(snap.noteId, snap);
  else void checkEdit(snap);
});
watch(busy, active => {
  if (active) return;
  for (const snap of edits.values()) void checkEdit(snap);
  edits.clear();
});
async function checkEdit(snap: AnkiNoteSnapshot) {
  const previous = scanned.value.get(snap.noteId);
  if (!previous || !rows.value || !profile.value || !fields.value) return;
  editsInFlight.get(snap.noteId)?.abort();
  const note = snapshotNote(snap);
  const updated = summarizeNote(note, fields.value, null);
  const checks = new Set(enabled.value);
  if (difficultyRequested.value || autoEnabled.value) checks.add('difficult');
  const audit = createAudit(profile.value, checks, null);
  audit.inspect(note);
  const { report } = audit.finish();
  for (const key of checks) {
    for (const issue of report[key]) updated.issues.push({ key, detail: issue.detail });
  }
  for (const issue of previous.issues) {
    if (issue.key === 'duplicates' && previous.word === updated.word) updated.issues.push(issue);
  }
  const example = audit.examples[0];
  const hit = assessments?.get(snap.noteId);
  const unchanged = hit && example && hit.word === example.word && hit.sentence === example.sentence;
  if (unchanged) {
    updated.unknown = previous.unknown;
    updated.issues.push(...previous.issues.filter(issue => languageChecks.includes(issue.key)));
  }
  pageCache.value.history.delete(snap.noteId);
  rows.value = rows.value.map(row => row.id === updated.id ? updated : row);
  if (!assessments || unchanged) return;
  assessments.delete(snap.noteId);
  checked.value = assessments.size;
  if (!example) return;
  unverified.value++;
  if (!autoEnabled.value) return;
  const controller = new AbortController();
  editsInFlight.set(snap.noteId, controller);
  const { signal } = controller;
  try {
    const response = await requestExamples([example], signal);
    const [answer] = response.results;
    if (!answer || !rows.value || !assessments || !autoEnabled.value || busy.value) return;
    const result = { present: answer.present, unknown: answer.unknown };
    const analysis = analysisOf(answer);
    assessments.set(example.id, { word: example.word, sentence: example.sentence, result, analysis });
    checked.value = assessments.size;
    unverified.value = Math.max(0, unverified.value - 1);
    if (!unverified.value) sentenceError.value = null;
    audit.assess(example, result);
    const issues = [...updated.issues];
    for (const key of languageChecks) {
      for (const issue of report[key]) issues.push({ key, detail: issue.detail });
    }
    const next = { ...updated, issues, unknown: result.present ? result.unknown : undefined };
    rows.value = rows.value.map(row => row.id === next.id ? next : row);
    if (props.account && response.analysis && analysis) {
      void saveEditedAnalysis(assessmentScope.value, response.analysis, example, analysis);
    }
  } catch (err) {
    if (!signal.aborted) sentenceError.value = (err as { status?: number } | null)?.status ?? 0;
  } finally {
    if (editsInFlight.get(snap.noteId) === controller) editsInFlight.delete(snap.noteId);
  }
}
watch(() => props.refresh, reset);
watch(() => props.queueScan, queue => {
  if (!queue) return;
  scan?.abort();
  scan = null;
  busy.value = false;
  if (autoEnabled.value || collectionView.value || issueView.value || modelIds.value || rows.value) void run();
  else reset();
});
watch([() => props.view, () => props.offline, () => props.indexing, () => props.mobile, storageKey, () => props.decks, () => props.refresh, () => props.vocabularyRevision, () => props.known, () => props.canCheckDifficulty, fields, missingHistory, autoEnabled, busy, disabled],
  () => {
    if (!import.meta.client || props.mobile || props.offline || props.indexing) return;
    if (busy.value || error.value || !profile.value?.model || !fields.value?.word) return;
    if (autoEnabled.value && (!rows.value || !difficultyRequested.value)) void run();
    else if (!rows.value && (issueView.value || collectionView.value || (props.view === 'rescued' && missingHistory.value))) void run();
  }, { immediate: true, flush: 'post' });
const needsMapping = computed(() => !profile.value?.model || !fields.value?.word);
const showMapping = computed(() => needsMapping.value && !props.mobile && !props.offline && (!props.indexing || !!props.queueScan));
const firstRead = computed(() => !showMapping.value && !displayRows.value.length && !rows.value &&
  (props.awaitingSource || props.indexing || busy.value) && (collectionView.value || issueView.value));
const missingDisplayFields = computed(() => {
  if (!fields.value || needsMapping.value) return [];
  const missing: string[] = [];
  if (!fields.value.image.length) missing.push(t('searchpage.main.buttons.image'));
  if (!fields.value.sentence.length) missing.push(t('searchpage.main.buttons.jpsentence'));
  if (!fields.value.wordAudio.length) missing.push(t('searchpage.main.buttons.wordaudio'));
  if (!fields.value.sentenceAudio.length) missing.push(t('searchpage.main.buttons.audio'));
  return missing;
});
const showPartialMapping = computed(
  () =>
    !controls.value &&
    !showMapping.value &&
    !props.mobile &&
    !props.offline &&
    !firstRead.value &&
    missingDisplayFields.value.length > 0 &&
    displayRows.value.length > 0,
);
</script>

<template>
  <section class="space-y-5" data-testid="health-checks">
    <fieldset v-if="issueView && breakdown.length" :aria-label="t('cardHealth.checks')"
      class="issue-breakdown flex flex-wrap gap-2" data-testid="issue-breakdown">
      <button type="button" class="nd-btn !h-8 !px-3 !text-xs" :aria-pressed="!selectedIssue"
        data-testid="issue-all" @click="selectedIssue = null">
        {{ t('cardHealth.allIssues') }}
      </button>
      <button v-for="[key, count] in breakdown" :key="key" type="button" :data-testid="'issue-' + key"
        class="nd-btn !h-auto min-h-8 max-w-full !whitespace-normal !px-3 !py-1 !text-xs"
        :aria-pressed="selectedIssue === key" @click="selectedIssue = selectedIssue === key ? null : key">
        {{ label(key) }}
        <span v-if="!languageChecks.includes(key) || count || (checked !== null && !unverified)" class="tabular-nums text-ink-muted">{{ count }}</span>
        <span v-else class="text-ink-muted">{{ t('cardHealth.unavailable') }}</span>
      </button>
    </fieldset>
    <div v-if="difficultyView && !mobile && !available('difficult')" class="nd-settings-group p-4 text-sm">
      <NuxtLink v-if="!canCheckDifficulty" class="nd-btn" :to="localePath('/plus') + '#support'">{{ t('cardHealth.plusRescues') }}</NuxtLink>
      <p v-else>{{ t(known ? 'cardHealth.noExamples' : 'cardHealth.needVocabulary') }}</p>
    </div>
    <div v-else-if="sentenceFilter && !mobile && !offlineReport" class="nd-settings-group flex flex-wrap items-center justify-between gap-3 px-5 py-4"
      data-testid="sentence-results">
      <div class="min-w-0 flex-1 basis-56">
        <p v-if="difficultyView" class="nd-settings-row-title">{{ threshold }}+ {{ t('cardHealth.unfamiliar') }}</p>
        <p v-if="checked && (!difficultyView || difficultyRequested)" class="nd-settings-row-desc" role="status">
          {{ t('cardHealth.sentenceResults', { checked, found: displayRows.length }) }}
        </p>
        <p v-else-if="checked === 0 && !unverified" class="nd-settings-row-desc" role="status">{{ t('cardHealth.noExamples') }}</p>
        <p v-if="sentenceError !== null" role="alert" class="nd-settings-row-desc">
          {{ sentenceError === 429 ? t('errors.rateLimited') : sentenceError === 422 ? t('cardHealth.needVocabulary') : t('cardHealth.analysisFailed') }}
        </p>
        <p v-if="unverified" class="nd-settings-row-desc" role="status">{{ t('cardHealth.unchecked', { n: unverified }) }}</p>
        <p v-if="!autoEnabled && !checkingSentences && (checked === null || unverified || (difficultyView && !difficultyRequested))" class="nd-settings-row-desc">{{ t('cardHealth.privacy') }}</p>
      </div>
      <button v-if="checkingSentences" type="button" class="nd-btn" @click="cancelCheck">{{ t('common.cancel') }}</button>
      <button v-else-if="checked === null || unverified || (difficultyView && !difficultyRequested)" type="button" class="nd-btn-accent" data-testid="check-sentences"
        :disabled="busy || indexing || offline" @click="run(true)">
        {{ sentenceError !== null ? t('searchErrors.retry') : t('cardHealth.checkSentences') }}
      </button>
    </div>
    <p v-if="offlineReport?.unverified && sentenceFilter" role="status" class="nd-settings-row-desc">
      {{ t('cardHealth.unchecked', { n: offlineReport.unverified }) }}
    </p>
    <!-- While the first read loads, the filters sit above its loading rows, where the list will be. -->
    <div v-if="$slots.filters && !controls && firstRead" class="flex flex-wrap items-center justify-end gap-2">
      <slot name="filters" />
    </div>
    <template v-if="controls || collectionView || issueView">
      <div v-if="firstRead" class="nd-settings-group" aria-busy="true" data-testid="health-first-read">
        <!-- The first read of a large collection takes a while: say what is happening and how far it got. -->
        <div class="nd-settings-item flex items-center gap-2 text-sm text-ink-muted" role="status">
          <span class="size-2 shrink-0 rounded-full bg-emerald-400 motion-safe:animate-pulse" aria-hidden="true" />
          {{ t(indexing && !queueScan ? 'vocabulary.ankiDetect.checking' : 'cardHealth.readingCards') }}
          <span v-if="progressLabel" class="ms-auto tabular-nums text-ink" data-testid="first-read-progress">{{ progressLabel }}</span>
        </div>
        <div v-for="n in 5" :key="n" aria-hidden="true" class="nd-settings-item flex items-center gap-5 motion-safe:animate-pulse">
          <div class="w-1/4 space-y-2">
            <div class="h-3 w-2/3 rounded bg-surface-lift" />
            <div class="h-2 w-1/2 rounded bg-surface-lift" />
          </div>
          <div class="h-[4.5rem] w-32 shrink-0 rounded-lg bg-surface-lift" />
          <div class="h-3 flex-1 rounded bg-surface-lift" />
          <div class="size-7 rounded-lg bg-surface-lift" />
        </div>
      </div>
      <p v-else-if="mobile && (controls || displayRows.length)" class="nd-settings-row-desc">{{ t('mining.leeches.mobileOfflineHint') }}</p>
      <CardHealthSetup v-else-if="showMapping && !displayRows.length" step="mapping" />
      <UiCallout
        v-else-if="showMapping"
        variant="warning"
        :title="t('cardHealth.chooseFields')"
        data-testid="health-mapping-callout"
        class="mb-4"
      >
        <p>{{ t('cardHealth.needMapping') }}</p>
        <template #actions>
          <NuxtLink class="nd-btn shrink-0" :to="localePath('/tools/anki')">{{ t('mining.leeches.openAnkiSetup') }}</NuxtLink>
        </template>
      </UiCallout>
      <CardHealthSetup v-else-if="(view === 'cards' || view === 'attention' || view === 'due') && !collection.length && !offline && !mobile && !busy && !indexing && !error && rows && !displayRows.length" step="empty" />
      <UiCallout
        v-if="showPartialMapping"
        variant="warning"
        :title="t('cardHealth.partialMappingTitle')"
        data-testid="health-partial-mapping"
        class="mb-4"
      >
        <!-- biome-ignore lint/a11y/noHeaderScope: vue-i18n scope, not a table header -->
        <i18n-t keypath="cardHealth.partialMappingBody" tag="p" scope="global">
          <template #fields>
            <span class="inline-flex flex-wrap items-center gap-1 align-baseline">
              <code
                v-for="field in missingDisplayFields"
                :key="field"
                class="rounded bg-white/15 px-1.5 py-0.5 font-mono text-xs font-medium text-white"
              >{{ field }}</code>
            </span>
          </template>
        </i18n-t>
        <template #actions>
          <NuxtLink class="nd-btn shrink-0" :to="localePath('/tools/anki')">{{ t('mining.leeches.openAnkiSetup') }}</NuxtLink>
        </template>
      </UiCallout>
      <UiCallout
        v-if="error && !firstRead && !offline && !indexing"
        variant="danger"
        role="alert"
        :title="t('cardHealth.failedTitle')"
        data-testid="health-scan-failed"
        class="mb-4"
      >
        <p>{{ t('cardHealth.failed') }}</p>
        <template #actions>
          <button type="button" class="nd-btn shrink-0" :disabled="indexing" @click="run()">{{ t('searchErrors.retry') }}</button>
        </template>
      </UiCallout>
      <p v-if="pending.length" role="status" class="nd-settings-row-desc">
        {{ t('cardHealth.unavailable') }} · {{ pending.filter(key => enabled.includes(key)).map(label).join(', ') }}
      </p>
      <p v-if="skipped && issueView" class="nd-settings-row-desc">{{ t('cardHealth.skipped', { n: skipped }) }}</p>
    </template>
    <div v-if="$slots.filters && !controls && !firstRead && !(displayRows.length || (issueView && !sentenceFilter && rows?.length && affected.length) || view === 'rescued')" class="flex flex-wrap items-center justify-end gap-2">
      <slot name="filters" />
    </div>
    <!-- One list at a time: while the first read shows its loading rows, nothing else stands in for the list. -->
    <div v-if="!firstRead && !issueView && rescueRows?.length && !displayRows.length && availabilityPending"
      class="nd-settings-group" aria-busy="true" data-testid="availability-pending">
      <div v-for="n in 5" :key="n" aria-hidden="true" class="nd-settings-item flex items-center gap-5 motion-safe:animate-pulse">
        <div class="w-1/4 space-y-2">
          <div class="h-3 w-2/3 rounded bg-surface-lift" />
          <div class="h-2 w-1/2 rounded bg-surface-lift" />
        </div>
        <div class="h-[4.5rem] w-32 shrink-0 rounded-lg bg-surface-lift" />
        <div class="h-3 flex-1 rounded bg-surface-lift" />
        <div class="size-7 rounded-lg bg-surface-lift" />
      </div>
    </div>
    <p v-else-if="!firstRead && !issueView && rescueRows?.length && !displayRows.length && availabilityMessage" role="status"
      class="nd-settings-group p-6 text-center text-sm text-ink-muted">{{ availabilityMessage }}</p>
    <p v-else-if="((issueView && !affected.length && !sentenceFilter) || ((view === 'attention' || view === 'due') && collection.length && !displayRows.length) || (difficultyView && offlineReport?.checked != null && !offlineReport.unverified && !difficult.length)) && hasRows && !error && !busy && !indexing" class="nd-settings-group p-6 text-center text-sm text-ink-muted" role="status">
      {{ t('cardHealth.noIssues') }}
    </p>
    <CardHealthTable :initial-note="initialNote" v-else-if="!controls && (displayRows.length || (issueView && !sentenceFilter && rows?.length && affected.length) || view === 'rescued')" :key="view"
      :availability-of="issueView ? availabilityOf : undefined" :offline="offline || mobile" :progress-filter="progressFilter" @rescue="$emit('rescue', $event)" :preference-key="storageKey + ':' + view" :cache="pageCache" :indexing="indexing" :view="view" :rows="displayRows" :model="profile?.model ?? ''" :selected-issue="selectedIssue" :undo-disabled="undoDisabled"
      @filter-issue="filterIssue" @sequence="$emit('sequence', $event)" @open="$emit('open', $event)" @review="(id, sequence) => $emit('review', id, sequence)"
      @undo="$emit('undo', $event)" @page="visibleNotes = $event" @visible="(ids, recent, historyIds) => $emit('visible', ids, recent, historyIds)" @stop="$emit('stop')">
      <template #summary><slot name="summary" /></template>
      <template #filters><slot name="filters" /></template>
    </CardHealthTable>
    <template v-if="controls">
      <slot name="preferences" />
      <section class="nd-settings-section" data-testid="difficulty-settings">
        <h3 class="nd-settings-section-label">{{ t('cardHealth.difficult') }}</h3>
        <div class="nd-settings-group">
          <NuxtLink v-if="!canCheckDifficulty" :to="localePath('/plus') + '#support'"
            class="nd-settings-item flex items-center justify-between gap-3" data-testid="difficulty-plus">
            <span class="nd-settings-row-title">{{ t('cardHealth.autoCheck') }}</span>
            <span class="nd-btn !h-7 text-xs">Nadeshiko Plus</span>
          </NuxtLink>
          <template v-else>
            <div class="nd-settings-item">
              <button type="button" class="flex w-full items-center gap-3 text-start enabled:cursor-pointer"
                role="switch" data-testid="auto-difficulty" :aria-checked="automatic" @click="automatic = !automatic"
                :disabled="!automatic && !available('difficult')">
                <span class="min-w-0 flex-1 break-words">
                  <span class="nd-settings-row-title block">{{ t('cardHealth.autoCheck') }}</span>
                  <span class="nd-settings-row-desc block">{{ t(!known ? 'cardHealth.needVocabulary' : !available('difficult') ? 'cardHealth.noExamples' : 'cardHealth.privacy') }}</span>
                </span>
                <span class="nd-settings-switch" aria-hidden="true" :aria-checked="automatic" />
              </button>
            </div>
            <div class="nd-settings-item flex items-center justify-between gap-3">
              <span class="nd-settings-row-title">{{ t('cardHealth.threshold') }}</span>
              <UiSelectMenu v-model="threshold" test-id="difficulty-threshold" align="end" :label="t('cardHealth.threshold')"
                :options="thresholds.map(n => ({ value: n, label: `${n}+` }))" />
            </div>
          </template>
        </div>
      </section>
      <section v-if="visibleChecks.length" class="nd-settings-section">
        <h3 class="nd-settings-section-label">{{ t('cardHealth.content') }}</h3>
        <div class="nd-settings-group">
          <div v-for="key in visibleChecks" :key="key" class="nd-settings-item">
            <button class="flex w-full items-center gap-3 text-start enabled:cursor-pointer disabled:cursor-default"
              role="switch" :aria-checked="enabled.includes(key)" type="button" :disabled="busy || !available(key)" @click="toggle(key)">
              <span class="min-w-0 flex-1 break-words">
                <span class="nd-settings-row-title block">{{ label(key) }}</span>
                <span v-if="!available(key)" class="nd-settings-row-desc block">{{ t('cardHealth.needVocabulary') }}</span>
              </span>
              <span class="nd-settings-switch" aria-hidden="true" :aria-checked="enabled.includes(key)" />
            </button>
          </div>
          <div v-if="sendsExamples && !mobile" class="nd-settings-item flex flex-wrap items-center justify-between gap-3">
            <div class="min-w-0 flex-1 basis-48">
              <p class="nd-settings-row-title">{{ t('cardHealth.checkHint') }}</p>
              <p class="nd-settings-row-desc">{{ t('cardHealth.privacy') }}</p>
            </div>
            <button v-if="checkingSentences" type="button" class="nd-btn" @click="cancelCheck">{{ t('common.cancel') }}</button>
            <button v-else type="button" class="nd-btn-accent" data-testid="check-sentences" :disabled="indexing || busy || offline" @click="run(true)">
              {{ t('cardHealth.checkSentences') }}
            </button>
          </div>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.issue-breakdown button[aria-pressed="true"] {
  color: var(--ink);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  border-color: color-mix(in srgb, var(--accent) 65%, transparent);
}
</style>
