<script setup lang="ts">
import type { ActivityStats, StatsRange } from './activityHelpers';

defineProps<{
  stats: ActivityStats | null;
  range: StatsRange;
}>();

const emit = defineEmits<{
  'update:range': [range: StatsRange];
}>();

const { t } = useI18n();
const { formatNumber } = useFormat();
</script>

<template>
  <section class="nd-settings-section">
    <div class="flex items-center justify-between flex-wrap gap-2">
      <div>
        <h2 class="nd-settings-section-label !mb-0">{{ t('accountSettings.activity.overview.title') }}</h2>
        <p class="text-sm text-ink-muted mt-1">{{ t('accountSettings.activity.overview.description') }}</p>
      </div>
      <div class="nd-settings-segments">
        <button type="button"
          v-for="option in (['7d', '30d', '90d', 'all'] as const)"
          :key="option"
          :aria-pressed="range === option"
          @click="emit('update:range', option)"
        >
          {{ option === 'all' ? t('accountSettings.activity.ranges.all') : option }}
        </button>
      </div>
    </div>

    <div class="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div data-testid="activity-stat-searches" class="flex flex-col justify-between gap-1 rounded-xl bg-surface p-4">
        <p class="text-sm text-ink-muted">{{ t('accountSettings.activity.metrics.searches') }}</p>
        <p class="text-2xl font-semibold tabular-nums text-ink">{{ formatNumber(stats?.totalSearches ?? 0) }}</p>
      </div>
      <div data-testid="activity-stat-plays" class="flex flex-col justify-between gap-1 rounded-xl bg-surface p-4">
        <p class="text-sm text-ink-muted">{{ t('accountSettings.activity.metrics.plays') }}</p>
        <p class="text-2xl font-semibold tabular-nums text-ink">{{ formatNumber(stats?.totalPlays ?? 0) }}</p>
      </div>
      <div data-testid="activity-stat-exports" class="flex flex-col justify-between gap-1 rounded-xl bg-surface p-4">
        <p class="text-sm text-ink-muted">{{ t('accountSettings.activity.metrics.exports') }}</p>
        <p class="text-2xl font-semibold tabular-nums text-ink">{{ formatNumber(stats?.totalExports ?? 0) }}</p>
      </div>
      <div data-testid="activity-stat-shares" class="flex flex-col justify-between gap-1 rounded-xl bg-surface p-4">
        <p class="text-sm text-ink-muted">{{ t('accountSettings.activity.metrics.shares') }}</p>
        <p class="text-2xl font-semibold tabular-nums text-ink">{{ formatNumber(stats?.totalShares ?? 0) }}</p>
      </div>
    </div>
  </section>
</template>
