<script setup lang="ts">
import { rescueState, type FollowUp } from '~/utils/leechMetadata';

const props = defineProps<{ data: FollowUp }>();
const { t, locale } = useI18n();

const state = computed(() => rescueState(props.data));
const rescued = computed(() => new Date(props.data.since).toLocaleDateString(locale.value, { month: 'short', day: 'numeric' }));
const percent = computed(() => new Intl.NumberFormat(locale.value, { style: 'percent' }));

/** Did the rescue help? Said in words first: reviews since the rescue, then the same count from before it. */
const summary = computed(() => {
  const after = props.data.total
    ? t('cardHealth.progressSince', { passed: props.data.passed, total: props.data.total }, props.data.total)
    : t('cardHealth.progressNoneYet');
  const passedBefore = props.data.before.filter(Boolean).length;
  if (!props.data.before.length) return after;
  return after + ' ' + t('cardHealth.progressEarlier', { passed: passedBefore, total: props.data.before.length }, props.data.before.length);
});

// The same answer as two bars: the share of reviews passed before and after. Only "after" takes the state's colour.
const bars = computed(() => [
  { key: 'before', label: t('cardHealth.beforeRescue'), reviews: props.data.before },
  { key: 'after', label: t('cardHealth.afterRescue'), reviews: props.data.recent },
].map(bar => {
  const share = bar.reviews.length ? bar.reviews.filter(Boolean).length / bar.reviews.length : null;
  return { ...bar, share, value: share == null ? '—' : percent.value.format(share) };
}));
</script>

<template>
  <!-- The rescue's result: a heading, one plain sentence, then pass rates before and after. -->
  <section class="rescue-progress" :data-state="state" data-testid="rescue-progress">
    <h3 class="text-xs font-semibold uppercase tracking-wide text-ink-faint" data-testid="progress-state">
      {{ t('cardHealth.rescuedOn', { date: rescued }) }} · {{ t('cardHealth.' + state) }}
    </h3>
    <p class="mt-2 text-sm leading-relaxed text-ink">{{ summary }}</p>
    <dl class="progress-bars" :aria-label="t('cardHealth.beforeAfter')">
      <div v-for="bar in bars" :key="bar.key" class="progress-bar" :data-bar="bar.key">
        <dt class="text-xs text-ink-muted">{{ bar.label }}</dt>
        <dd class="progress-track" aria-hidden="true">
          <span v-if="bar.share != null" class="progress-fill" :style="{ width: Math.max(bar.share * 100, 2) + '%' }" />
        </dd>
        <dd class="text-xs font-semibold tabular-nums text-ink">{{ bar.value }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.progress-bars {
  display: grid;
  gap: 0.5rem;
  margin: 0.875rem 0 0;
}
.progress-bar {
  display: grid;
  grid-template-columns: 7rem minmax(0, 1fr) 3rem;
  align-items: center;
  gap: 0.75rem;
}
.progress-bar dd { margin: 0; text-align: end; }
.progress-track {
  height: 0.5rem;
  overflow: hidden;
  border-radius: 9999px;
  background: var(--surface-lift);
}
.progress-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ink-faint);
}
/* After the rescue: green when it got better, yellow when it still fails. */
[data-state="improving"] [data-bar="after"] .progress-fill,
[data-state="recovered"] [data-bar="after"] .progress-fill { background: rgb(16 185 129); }
[data-state="attention"] [data-bar="after"] .progress-fill { background: rgb(234 179 8); }
[data-state="monitoring"] [data-bar="after"] .progress-fill { background: var(--ink-muted); }
</style>
