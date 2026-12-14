<script setup lang="ts">
import { mdiBookOpenVariant, mdiCheck, mdiMagnify, mdiPlus } from '@mdi/js';

type Marker = { name: string; label: string; icon: string; group: string };
const props = defineProps<{
  entries: Marker[];
  dictionaries: { name: string; slug: string }[];
  value: string;
}>();
const emit = defineEmits<{ pick: [name: string] }>();
const { t } = useI18n();
const search = ref('');
const category = ref('word');
const cursor = ref(0);
const input = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);
const id = useId();

// Alternate search terms are discovery aids. Always insert the native marker.
const aliases: Record<string, string> = {
  word: 'expression term',
  'word-surface': 'cloze-body',
  'word-reading-hiragana': 'reading',
  'word-furigana': 'furigana',
  'word-audio': 'audio pronunciation',
  definition: 'glossary',
  'definition-first': 'glossary',
  'sentence-jp': 'sentence',
  image: 'screenshot picture',
  'word-pitch': 'pitch-accent',
};
const categories = computed(() => [
  { key: 'word', title: t('accountSettings.anki.selectedWordGroup') },
  { key: 'sentence', title: t('accountSettings.anki.sentenceGroup') },
  ...(props.dictionaries.length ? [{ key: 'dictionary', title: t('accountSettings.anki.dictionaryGroup') }] : []),
]);
const all = computed(() => [
  ...props.entries,
  ...props.dictionaries.map(({ name, slug }) => ({
    name: 'definition:' + slug, label: name, group: 'dictionary', icon: mdiBookOpenVariant,
  })),
]);
function normalize(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f{}]/g, '').replace(/[-_]+/g, ' ').trim();
}
const query = computed(() => normalize(search.value));
const results = computed(() => {
  if (!query.value) return all.value.filter(entry => entry.group === category.value);
  const words = query.value.split(/\s+/);
  const score = (entry: Marker) => {
    const terms = [entry.name, entry.label, aliases[entry.name] ?? ''].map(normalize);
    if (terms.includes(query.value)) return 0;
    if (terms.some(term => term.startsWith(query.value))) return 1;
    return words.every(word => terms.some(term => term.includes(word))) ? 2 : 3;
  };
  return all.value.map(entry => ({ entry, rank: score(entry) })).filter(row => row.rank < 3)
    .sort((a, b) => a.rank - b.rank).map(row => row.entry);
});
watch(results, () => {
  cursor.value = 0;
  if (list.value) list.value.scrollTop = 0;
});

function chooseCategory(key: string) {
  category.value = key;
  search.value = '';
  input.value?.focus({ preventScroll: true });
}

function move(step: number) {
  if (!results.value.length) return;
  cursor.value = (cursor.value + step + results.value.length) % results.value.length;
  list.value?.querySelectorAll('button')[cursor.value]?.scrollIntoView?.({ block: 'nearest' });
}
function pick(index: number) {
  const entry = results.value[index];
  if (!entry) return;
  cursor.value = index;
  emit('pick', entry.name);
  input.value?.focus({ preventScroll: true });
  input.value?.select();
}
onMounted(() => {
  // Opening by editing the raw template must leave the caret in the field.
  if (!document.activeElement?.matches('.template-input > input')) {
    input.value?.focus({ preventScroll: true });
  }
});
</script>

<template>
  <div data-nd-keep-open class="flex max-h-[min(25rem,55dvh)] flex-col gap-1.5" data-testid="anki-marker-picker">
    <div class="relative shrink-0">
      <UiBaseIcon :path="mdiMagnify" size="16" class="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
      <input ref="input" v-model="search" type="search" role="combobox" aria-autocomplete="list" aria-expanded="true"
        :aria-controls="id" :aria-activedescendant="results.length ? id + '-' + cursor : undefined"
        data-testid="anki-marker-search" class="nd-input !h-9 !ps-8 !text-sm"
        :placeholder="$t('accountSettings.anki.searchMarkers')" :aria-label="$t('accountSettings.anki.searchMarkers')"
        autocomplete="off" :spellcheck="false" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)"
        @keydown.enter.prevent="!$event.isComposing && pick(cursor)" />
    </div>
    <div class="nd-settings-segments nd-settings-inset shrink-0">
      <button v-for="group in categories" :key="group.key" type="button" :data-testid="'anki-category-' + group.key"
        :aria-pressed="!query && category === group.key"
        class="min-w-0 flex-1 !px-1"
        @click="chooseCategory(group.key)">{{ group.title }}</button>
    </div>
    <div :id="id" ref="list" role="listbox" :aria-label="$t('accountSettings.anki.addContent')"
      class="min-h-0 overflow-y-auto overscroll-contain">
      <button v-for="(entry, index) in results" :id="id + '-' + index" :key="entry.name"
        type="button" tabindex="-1" role="option" :aria-selected="cursor === index"
        :data-testid="entry.group === 'dictionary' ? 'anki-dictionary-option' : 'anki-marker-option'"
        :data-marker="entry.name" :title="entry.label + ' · {' + entry.name + '}'"
        class="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-start text-[13px] text-ink hover:bg-surface-lift"
        :class="{ 'bg-surface-lift': cursor === index }"
        @pointermove="cursor = index" @click="pick(index)">
        <span class="flex size-6 shrink-0 items-center justify-center rounded-md bg-surface-lift text-ink-muted">
          <UiBaseIcon :path="entry.icon" size="15" />
        </span>
        <span class="min-w-0 flex-1 break-words leading-4">{{ entry.label }}</span>
        <code class="max-w-[45%] truncate text-[11px] text-ink-muted" dir="ltr">{{ '{' + entry.name + '}' }}</code>
        <UiBaseIcon v-if="value.includes('{' + entry.name + '}')" :path="mdiCheck" size="14" class="shrink-0 text-emerald-500" />
        <UiBaseIcon v-else :path="mdiPlus" size="14" class="shrink-0 text-ink-faint" />
      </button>
    </div>
    <p v-if="!results.length" role="status" class="px-2 py-5 text-center text-sm text-ink-muted">
      {{ $t('accountSettings.anki.noMarkers') }}
    </p>
  </div>
</template>
