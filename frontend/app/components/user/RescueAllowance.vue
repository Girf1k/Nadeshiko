<script setup lang="ts">
/**
 * Free daily rescues as a quiet meter beside the Card Health tabs. Running out reads as a finished day, not a
 * warning: Plus is a text link in the popover here, and the drawer is the one place that pitches it.
 */
import { mdiCheckCircle } from '@mdi/js';

const props = defineProps<{ remaining: number; limit: number; resetAtUtc: string; plusTo: string }>();

const { t } = useI18n();
const { formatNumber, formatDate, formatRelativeTime } = useFormat();

const done = computed(() => props.remaining <= 0);
const used = computed(() => Math.max(0, props.limit - props.remaining));
// Ten dots read at a glance; a larger allowance falls back to a bar.
const dots = computed(() => (props.limit > 0 && props.limit <= 12 ? props.limit : 0));
const label = computed(() =>
  done.value
    ? t('cardHealth.allowance.done', { n: formatNumber(used.value) }, used.value)
    : t('cardHealth.allowance.left', { n: formatNumber(props.remaining) }, props.remaining),
);
const back = computed(() => t('cardHealth.allowance.back', { when: formatRelativeTime(props.resetAtUtc) }));
</script>

<template>
  <SearchDropdownContainer dropdown-id="rescue-allowance" teleport teleport-align="end"
    dropdown-container-class="z-50 w-72 max-w-[90vw]">
    <SearchDropdownMainButton dropdown-id="rescue-allowance" test-id="rescue-allowance" :show-chevron="false"
      :data-state="done ? 'done' : 'left'" :aria-label="label + (done ? ' · ' + back : '')"
      dropdown-button-class="allowance-trigger">
      <template v-if="done">
        <UiBaseIcon :path="mdiCheckCircle" size="15" class="allowance-check shrink-0" />
        <span class="truncate">{{ label }}<span class="max-sm:hidden"> · {{ back }}</span></span>
      </template>
      <template v-else>
        <span v-if="dots" class="allowance-dots" aria-hidden="true">
          <span v-for="i in dots" :key="i" :class="{ 'is-on': i <= remaining }" />
        </span>
        <span v-else class="allowance-bar" aria-hidden="true">
          <span :style="{ width: (remaining / limit) * 100 + '%' }" />
        </span>
        <span class="truncate tabular-nums max-sm:hidden">{{ label }}</span>
        <span class="tabular-nums sm:hidden" aria-hidden="true">{{ t('cardHealth.allowance.leftShort', { n: formatNumber(remaining) }) }}</span>
      </template>
    </SearchDropdownMainButton>
    <template #content>
      <div class="p-4 text-sm leading-snug" data-testid="rescue-allowance-details">
        <p class="font-semibold text-ink">{{ t('cardHealth.allowance.title', { n: formatNumber(limit) }) }}</p>
        <p class="mt-1 text-ink-muted" :title="formatDate(resetAtUtc, 'dateTime')">
          {{ done ? back : t('cardHealth.allowance.used', { n: formatNumber(used), limit: formatNumber(limit) }) + ' · ' + back }}
        </p>
        <p class="mt-3 border-t border-line-subtle pt-3 text-ink-muted">{{ t('cardHealth.allowance.plus') }}</p>
        <NuxtLink :to="plusTo" class="allowance-link mt-2 inline-flex items-center gap-1 font-semibold"
          data-testid="allowance-plus">
          {{ t('plusLimit.seePlus') }} <span aria-hidden="true">→</span>
        </NuxtLink>
      </div>
    </template>
  </SearchDropdownContainer>
</template>

<style scoped>
:deep(.allowance-trigger) {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
  height: 2.25rem;
  align-items: center;
  gap: 0.5rem;
  padding: 0 0.625rem;
  border-radius: 0.5rem;
  font-size: 0.8125rem;
  color: var(--ink-muted);
  transition: background-color 150ms ease, color 150ms ease;
}
:deep(.allowance-trigger:hover),
:deep(.allowance-trigger[aria-expanded='true']) {
  background: var(--control-hover);
  color: var(--ink);
}
.allowance-dots {
  display: inline-flex;
  gap: 3px;
}
.allowance-dots > span {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: color-mix(in srgb, currentColor 22%, transparent);
  transition: background-color 300ms ease;
}
.allowance-dots > .is-on {
  background: var(--accent);
}
.allowance-bar {
  display: inline-block;
  width: 3rem;
  height: 4px;
  overflow: hidden;
  border-radius: 9999px;
  background: color-mix(in srgb, currentColor 22%, transparent);
}
.allowance-bar > span {
  display: block;
  height: 100%;
  background: var(--accent);
}
.allowance-check,
.allowance-link {
  color: var(--accent-hover);
}
.dark .allowance-check,
.dark .allowance-link {
  color: var(--accent-soft);
}
.allowance-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
@media (prefers-reduced-motion: reduce) {
  .allowance-dots > span,
  :deep(.allowance-trigger) {
    transition: none;
  }
}
</style>
