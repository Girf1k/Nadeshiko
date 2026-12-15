<script setup lang="ts">
import { mdiAlertCircleOutline, mdiCheckCircleOutline, mdiClockOutline, mdiTrendingUp, mdiChartTimelineVariant, mdiHelpCircleOutline } from '@mdi/js';
import { rescueState, type FollowUp } from '~/utils/leechMetadata';

const props = defineProps<{ data: FollowUp }>();
const { t, locale } = useI18n();

const state = computed(() => rescueState(props.data));
const icons: Record<string, string> = {
  waiting: mdiClockOutline,
  monitoring: mdiChartTimelineVariant,
  improving: mdiTrendingUp,
  recovered: mdiCheckCircleOutline,
  attention: mdiAlertCircleOutline,
  unavailable: mdiHelpCircleOutline,
};
const before = computed(() => ({ passed: props.data.before.filter(Boolean).length, total: props.data.before.length }));
const rescued = computed(() => new Date(props.data.since).toLocaleDateString(locale.value, { month: 'short', day: 'numeric' }));
/** One plain sentence: what happened after the rescue, then the same count from before it. */
const sentence = computed(() => {
  if (!props.data.total) return t('cardHealth.progressWaiting');
  const after = t('cardHealth.progressAfter', { passed: props.data.passed, total: props.data.total }, props.data.total);
  if (!before.value.total) return after;
  return after + ' · ' + t('cardHealth.progressBefore', { passed: before.value.passed, total: before.value.total }, before.value.total);
});
</script>

<template>
  <!-- The rescue on one timeline: reviews before it, the day it happened, and every review since. -->
  <section class="rescue-progress" :data-state="state" data-testid="rescue-progress">
    <div class="flex items-center justify-between gap-3">
      <h3 class="text-sm font-semibold text-ink">{{ t('cardHealth.progress') }}</h3>
      <span class="progress-state" data-testid="progress-state">
        <UiBaseIcon :path="icons[state] ?? mdiHelpCircleOutline" size="15" class="shrink-0" />
        {{ t('cardHealth.' + state) }}
      </span>
    </div>
    <p class="mt-1.5 text-sm text-ink-muted tabular-nums">{{ sentence }}</p>

    <div class="progress-line mt-4" :aria-label="t('cardHealth.beforeAfter')" role="img">
      <ol class="progress-dots is-before">
        <li v-for="(passed, i) in data.before" :key="'b' + i" :class="passed ? 'is-pass' : 'is-fail'" />
      </ol>
      <span class="progress-marker" :title="t('mining.leeches.rescued') + ' · ' + rescued" />
      <ol class="progress-dots">
        <li v-for="(passed, i) in data.recent" :key="'a' + i" :class="passed ? 'is-pass' : 'is-fail'" />
        <li v-if="!data.total" class="is-empty" />
      </ol>
    </div>
    <div class="mt-1.5 flex items-center justify-between gap-3 text-xs text-ink-faint">
      <span>{{ t('cardHealth.beforeRescue') }}</span>
      <span class="tabular-nums">{{ rescued }}</span>
      <span>{{ t('cardHealth.afterRescue') }}</span>
    </div>
  </section>
</template>

<style scoped>
.rescue-progress {
  padding: 1rem;
  border-radius: 0.75rem;
  border: 1px solid var(--line-subtle);
}
.progress-state {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--ink-muted);
}
[data-state="improving"] .progress-state,
[data-state="recovered"] .progress-state { color: rgb(4 120 87); }
[data-state="attention"] .progress-state { color: rgb(180 83 9); }
.dark .rescue-progress[data-state="improving"] .progress-state,
.dark .rescue-progress[data-state="recovered"] .progress-state { color: rgb(110 231 183); }
.dark .rescue-progress[data-state="attention"] .progress-state { color: rgb(252 211 77); }

.progress-line {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 0.75rem;
}
.progress-dots {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3125rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.progress-dots.is-before { justify-content: flex-end; opacity: 0.55; }
.progress-dots li {
  width: 0.625rem;
  height: 0.625rem;
  border-radius: 9999px;
}
.progress-dots .is-pass { background: rgb(16 185 129); }
.progress-dots .is-fail { background: rgb(245 158 11); }
.progress-dots .is-empty { background: transparent; box-shadow: inset 0 0 0 1.5px var(--line-subtle); }
.progress-marker {
  width: 2px;
  height: 1.25rem;
  border-radius: 1px;
  background: var(--ink-faint);
}
</style>
