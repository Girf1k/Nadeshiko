<script setup lang="ts">
import { mdiPause, mdiVolumeHigh } from '@mdi/js';

// The speaker button of /search, Card Health rows and the rescue dialog: one look, two sizes.
// `playing` swaps the icon to pause; a caller that toggles playback also passes aria-pressed.
// `md` (36px) sits beside a sentence; `sm` (32px) fits a list row. The slot replaces the icon (a spinner).
const props = withDefaults(defineProps<{ playing?: boolean; size?: 'sm' | 'md' }>(), { playing: false, size: 'md' });
</script>

<template>
  <button type="button"
    class="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-hairline bg-gray-100 text-ink-muted hover:bg-gray-200 hover:text-ink aria-pressed:text-ink disabled:pointer-events-none disabled:opacity-50 dark:bg-button-primary-main dark:hover:bg-button-primary-hover"
    :class="props.size === 'sm' ? 'size-8' : 'size-9'">
    <slot>
      <UiBaseIcon :path="props.playing ? mdiPause : mdiVolumeHigh" :w="props.size === 'sm' ? 'w-4' : 'w-5'"
        :h="props.size === 'sm' ? 'h-4' : 'h-5'" :size="props.size === 'sm' ? 18 : 22" />
    </slot>
  </button>
</template>
