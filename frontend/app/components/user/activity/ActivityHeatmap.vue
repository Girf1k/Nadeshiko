<script setup lang="ts">
import { HEATMAP_DAYS, HEATMAP_PALETTES, type HeatmapRawData, startOfDay, toDayKey } from './activityHelpers';

const props = defineProps<{
  raw: HeatmapRawData;
  loading: boolean;
  filter: string | null;
  selectedDay: string | null;
}>();

const emit = defineEmits<{
  'update:filter': [type: string | null];
  'select-day': [dayKey: string];
}>();

const { t, locale } = useI18n();
const { formatDate } = useFormat();

const DAY_LABELS = computed(() => {
  const base = new Date('2024-01-01T00:00:00');
  return Array.from({ length: 7 }, (_, index) => {
    if (![0, 2, 4].includes(index)) return '';
    const date = new Date(base);
    date.setDate(base.getDate() + index);
    return new Intl.DateTimeFormat(locale.value, { weekday: 'short' }).format(date);
  });
});

const MONTH_NAMES = computed(() =>
  Array.from({ length: 12 }, (_, month) =>
    new Intl.DateTimeFormat(locale.value, { month: 'short' }).format(new Date(2024, month, 1)),
  ),
);

const heatmapCountsByDay = computed<Record<string, number>>(() => {
  const result: Record<string, number> = {};
  for (const [day, types] of Object.entries(props.raw)) {
    if (props.filter) {
      result[day] = types[props.filter] ?? 0;
    } else {
      let total = 0;
      for (const count of Object.values(types)) total += count;
      result[day] = total;
    }
  }
  return result;
});

const heatmapTooltipUnit = (count: number): string => {
  if (!props.filter) return t('accountSettings.activity.heatmap.records', { count });
  const units: Record<string, string> = {
    SEARCH: 'searches',
    SEGMENT_PLAY: 'plays',
    ANKI_EXPORT: 'exports',
    SHARE: 'shares',
  };
  return t(`accountSettings.activity.heatmap.${units[props.filter] ?? 'actions'}`, { count });
};

const activePalette = computed(() => {
  const key = (props.filter ?? 'default') as keyof typeof HEATMAP_PALETTES;
  return HEATMAP_PALETTES[key] ?? HEATMAP_PALETTES.default;
});

const heatCellClass = (count: number): string => {
  const palette = activePalette.value;
  const level = count <= 0 ? 0 : count <= 1 ? 1 : count <= 3 ? 2 : count <= 6 ? 3 : 4;
  return palette[level] ?? palette[0] ?? '';
};

type HeatmapDay = {
  key: string;
  count: number;
  label: string;
  dayOfWeek: number;
};

type MonthGroup = {
  label: string;
  days: HeatmapDay[];
};

const heatmapMonthGroups = computed<MonthGroup[]>(() => {
  const end = startOfDay(new Date());
  const rawStart = new Date(end);
  rawStart.setDate(rawStart.getDate() - (HEATMAP_DAYS - 1));
  const start = new Date(rawStart);
  start.setDate(start.getDate() - start.getDay());

  const groups: MonthGroup[] = [];
  let currentMonth = -1;
  let currentGroup: MonthGroup | null = null;

  const cursor = new Date(start);
  while (cursor <= end) {
    const m = cursor.getMonth();
    if (m !== currentMonth) {
      currentGroup = { label: MONTH_NAMES.value[m] ?? '', days: [] };
      groups.push(currentGroup);
      currentMonth = m;
    }

    const key = toDayKey(cursor);
    currentGroup?.days.push({
      key,
      count: heatmapCountsByDay.value[key] ?? 0,
      label: formatDate(cursor, 'short'),
      dayOfWeek: cursor.getDay(),
    });
    cursor.setDate(cursor.getDate() + 1);
  }

  return groups;
});
</script>

<template>
  <section class="nd-settings-section">
    <div class="flex items-center justify-between flex-wrap gap-3">
      <div>
        <h2 class="nd-settings-section-label !mb-0">{{ t('accountSettings.activity.heatmap.title') }}</h2>
        <p class="text-sm text-ink-muted mt-1">{{ t('accountSettings.activity.heatmap.description', { days: HEATMAP_DAYS }) }}</p>
      </div>
      <UserActivityTypeFilter
        :model-value="filter"
        @update:model-value="emit('update:filter', $event)"
      />
    </div>

    <div v-if="loading" class="mt-4 text-ink-muted">{{ t('accountSettings.activity.heatmap.loading') }}</div>
    <div
      v-else
      class="heatmap mt-4 overflow-x-auto rounded-xl bg-surface p-4 sm:p-5"
    >
      <div class="flex w-full">
        <div class="heatmap-day-labels flex flex-col shrink-0 mr-1">
          <div class="heatmap-month-label-spacer" />
          <div
            v-for="(label, i) in DAY_LABELS"
            :key="i"
            class="heatmap-cell flex items-center justify-end pr-1 !w-6"
          >
            <span class="text-[10px] text-ink-muted leading-none">{{ label }}</span>
          </div>
        </div>

        <div class="heatmap-months flex min-w-max w-full justify-between">
          <div v-for="(group, gi) in heatmapMonthGroups" :key="gi" class="flex flex-col">
            <div class="heatmap-month-label text-[11px] text-ink-muted">{{ group.label }}</div>
            <div class="heatmap-grid grid grid-flow-col grid-rows-7 justify-start">
              <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: day filter is pointer-only until the grid gets arrow-key navigation -->
              <div
                v-for="(day, index) in group.days"
                :style="index === 0 ? { gridRowStart: ((day.dayOfWeek + 6) % 7) + 1 } : undefined"
                :key="day.key"
                :title="`${day.label}: ${heatmapTooltipUnit(day.count)}`"
                :class="[
                  'heatmap-cell rounded-sm border transition-colors cursor-pointer',
                  heatCellClass(day.count),
                  selectedDay === day.key ? 'ring-2 ring-white/60' : '',
                ]"
                @click="emit('select-day', day.key)"
              />
            </div>
          </div>
        </div>
      </div>

      <div class="mt-3 flex items-center justify-end gap-2 text-xs text-ink-muted">
        <span>{{ t('accountSettings.activity.heatmap.less') }}</span>
        <span :class="['heatmap-legend-cell rounded-sm border', activePalette[0]]" />
        <span :class="['heatmap-legend-cell rounded-sm border', activePalette[1]]" />
        <span :class="['heatmap-legend-cell rounded-sm border', activePalette[2]]" />
        <span :class="['heatmap-legend-cell rounded-sm border', activePalette[3]]" />
        <span :class="['heatmap-legend-cell rounded-sm border', activePalette[4]]" />
        <span>{{ t('accountSettings.activity.heatmap.more') }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.heatmap {
  --cell: clamp(9px, calc(1.45cqi - 3px), 14px);
  --gap: 2px;
  --month-gap: 5px;
}

.heatmap-cell {
  width: var(--cell);
  height: var(--cell);
}

.heatmap-grid {
  gap: var(--gap);
}

.heatmap-day-labels {
  gap: var(--gap);
}

.heatmap-months {
  gap: var(--month-gap);
}

.heatmap-month-label {
  height: calc(var(--cell) + 4px);
  line-height: calc(var(--cell) + 4px);
  margin-bottom: var(--gap);
}

.heatmap-month-label-spacer {
  height: calc(var(--cell) + 4px + var(--gap));
}

.heatmap-legend-cell {
  width: var(--cell);
  height: var(--cell);
}
</style>
