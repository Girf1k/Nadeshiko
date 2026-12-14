<script setup lang="ts">
import { ankiStore, rescueFields, type AnkiNoteSnapshot, type AnkiProfile } from '~/stores/anki';
import { escapeCardText, readCardDesign, renderedDesign } from '~/utils/ankiCardPreview';
import type { SearchResult } from '~/types/search';
import AnkiCardFace from './AnkiCardFace.vue';
import AnkiPreviewLayout from './AnkiPreviewLayout.vue';

const props = defineProps<{
  snapshot: AnkiNoteSnapshot;
  fields: AnkiProfile['fields'];
  clip: SearchResult;
  removeTag: boolean;
}>();
const anki = ankiStore();
const { t } = useI18n();
const { mediaName } = useMediaName();
const model = shallowRef<ReturnType<typeof readCardDesign>>(null);
const loading = ref(true);
const back = ref(true);
const expanded = defineModel<boolean>('expanded', { default: false });
const index = ref(0);
const fresh = shallowRef<AnkiNoteSnapshot>();
const source = computed(() => fresh.value ?? props.snapshot);
const native = computed(() => source.value.renderedCards);
watch(() => props.snapshot.noteId, async (id, _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
  index.value = 0;
  model.value = null;
  fresh.value = undefined;
  loading.value = true;
  const modelName = props.snapshot.modelName;
  const actions = ['modelTemplates', 'modelStyling'].map(action => ({ action, version: 6, params: { modelName } }));
  const [response, note] = await Promise.all([
    anki.executeAction('multi', { actions }, { silent: true, signal }).catch(() => null),
    anki.getNoteSnapshot(id, signal, true).catch(() => null),
  ]);
  if (controller.signal.aborted) return;
  loading.value = false;
  model.value = readCardDesign(response);
  if (note?.noteId === id && note.modelName === modelName) fresh.value = note;
}, { immediate: true });

const changes = computed(() => {
  const { segment } = props.clip;
  const { fieldsNew } = rescueFields(source.value.fields, props.fields, props.clip, {
    image: { result: segment.urls?.imageUrl },
    audio: { result: segment.urls?.audioUrl ? segment.publicId + '.mp3' : null },
  }, mediaName(props.clip.media));
  return Object.fromEntries(Object.entries(fieldsNew).filter(([key, value]) => source.value.fields[key] !== value));
});
function fieldText(value = '') {
  return value.replace(/<img\b[^>]*>/gi, t('mining.leeches.previewImage'))
    .replace(/\[sound:[^\]]+\]/gi, t('mining.leeches.previewAudio')).replace(/<[^>]*>/g, '').trim() || '—';
}
const current = computed(() => native.value?.length ? renderedDesign(native.value, model.value) : model.value);
const pair = computed(() => {
  const original = current.value?.cards[index.value];
  const ord = original?.rendered?.ord ?? index.value;
  const templates = model.value?.cards;
  const proposed = templates?.[ord] ?? (templates?.length === 1 ? templates[0] : null);
  if (!original || !proposed) return [];
  const values = (updated: boolean) => {
    const { fields, tags, modelName } = source.value;
    const data = new Map(Object.entries(updated ? { ...fields, ...changes.value } : fields));
    data.set('Type', escapeCardText(modelName));
    data.set('Tags', escapeCardText(tags.filter(tag => !updated || !props.removeTag || tag.toLowerCase() !== 'leech').join(' ')));
    return data;
  };
  return [
    { label: t('mining.leeches.beforeLabel'), card: original, values: values(false), ordinal: ord + 1 },
    { label: t('mining.leeches.afterLabel'), card: proposed, values: values(true), ordinal: ord + 1 },
  ];
});
</script>

<template>
  <section class="flex flex-col md:flex-auto md:min-h-0" data-testid="rescue-comparison">
    <div v-if="loading" class="flex flex-1 flex-col gap-4 motion-safe:animate-pulse" role="status" :aria-label="t('common.loading')">
      <div class="h-8 w-40 rounded-lg bg-surface-lift" />
      <div class="grid flex-1 gap-5 md:grid-cols-2 md:gap-8">
        <div v-for="i in 2" :key="i" class="nd-settings-group min-h-[clamp(17rem,42dvh,32rem)] md:min-h-0" />
      </div>
    </div>
    <AnkiPreviewLayout v-else-if="pair.length && model" :class="{ 'flex-auto': !expanded }" v-model:back="back" v-model:expanded="expanded" :label="t('cardHealth.compare')">
      <template #templates>
        <select v-if="current && current.cards.length > 1" v-model.number="index" class="nd-select !h-8 min-w-0 max-w-full truncate sm:max-w-60"
          :aria-label="t('accountSettings.anki.preview')">
          <option v-for="(card, i) in current.cards" :key="i" :value="i">{{ card.name }}</option>
        </select>
      </template>
      <template #default="{ night }">
        <div class="grid gap-5 md:grid-cols-2 md:gap-8" :class="expanded ? 'min-h-0 flex-1 overflow-y-auto' : 'flex-auto pt-2 md:min-h-0'">
          <div v-for="(side, position) in pair" :key="side.label" class="nd-settings-group flex min-w-0 flex-col gap-3 p-3 sm:p-4">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-sm font-medium" :class="position ? 'text-ink' : 'text-ink-muted'">{{ side.label }}</h3>
              <slot name="audio" :original="position === 0" />
            </div>
            <AnkiCardFace :label="side.label" :back="back" :night="night" :css="model.css" :card="side.card" :ordinal="side.ordinal" :values="side.values"
              :class="expanded ? 'h-[60dvh] md:h-auto md:flex-1' : 'h-[clamp(17rem,42dvh,32rem)] md:h-auto md:min-h-32 md:flex-1'" />
          </div>
        </div>
      </template>
    </AnkiPreviewLayout>
    <div v-else class="nd-settings-group space-y-3 p-4 text-sm text-ink-muted">
      <p>{{ t('accountSettings.anki.previewHint') }}</p>
      <div v-for="(value, key) in changes" :key="key" class="space-y-1 break-words">
        <h4 class="font-medium text-ink">{{ key }}</h4>
        <p>{{ t('mining.leeches.beforeLabel') }} · {{ fieldText(source.fields[key]) }}</p>
        <p class="text-ink">{{ t('mining.leeches.afterLabel') }} · {{ fieldText(value) }}</p>
      </div>
    </div>
  </section>
</template>
