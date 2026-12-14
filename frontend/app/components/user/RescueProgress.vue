<script setup lang="ts">
import { rescueState, type FollowUp } from '~/utils/leechMetadata';

const props = defineProps<{ data: FollowUp }>();
const { t } = useI18n();
const periods = computed(() => [
  { label: 'beforeRescue', results: props.data.before, passed: props.data.before.filter(Boolean).length, total: props.data.before.length },
  { label: 'afterRescue', results: props.data.recent, passed: props.data.passed, total: props.data.total },
]);
const change = computed(() => {
  const { before, passed, total } = props.data;
  if (!before.length || !total) return null;
  return Math.round(100 * (passed / total - before.filter(Boolean).length / before.length));
});
</script>

<template>
  <section class="rounded-xl border border-line-subtle p-3 text-sm" data-testid="rescue-progress">
    <div class="flex flex-wrap justify-between gap-1">
      <strong>{{ t('cardHealth.progress') }}</strong>
      <span>{{ t('cardHealth.' + rescueState(data)) }}
        <span v-if="change !== null" class="ms-1 tabular-nums">{{ change > 0 ? '+' : '' }}{{ change }} pp</span>
      </span>
    </div>
    <div class="mt-3 grid grid-cols-2 divide-x divide-line-subtle">
      <div v-for="period in periods" :key="period.label" class="px-2 first:ps-0">
        <p class="text-xs text-ink-muted">{{ t('cardHealth.' + period.label) }}</p>
        <p class="my-1 tabular-nums">
          <template v-if="period.total">{{ Math.round(period.passed / period.total * 100) }}% · {{ period.passed }}/{{ period.total }}</template>
          <template v-else>—</template>
        </p>
        <div class="flex gap-1" aria-hidden="true">
          <span v-for="(passed, i) in period.results" :key="i" class="size-2 rounded-full"
            :class="passed ? 'bg-emerald-500' : 'bg-amber-500'" />
        </div>
      </div>
    </div>
    <p class="mt-2 text-xs text-ink-muted">{{ t('cardHealth.reviewHint') }}</p>
  </section>
</template>
