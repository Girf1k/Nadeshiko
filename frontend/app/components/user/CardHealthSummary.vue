<script setup lang="ts">
import type { HealthOverview } from '~/utils/cardHealth';

type Target = 'all' | 'cards' | 'issues' | 'rescued';

const props = defineProps<{ overview: HealthOverview }>();
const emit = defineEmits<{ select: [target: Target] }>();
const { t } = useI18n();
const { formatNumber } = useFormat();

// What asks for action comes first; healthy cards come last.
const groups = computed(() => {
  const { total, healthy, attention, cleanup, rescued } = props.overview;
  return ([
    { key: 'attention', label: t('cardHealth.attention'), count: attention, bar: 'bg-accent', dot: 'bg-accent', target: 'cards' },
    { key: 'cleanup', label: t('cardHealth.cleanup'), count: cleanup, bar: 'bg-amber-500/75', dot: 'bg-amber-500/75', target: 'issues' },
    { key: 'rescued', label: t('mining.leeches.rescued'), count: rescued, bar: 'bg-sky-500/70', dot: 'bg-sky-500/70', target: 'rescued' },
    { key: 'healthy', label: t('cardHealth.overview.healthy'), count: healthy, bar: 'bg-emerald-500/60', dot: 'bg-emerald-500/60', target: 'all' },
  ] as const).filter(group => group.count > 0).map((group) => {
    const share = total ? group.count / total : 0;
    return { ...group, percent: share > 0 && share < 0.01 ? '<1%' : Math.round(share * 100) + '%' };
  });
});
</script>

<template>
  <section class="mb-6 flex flex-col gap-2.5" data-testid="health-overview" :aria-label="t('cardHealth.overview.label')">
    <div class="flex h-3 gap-0.5">
      <button v-for="group in groups" :key="group.key" type="button" :aria-label="group.label + ' ' + group.percent" :data-testid="'overview-bar-' + group.key" @click="emit('select', group.target)" class="min-w-1 cursor-pointer rounded-[3px] hover:opacity-75" :class="group.bar"
        :style="{ flex: `${group.count} 1 0` }" />
    </div>
    <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
      <template v-for="(group, index) in groups" :key="group.key">
        <span v-if="index" class="text-ink-faint" aria-hidden="true">·</span>
        <button type="button" :data-testid="'overview-' + group.key"
          class="-mx-1 inline-flex items-center gap-1.5 rounded px-1 text-ink-muted hover:text-ink"
          @click="emit('select', group.target)">
          <span class="size-[7px] rounded-full" :class="group.dot" />
          {{ group.label }}
          <span class="tabular-nums text-ink">{{ group.percent }}</span>
          <span class="tabular-nums text-ink-faint">({{ formatNumber(group.count) }})</span>
        </button>
      </template>
    </p>
  </section>
</template>
