<script setup lang="ts">
import { mdiClose, mdiLockOutline } from '@mdi/js';
import { OPERATOR_HUES, type SearchOperatorKind } from '~/utils/searchPopover';

/**
 * Applied filters use the menu's operator colors with localized titles. The underlying
 * query, clipboard and editor keep the original operator syntax.
 *
 * Clicking the chip (not its ×) asks to edit it: the bar turns it back into the text it came from.
 *
 * `locked`: the last search did not apply it (a grammar combination this reader may not search yet): it shows a lock
 * and fades, and its tooltip says why, so it never looks active while the results ignore it.
 */
const props = defineProps<{
  kind: SearchOperatorKind;
  filterTitle: string;
  negated?: boolean;
  /** The value as the reader reads it: the phrase, the word, a grammar point's pattern. */
  label: string;
  /** Accessible name of the remove button. */
  removeLabel: string;
  /** Accessible name of the chip itself, which edits it. */
  editLabel: string;
  locked?: boolean;
  /** Why a locked chip was not applied. */
  lockedLabel?: string;
}>();

const emit = defineEmits<{ remove: []; edit: [] }>();
</script>

<template>
  <span
    class="group/chip inline-flex max-w-[min(100%,20rem)] shrink-0 items-center rounded-md bg-[color-mix(in_srgb,var(--op)_12%,transparent)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--op)_25%,transparent)] text-sm leading-6 transition-colors hover:bg-[color-mix(in_srgb,var(--op)_18%,var(--lift-strong))]"
    :style="{ '--op': OPERATOR_HUES[props.negated ? 'exclude' : props.kind] }"
    :data-operator="props.kind"
    :data-negated="props.negated || undefined"
    :data-locked="props.locked || undefined"
    :class="props.locked ? 'opacity-60' : ''"
  >
    <button
      type="button"
      data-testid="search-chip-edit"
      class="inline-flex min-w-0 touch-manipulation select-none items-center gap-1 rounded-l-md py-1 pl-2 pr-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--op)] sm:py-0.5"
      :aria-label="props.locked && props.lockedLabel ? `${props.editLabel}. ${props.lockedLabel}` : props.editLabel"
      :title="props.locked && props.lockedLabel ? props.lockedLabel : props.editLabel"
      @click.stop="emit('edit')"
    >
      <UiBaseIcon
        v-if="props.locked"
        :path="mdiLockOutline"
        w="w-3.5"
        h="h-3.5"
        size="14"
        class="shrink-0 text-ink-faint"
        data-testid="search-chip-lock"
      />
      <span class="shrink-0 text-[13px] font-semibold text-[color-mix(in_srgb,var(--op)_70%,var(--ink))]">
        {{ props.filterTitle }}{{ props.label ? ':' : '' }}
      </span>
      <span
        v-if="props.label"
        class="truncate text-ink"
        :class="props.negated ? 'line-through decoration-ink-faint' : ''"
        lang="ja"
      >
        {{ props.label }}
      </span>
    </button>
    <button
      type="button"
      data-testid="search-chip-remove"
      class="mr-0.5 inline-flex size-7 shrink-0 touch-manipulation select-none items-center justify-center rounded text-ink-faint transition-colors hover:bg-surface-hover hover:text-ink active:bg-surface-hover sm:mr-1 sm:h-5 sm:w-5"
      :aria-label="props.removeLabel"
      :title="props.removeLabel"
      @click.stop="emit('remove')"
    >
      <UiBaseIcon :path="mdiClose" w="size-4 sm:w-3.5 sm:h-3.5" h="h-4 sm:h-3.5" size="14" />
    </button>
  </span>
</template>
