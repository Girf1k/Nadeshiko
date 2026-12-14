<script setup lang="ts">
import { buildSentencePath, buildScopedSearchPath } from '~/utils/routes';
import { type ActivityItem, activityTypeClass, activityTypeLabel, formatDayLabel } from './activityHelpers';

const props = defineProps<{
  activities: ActivityItem[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  selectedDay: string | null;
  typeFilter: string | null;
  clearingDay: boolean;
  deletingIds: Set<number>;
}>();

const emit = defineEmits<{
  'update:typeFilter': [type: string | null];
  'clear-day-filter': [];
  'clear-day-activity': [];
  'load-more': [];
  delete: [ids: number[]];
}>();

const { t, locale } = useI18n();
const { formatDate } = useFormat();
const localePath = useLocalePath();
const router = useRouter();

const stripTags = (text: string) => {
  let result = text;
  let previous;
  do {
    previous = result;
    result = result.replace(/<[^>]*>/g, '');
  } while (result !== previous);
  return result;
};

type GroupedActivity = ActivityItem & { count: number; ids: number[] };

const activityHref = (activity: ActivityItem) => {
  if (activity.searchQuery) {
    return localePath(buildScopedSearchPath(activity.searchQuery, activity.mediaPublicId));
  }

  if (
    (activity.activityType === 'SEGMENT_PLAY' ||
      activity.activityType === 'SHARE' ||
      activity.activityType === 'ANKI_EXPORT') &&
    activity.segmentPublicId &&
    (activity.mediaName || activity.japaneseText)
  ) {
    return localePath(buildSentencePath(activity.segmentPublicId));
  }

  return null;
};

const openActivity = (activity: ActivityItem) => {
  const href = activityHref(activity);
  if (href) void router.push(href);
};

const groupedActivities = computed<GroupedActivity[]>(() => {
  const groups: GroupedActivity[] = [];
  for (const item of props.activities) {
    const prev = groups[groups.length - 1];
    if (
      prev &&
      prev.activityType === item.activityType &&
      prev.segmentPublicId === item.segmentPublicId &&
      prev.searchQuery === item.searchQuery &&
      // Include media scope in the grouping key: a query across everything and inside one title are different
      // searches.
      prev.mediaPublicId === item.mediaPublicId
    ) {
      prev.count++;
      prev.ids.push(item.id);
    } else {
      groups.push({ ...item, count: 1, ids: [item.id] });
    }
  }
  return groups;
});
</script>

<template>
  <section class="nd-settings-section">
    <div class="flex items-center justify-between flex-wrap gap-3">
      <div>
        <h2 class="nd-settings-section-label !mb-0">{{ t('accountSettings.activity.history.title') }}</h2>
        <p class="text-sm text-ink-muted mt-1">{{ t('accountSettings.activity.history.description') }}</p>
      </div>

      <div v-if="selectedDay" class="flex flex-wrap items-center gap-2">
        <div
          class="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-red-400/40 bg-red-500/10 text-red-300 text-sm"
        >
          <span>{{ t('accountSettings.activity.history.showing', { day: formatDayLabel(selectedDay, locale) }) }}</span>
          <button type="button"
            class="hover:text-white transition-colors ml-1"
            :title="t('accountSettings.activity.history.clearDayFilter')"
            @click="emit('clear-day-filter')"
          >
            &times;
          </button>
        </div>
        <button type="button"
          class="px-3 py-1.5 rounded-lg border border-red-500/40 bg-red-500/10 text-red-300 text-sm hover:bg-red-500/20 hover:text-red-200 transition-colors disabled:opacity-50"
          :disabled="clearingDay || activities.length === 0"
          :title="t('accountSettings.activity.history.deleteDayTitle')"
          @click="emit('clear-day-activity')"
        >
          {{ clearingDay ? $t('activity.deletingDayActivity') : $t('activity.deleteDayActivity') }}
        </button>
      </div>
      <UserActivityTypeFilter
        :model-value="typeFilter"
        @update:model-value="emit('update:typeFilter', $event)"
      />
    </div>

    <div v-if="loading" class="mt-4 text-ink-muted">{{ t('accountSettings.activity.history.loading') }}</div>
    <div v-else-if="groupedActivities.length === 0" class="mt-4 text-ink-muted">
      {{
        selectedDay
          ? t('accountSettings.activity.history.emptyForDay')
          : typeFilter
            ? t('accountSettings.activity.history.emptyForType')
            : t('accountSettings.activity.history.empty')
      }}
    </div>
    <!-- Below `md` a row is not a table row: the type chip and the date share
         a line, the details take their own beneath it, and the header is dropped
         because nothing under it is in columns any more.

         `table-fixed` spends 18rem of the width on the three sized columns, so
         on a phone the details column was left about 70px -- and the media chip
         inside it is `flex-shrink-0`, so it did not truncate into that, it
         painted straight over the date. -->
    <div v-else class="nd-settings-group nd-settings-table-wrap mt-4">
      <table class="nd-settings-table block md:table md:table-fixed">
        <thead class="hidden md:table-header-group">
          <tr class="text-left">
            <th class="w-28">{{ t('accountSettings.activity.history.table.type') }}</th>
            <th>{{ t('accountSettings.activity.history.table.details') }}</th>
            <th class="text-right w-36">{{ t('accountSettings.activity.history.table.date') }}</th>
            <th class="w-8" />
          </tr>
        </thead>
        <tbody class="block md:table-row-group">
          <tr
            v-for="activity in groupedActivities"
            :key="activity.id"
            :class="[
              'group transition-colors',
              'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-subtle last:border-0 py-3.5',
              'md:table-row md:border-0 md:py-0',
              activityHref(activity) && 'cursor-pointer hover:bg-surface-hover focus-within:bg-surface-hover',
            ]"
            :role="activityHref(activity) ? 'link' : undefined"
            :tabindex="activityHref(activity) ? 0 : undefined"
            @click="openActivity(activity)"
            @keydown.enter="openActivity(activity)"
            @keydown.space.prevent="openActivity(activity)"
          >
            <td class="order-1 md:table-cell max-md:!border-0 max-md:!p-0 md:pr-4 md:whitespace-nowrap">
              <span
                :class="[
                  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium',
                  activityTypeClass(activity.activityType),
                ]"
              >
                {{ activityTypeLabel(activity.activityType, t) }}
                <span v-if="activity.count > 1" class="opacity-70">&times;{{ activity.count }}</span>
              </span>
            </td>
            <td class="order-4 w-full min-w-0 md:order-none md:w-auto md:table-cell max-md:!border-0 max-md:!p-0 md:pr-4">
              <div
                v-if="activity.searchQuery"
                class="flex min-w-0 items-center gap-2"
              >
                <span class="min-w-0 truncate text-ink">{{ activity.searchQuery }}</span>
                <span
                  v-if="activity.mediaPublicId"
                  class="inline-flex max-w-[12rem] min-w-0 items-center truncate rounded-full border border-hairline bg-lift-strong px-2.5 py-0.5 text-xs font-medium text-ink-muted"
                >
                  {{ activity.mediaName || t('accountSettings.activity.history.inOneTitle') }}
                </span>
              </div>
              <div
                v-else-if="(activity.activityType === 'SEGMENT_PLAY' || activity.activityType === 'SHARE' || activity.activityType === 'ANKI_EXPORT') && activity.segmentPublicId && (activity.mediaName || activity.japaneseText)"
                class="flex min-w-0 items-center gap-2"
              >
                <span v-if="activity.japaneseText" class="min-w-0 truncate text-ink">{{ stripTags(activity.japaneseText) }}</span>
                <span
                  v-if="activity.mediaName"
                  class="inline-flex max-w-[12rem] min-w-0 items-center truncate rounded-full border border-hairline bg-lift-strong px-2.5 py-0.5 text-xs font-medium text-ink-muted"
                >{{ activity.mediaName }}</span>
              </div>
              <span v-else class="text-ink-faint">{{ t('accountSettings.activity.history.noDetails') }}</span>
            </td>
            <td class="order-2 ml-auto text-ink-muted text-xs whitespace-nowrap md:ml-0 md:table-cell max-md:!border-0 max-md:!p-0 md:pr-4 md:text-right">
              {{ formatDate(activity.createdAt, 'dateTime') }}
            </td>
            <td class="order-3 md:table-cell max-md:!border-0 max-md:!p-0 md:text-center md:w-8">
              <button type="button"
                class="opacity-60 md:opacity-0 md:group-hover:opacity-100 focus-visible:!opacity-100 text-ink-faint hover:text-red-400 transition-all disabled:opacity-30"
                :title="t('accountSettings.activity.history.remove')"
                :disabled="activity.ids.some(id => deletingIds.has(id))"
                @click.stop="emit('delete', activity.ids)"
                @keydown.stop
              >
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                  <path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" />
                </svg>
              </button>
            </td>
          </tr>
        </tbody>
      </table>

      <button type="button"
        v-if="hasMore"
        class="nd-btn mt-4 w-full"
        :disabled="loadingMore"
        @click="emit('load-more')"
      >
        {{ loadingMore ? t('accountSettings.activity.history.loading') : t('accountSettings.activity.history.loadMore') }}
      </button>
    </div>
  </section>
</template>
