<script setup lang="ts">
import { onClickOutside, onKeyStroke } from '@vueuse/core';
import {
  mdiCheck,
  mdiCheckCircle,
  mdiChevronDown,
  mdiCheckCircleOutline,
  mdiEyeOff,
  mdiSeedOutline,
  mdiSprout,
} from '@mdi/js';
import type { VocabStateName } from '~/composables/useVocabulary';

/**
 * The reader's state for one JMdict word, as an icon in the entry's top-right actions: its colour is the state, as
 * Yomitan colours its note button by the Anki card's. It opens a short menu, below and to the left. Sized to the
 * definition box's buttons (`entry`) or the word card's (`card`).
 */
const props = withDefaults(defineProps<{ wordId: number; where: string; size?: 'entry' | 'card' }>(), {
  size: 'card',
});
const emit = defineEmits<{ changed: [state: VocabStateName | null] }>();

const { t } = useI18n();
const { wordStates, sessionOverrides, loadWordState, markWord } = useVocabulary();

type Shown = VocabStateName | 'covered';
const MARKS = ['known', 'learning', 'new', 'ignored'] as const;

const open = ref(false);
const root = ref<HTMLElement | null>(null);
onClickOutside(root, () => {
  open.value = false;
});
onKeyStroke('Escape', () => {
  open.value = false;
});

watch(
  () => props.wordId,
  (id) => {
    open.value = false;
    void loadWordState(id);
  },
  { immediate: true },
);

const info = computed(() => wordStates.value[props.wordId]);
const state = computed<Shown | null>(() => {
  const override = sessionOverrides.value[props.wordId];
  if (override) return override;
  return info.value?.state ?? null;
});
const canClear = computed(() => Boolean(info.value?.manual));

const ICONS: Record<Shown, string> = {
  unknown: mdiCheckCircleOutline,
  known: mdiCheckCircle,
  covered: mdiCheckCircleOutline,
  learning: mdiSprout,
  new: mdiSeedOutline,
  ignored: mdiEyeOff,
};

function label(s: Shown): string {
  return t(`vocabulary.wordState.${s}`);
}

const buttonLabel = computed(() => (state.value ? label(state.value) : t('vocabulary.wordsTable.markAs')));

function choose(next: VocabStateName | null) {
  open.value = false;
  if (next !== null && next === state.value) return;
  void markWord(props.wordId, next, props.where);
  emit('changed', next);
}
</script>

<template>
  <span ref="root" class="word-state" data-testid="word-state">
    <button
      type="button"
      class="word-state__btn"
      :class="[`is-${state ?? 'unknown'}`, `size-${size}`]"
      :aria-expanded="open"
      aria-haspopup="menu"
      :aria-label="buttonLabel"
      :title="buttonLabel"
      data-testid="word-state-button"
      @click.stop="open = !open"
    >
      <template v-if="size === 'entry'">
        <span class="word-state__dot" aria-hidden="true" />
        <span>{{ buttonLabel }}</span>
        <svg class="word-state__chevron" viewBox="0 0 24 24" aria-hidden="true"><path :d="mdiChevronDown" fill="currentColor" /></svg>
      </template>
      <svg v-else class="word-state__icon" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICONS[state ?? 'unknown']" fill="currentColor" /></svg>
    </button>
    <span v-if="open" class="word-state__menu" role="menu" data-testid="word-state-menu">
      <button
        v-for="s in MARKS"
        :key="s"
        type="button"
        role="menuitemradio"
        :aria-checked="state === s"
        class="word-state__item"
        :data-testid="`word-state-${s}`"
        @click.stop="choose(s)"
      >
        <svg class="word-state__icon" :class="`is-${s}`" viewBox="0 0 24 24" aria-hidden="true"><path :d="ICONS[s]" fill="currentColor" /></svg>
        <span class="flex-1">{{ label(s) }}</span>
        <UiBaseIcon v-if="state === s" :path="mdiCheck" size="14" w="w-3.5" h="h-3.5" />
      </button>
      <template v-if="canClear">
        <span class="word-state__sep" />
        <button
          type="button"
          role="menuitem"
          class="word-state__item text-ink-muted"
          data-testid="word-state-clear"
          @click.stop="choose(null)"
        >
          {{ t('vocabulary.wordState.clear') }}
        </button>
      </template>
    </span>
  </span>
</template>

<style scoped>
.word-state {
  position: relative;
  display: inline-flex;
}

/* Icon-only, like the buttons beside it; the icon's colour is the state. */
.word-state__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  color: var(--tint);
  transition: background-color 0.12s ease, border-color 0.12s ease;
}
/* The definition box's header: a labelled button, the state as a dot, so it reads as an action and not a tag. */
.word-state__btn.size-entry {
  gap: 7px;
  height: 32px;
  padding: 0 10px 0 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
}
.word-state__btn.size-entry:hover,
.word-state__btn.size-entry:focus-visible,
.word-state__btn.size-entry[aria-expanded='true'] {
  background: var(--surface-hover);
}
.word-state__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--tint);
}
.word-state__chevron {
  width: 16px;
  height: 16px;
  color: var(--ink-faint);
}
/* The word card's corner: bare 16px icons, as the note actions beside it. */
.word-state__btn.size-card {
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 4px;
  background: transparent;
}
.word-state__btn.size-card:focus-visible,
.word-state__btn.size-card[aria-expanded='true'] {
  background: var(--surface-lift);
}

.word-state__icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--tint);
}

/* A new word's icon stays quiet: it is an offer to mark it, not news. */
.is-unknown {
  --tint: var(--ink-faint);
}
.is-known,
.is-covered {
  --tint: rgb(34 197 94);
}
.is-learning {
  --tint: rgb(var(--c-brand));
}
/* On an Anki card not reviewed yet: still unknown for i+N, so quieter than learning. */
.is-new {
  --tint: rgb(167 139 250);
}
.is-ignored {
  --tint: rgb(245 158 11);
}

.word-state__menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 50;
  display: block;
  min-width: 160px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.35);
}

.word-state__item {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ink);
  font-size: 13px;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
}
.word-state__item:hover,
.word-state__item:focus-visible {
  background: var(--surface-lift);
}

.word-state__sep {
  display: block;
  height: 1px;
  margin: 4px 2px;
  background: var(--line);
}
</style>
