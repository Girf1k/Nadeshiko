<script setup lang="ts">
import { ankiStore } from '~/stores/anki';
import { cardDocument, prepareCard, type AnkiTemplate } from '~/utils/ankiCardPreview';

const props = defineProps<{
  back: boolean;
  night: boolean;
  label?: string;
  card: AnkiTemplate;
  css: string;
  values: Map<string, string>;
  ordinal: number;
  images?: ReadonlyMap<string, string>;
}>();
const anki = ankiStore();
const prepared = computed(() => prepareCard(props.card, props.css, props.values, props.back, props.ordinal));
const media = shallowRef(new Map<string, string>());

// A profile change remounts the viewer. Only fetch flat media filenames actually referenced by this face.
const requested = computed(() => JSON.stringify(prepared.value.files.filter(file => !props.images?.has(file))));
watch(requested, async (_, __, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const files = prepared.value.files.filter(file => !props.images?.has(file));
  const loaded = new Map<string, string>();
  let bytes = 0;
  for (const file of files) {
    const cached = media.value.get(file);
    if (cached) {
      loaded.set(file, cached);
      bytes += cached.length;
    }
  }
  const pending = files.filter(file => !loaded.has(file));
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
  async function load() {
    while (!signal.aborted && bytes < 32000000) {
      const file = pending.shift();
      if (!file) return;
      const url = await anki.retrieveMediaDataUrl(file, signal).catch(() => null);
      if (!url || signal.aborted || bytes + url.length > 32000000) continue;
      bytes += url.length;
      loaded.set(file, url);
    }
  }
  await Promise.all([load(), load(), load()]);
  if (!controller.signal.aborted) media.value = loaded;
}, { immediate: true });

const srcdoc = computed(() => cardDocument(prepared.value, props.ordinal, props.night,
  new Map([...media.value, ...(props.images ?? [])])));
</script>

<template>
  <iframe sandbox="" referrerpolicy="no-referrer" :title="label || card.name" :srcdoc="srcdoc"
    class="block min-h-0 w-full rounded-lg border-0" />
</template>
