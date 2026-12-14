<script setup lang="ts">
import { mdiCheck } from '@mdi/js';

/**
 * One choice in the Themes settings: a small drawing of the site in that theme (header, a card with two lines of
 * text and an accent button) above its name. `split` draws a second theme over the lower-right half, for "Match my
 * device".
 */
export interface ThemePreviewPalette {
  background: string;
  surface: string;
  header: string;
  ink: string;
  accent: string;
  line: string;
}

defineProps<{
  palette: ThemePreviewPalette;
  split?: ThemePreviewPalette;
  label: string;
  selected?: boolean;
  compact?: boolean;
}>();

defineEmits<{ select: [] }>();
</script>

<template>
  <button
    type="button"
    class="group min-w-0 rounded-xl text-sm text-ink transition-colors focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-wait motion-reduce:transition-none"
    :class="compact
      ? 'flex items-center gap-2 bg-surface px-2.5 py-3 text-start hover:bg-surface-hover sm:gap-3 sm:px-3'
      : 'flex flex-col items-center gap-2'"
    :aria-pressed="selected"
    @click="$emit('select')"
  >
    <span
      v-if="compact"
      class="size-7 shrink-0 rounded-full border border-hairline"
      :style="{ background: `linear-gradient(135deg, ${palette.background} 50%, ${palette.accent} 50%)` }"
      aria-hidden="true"
    />
    <span
      v-else
      class="relative block aspect-[1.9] w-full overflow-hidden rounded-lg border border-hairline group-hover:border-ink-muted"
      :class="{ 'ring-2 ring-brand ring-offset-2 ring-offset-background': selected }"
      aria-hidden="true"
    >
      <span
        v-for="(theme, index) in split ? [palette, split] : [palette]"
        :key="index"
        class="absolute inset-0"
        :style="{ background: theme.background, clipPath: index ? 'polygon(100% 0, 100% 100%, 0 100%)' : undefined }"
      >
        <span class="absolute inset-x-0 top-0 h-[18%]" :style="{ background: theme.header, borderBottom: '1px solid ' + theme.line }" />
        <span
          class="absolute inset-x-[10%] bottom-[12%] top-[30%] rounded p-[5%]"
          :style="{ background: theme.surface, border: '1px solid ' + theme.line }"
        >
          <span class="block h-[17%] w-3/4 rounded-full" :style="{ background: theme.ink }" />
          <span class="mt-[4%] block h-[13%] w-1/2 rounded-full opacity-45" :style="{ background: theme.ink }" />
          <span class="mt-[6%] block h-[25%] w-1/3 rounded" :style="{ background: theme.accent }" />
        </span>
      </span>
    </span>
    <span class="min-w-0 text-balance leading-snug [overflow-wrap:anywhere]" :class="{ 'font-medium': selected }">{{ label }}</span>
    <UiBaseIcon v-if="compact && selected" :path="mdiCheck" size="16" class="ms-auto shrink-0 text-ink" aria-hidden="true" />
  </button>
</template>
