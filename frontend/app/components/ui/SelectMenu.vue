<script setup lang="ts" generic="T extends string | number | null">
/**
 * A select built from the /search dropdown: the bordered filter-panel trigger (Sort, "Only seen") showing the
 * current choice, and the shared menu with the choice marked. Use it instead of a native `<select>` so tools and
 * settings pages share one control with /search.
 *
 * The trigger carries `data-value` (the current value as text) for tests and styling.
 */
import { mdiLoading } from '@mdi/js';

export interface SelectMenuOption<V> {
  value: V;
  label: string;
  icon?: string | null;
  badge?: string | null;
}

const props = withDefaults(
  defineProps<{
    options: readonly SelectMenuOption<T>[];
    /** Accessible name of the trigger (and the menu header); pass the visible caption's text when there is one. */
    label: string;
    /** Shown when no option matches the value (e.g. "Select a deck"). */
    placeholder?: string;
    /** Icon before the label on the trigger. */
    icon?: string | null;
    /** Menu header; defaults to `label`. */
    header?: string;
    testId?: string;
    disabled?: boolean;
    /** `sm` for dense toolbars and panels (h-8, text-xs). */
    size?: 'sm' | 'md';
    /** Stretch the trigger to its container. */
    block?: boolean;
    align?: 'start' | 'end';
    /** The options are still being counted: a spinner replaces the icon. */
    loading?: boolean;
  }>(),
  {
    placeholder: '',
    icon: null,
    header: undefined,
    testId: undefined,
    disabled: false,
    size: 'md',
    block: false,
    align: 'start',
    loading: false,
  },
);

const model = defineModel<T>({ required: true });

const current = computed(() => props.options.find((option) => option.value === model.value));

const triggerClass = computed(() =>
  [
    'inline-flex min-w-0 items-center gap-2 rounded-lg border border-hairline bg-button-primary-main font-semibold text-ink hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50',
    props.size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-sm',
    props.block ? 'w-full justify-between' : 'max-w-full',
  ].join(' '),
);

function pick(value: T) {
  model.value = value;
}
</script>

<template>
  <SearchDropdownContainer
    dropdownId="nd-dropdown-with-header"
    teleport
    :teleportAlign="align"
    :class="block ? 'flex w-full' : 'inline-flex max-w-full'"
    dropdownContainerClass="z-50 min-w-60 max-w-[min(26rem,90vw)] max-h-[60dvh] overflow-y-auto"
  >
    <template #default>
      <SearchDropdownMainButton
        dropdownId="nd-dropdown-with-header"
        :test-id="testId"
        :dropdown-button-class="triggerClass"
        :aria-label="label"
        :disabled="disabled"
        :data-value="model ?? ''"
        :aria-busy="loading || undefined"
      >
        <UiBaseIcon v-if="loading" :path="mdiLoading" :size="size === 'sm' ? 16 : 18" class="shrink-0 animate-spin" />
        <UiBaseIcon v-else-if="icon" :path="icon" :size="size === 'sm' ? 16 : 18" class="shrink-0" />
        <span class="min-w-0 flex-1 truncate text-start" :class="{ 'font-normal text-ink-muted': !current }">
          {{ current?.label ?? placeholder }}
        </span>
      </SearchDropdownMainButton>
    </template>
    <template #content>
      <SearchDropdownContent :header="header ?? label">
        <SearchDropdownItem
          v-for="option in options"
          :key="String(option.value)"
          :text="option.label"
          :icon-path="option.icon ?? null"
          :badge="option.badge ?? null"
          :selected="option.value === model"
          @click="pick(option.value)"
        />
        <slot name="actions" />
      </SearchDropdownContent>
    </template>
  </SearchDropdownContainer>
</template>
