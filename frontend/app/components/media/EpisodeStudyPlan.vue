<script setup lang="ts">
import type { Media, Segment } from '@brigadasos/nadeshiko-sdk';
import { mdiCreation } from '@mdi/js';
import { useVocabulary } from '~/composables/useVocabulary';
import { type EpisodeImpact, episodePlan, estimateSentenceBuckets } from '~/utils/episodePlan';
import type { EpisodeWordList, WordStatus } from '~/utils/episodePrep';
import { OPERATOR_HUES } from '~/utils/searchPopover';

export interface EpisodePlanSelection {
  ids: number[];
  unlockedById: Record<number, number>;
  hasImpact: boolean;
}

const props = defineProps<{
  list: EpisodeWordList;
  media: Media;
  states: Map<number, WordStatus>;
  base: number;
  ready: boolean;
  loading?: boolean;
  initialImpact?: EpisodeImpact | null;
  loadClip?: (id: string) => Promise<Segment | null>;
}>();
const emit = defineEmits<{
  login: [];
  reload: [];
  added: [id: number];
  plan: [selection: EpisodePlanSelection];
  openLevel: [level: 0 | 1 | 2 | 3];
}>();
const user = userStore();
const { isEnabled, hasProfile, overview } = useVocabulary();
const localePath = useLocalePath();
const { t } = useI18n();
const impact = shallowRef<EpisodeImpact | null>(props.initialImpact ?? null);
let usedInitialImpact = Boolean(props.initialImpact);
const pending = ref(false);
const failed = ref(false);
const retry = ref(0);
const profile = computed(() => user.isLoggedIn && isEnabled.value && hasProfile.value);
const report = computed(() => (impact.value && !impact.value.locked ? impact.value : null));
const isLockedPreview = computed(() => !report.value);
const plan = computed(() => (report.value ? episodePlan(props.list, props.states, impact.value) : []));
const hasSentences = computed(() => Boolean(report.value && report.value.totalRated > 0));

/** Count of known words in `props.states`, used to silently refresh impact after "I know it" clicks. */
const knownSignature = computed(() => {
  let count = 0;
  for (const status of props.states.values()) {
    if (status === 'known') count += 1;
  }
  return count;
});

/** Optimistic sentence unlocks from words just marked known in this session before the background refresh returns. */
const optimisticUnlocked = computed(() => {
  if (!report.value) return 0;
  let gain = 0;
  for (const step of report.value.learnNext) {
    if (props.states.get(step.wordId) === 'known' && step.unlocked && step.unlocked > 0) {
      gain += step.unlocked;
    }
  }
  return gain;
});

const liveReadable = computed(() => {
  if (!report.value) return 0;
  return Math.min(report.value.totalRated, report.value.readable + optimisticUnlocked.value);
});

const exampleBuckets = { i0: 38, i1: 24, i2: 18, i3Plus: 20 };

const activeBuckets = computed(() => {
  if (hasSentences.value && report.value) {
    const total = Math.max(1, report.value.totalRated);
    const b = report.value.buckets;
    if (b) {
      const shift = Math.min(b.i1, optimisticUnlocked.value);
      const i0 = Math.min(total, b.i0 + shift);
      const i1 = Math.max(0, b.i1 - shift);
      return {
        i0: (i0 / total) * 100,
        i1: (i1 / total) * 100,
        i2: (b.i2 / total) * 100,
        i3Plus: (b.i3Plus / total) * 100,
      };
    }
    const i0 = (liveReadable.value / total) * 100;
    return { i0, i1: 0, i2: 0, i3Plus: Math.max(0, 100 - i0) };
  }
  return report.value ? estimateSentenceBuckets(props.base) : exampleBuckets;
});

const pctInt = (v: number) => Math.round(v) + '%';

const bucketItems = computed(() => [
  { level: 0 as const, label: 'i+0', pct: activeBuckets.value.i0, color: 'light-dark(#2e7d63,#52b788)', neutral: false },
  { level: 1 as const, label: 'i+1', pct: activeBuckets.value.i1, color: 'light-dark(#527988,#6ea0b5)', neutral: false },
  { level: 2 as const, label: 'i+2', pct: activeBuckets.value.i2, color: 'light-dark(#8b97a8,#5e6b7c)', neutral: false },
  { level: 3 as const, label: 'i+3+', pct: activeBuckets.value.i3Plus, color: '', neutral: true },
]);

function emitPlan() {
  if (!report.value || report.value.isSample) {
    emit('plan', { ids: [], unlockedById: {}, hasImpact: false });
    return;
  }
  const unlockedById: Record<number, number> = {};
  for (const row of plan.value) {
    if (row.unlocked && row.unlocked > 0) unlockedById[row.word.id] = row.unlocked;
  }
  emit('plan', {
    ids: plan.value.map((row) => row.word.id),
    unlockedById,
    hasImpact: plan.value.length > 0,
  });
}
onMounted(emitPlan);
watch([report, plan], emitPlan);

let activeController: AbortController | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

async function fetchEpisodeImpact(silent: boolean) {
  if (!profile.value) {
    impact.value = null;
    failed.value = false;
    pending.value = false;
    return;
  }
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  if (!silent) {
    impact.value = null;
    failed.value = false;
    pending.value = true;
  }
  try {
    const result = await $fetch<EpisodeImpact>('/v1/search/comprehension/media/episode-impact', {
      method: 'POST',
      body: { mediaPublicId: props.media.publicId, episode: props.list.episode },
      signal: controller.signal,
      timeout: 15000,
      retry: 0,
    });
    if (!controller.signal.aborted) {
      impact.value = result;
      failed.value = false;
    }
  } catch {
    if (!controller.signal.aborted && !silent) failed.value = true;
  } finally {
    if (!controller.signal.aborted && !silent) pending.value = false;
  }
}

if (import.meta.client) {
  watch(
    () => [user.userId, profile.value, props.media.publicId, props.list.episode, overview.value?.revision, retry.value] as const,
    () => {
      if (usedInitialImpact) {
        usedInitialImpact = false;
        return;
      }
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      void fetchEpisodeImpact(false);
    },
    { immediate: true },
  );

  // Silently reconcile exact i+0/i+1/i+2/i+3+ counts after marking words known/unknown.
  watch(knownSignature, () => {
    if (!report.value) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void fetchEpisodeImpact(true);
    }, 350);
  });
}

onBeforeUnmount(() => {
  activeController?.abort();
  if (refreshTimer) clearTimeout(refreshTimer);
});
</script>

<template>
  <section
    id="study-plan"
    data-testid="episode-plan"
    :style="{ '--op': OPERATOR_HUES.grammar }"
    class="mt-4 scroll-mt-20 rounded-lg border border-hairline bg-card-background p-4 sm:p-5"
  >
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-base font-semibold text-ink">{{ t('episodePlan.title') }}</h2>
          <span v-if="report?.isSample" class="rounded bg-surface-lift px-2 py-0.5 text-xs font-semibold text-ink-muted">
            {{ t('episodePlan.sample') }}
          </span>
          <span
            v-else-if="isLockedPreview"
            class="inline-flex items-center gap-1 rounded bg-[color-mix(in_srgb,var(--op)_16%,transparent)] px-2 py-0.5 text-xs font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))]"
          >
            <UiBaseIcon :path="mdiCreation" size="12" w="w-3" h="h-3" />
            <span>Plus</span>
          </span>
        </div>
        <p v-if="!pending && !failed" class="mt-1 text-sm text-ink-muted">
          {{ t(report ? 'episodePlan.method' : 'episodePlan.guess') }}
        </p>
      </div>

      <!-- Search-bar Plus style CTA (same color-mix + mdiCreation treatment as SearchCommandMenu) -->
      <div v-if="isLockedPreview && !pending && !failed" class="flex shrink-0 flex-wrap items-center gap-2">
        <button
          v-if="!user.isLoggedIn"
          type="button"
          class="nd-btn nd-btn-sm text-ink"
          @click="emit('login')"
        >
          {{ t('episodePrep.signIn') }}
        </button>
        <NuxtLink
          v-else-if="!profile"
          class="nd-btn nd-btn-sm text-ink"
          :to="localePath('/tools/vocabulary')"
        >
          {{ t('episodePlan.setup') }}
        </NuxtLink>
        <NuxtLink
          data-testid="episode-plan-plus"
          class="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--op)_18%,transparent)] px-3 text-xs font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))] transition-colors hover:bg-[color-mix(in_srgb,var(--op)_28%,transparent)] focus-visible:outline-2 motion-reduce:transition-none"
          :to="localePath('/plus')"
        >
          <UiBaseIcon :path="mdiCreation" size="15" w="w-4" h="h-4" />
          <span>{{ t('episodePlan.upgrade') }}</span>
        </NuxtLink>
      </div>

      <div v-else-if="report && !pending && !failed" class="flex shrink-0 items-center gap-3">
        <output v-if="hasSentences" class="flex items-baseline gap-1.5 text-sm font-semibold tabular-nums">
          <span style="color:light-dark(#2e7d63,#52b788)">{{ pctInt(activeBuckets.i0) }}</span>
          <span class="text-xs font-normal text-ink-faint">({{ liveReadable }}/{{ report.totalRated }})</span>
        </output>
        <NuxtLink
          v-if="report.isSample"
          data-testid="episode-plan-plus"
          class="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--op)_18%,transparent)] px-3 text-xs font-semibold text-[color-mix(in_srgb,var(--op)_45%,var(--ink))] transition-colors hover:bg-[color-mix(in_srgb,var(--op)_28%,transparent)] focus-visible:outline-2 motion-reduce:transition-none"
          :to="localePath('/plus')"
        >
          <UiBaseIcon :path="mdiCreation" size="15" w="w-4" h="h-4" />
          <span>{{ t('episodePlan.upgrade') }}</span>
        </NuxtLink>
      </div>
    </div>

    <p v-if="pending || (profile && loading)" role="status" class="mt-2 text-ink-muted">…</p>
    <p v-else-if="failed || (profile && !ready)" class="mt-3 text-sm">
      {{ t('episodePrep.unavailable') }}
      <button type="button" class="nd-btn" @click="retry++; emit('reload')">{{ t('episodePrep.retry') }}</button>
    </p>

    <!-- Pure 4-segment i+0 / i+1 / i+2 / i+3+ bar (muted example when locked, live & clickable when unlocked) -->
    <div
      v-else
      class="mt-4"
      :class="isLockedPreview ? 'opacity-55' : ''"
      :aria-hidden="isLockedPreview || undefined"
    >
      <div
        class="flex h-2.5 w-full gap-px overflow-hidden rounded-full bg-control-hover"
        role="img"
        :aria-label="bucketItems.map((b) => `${b.label} ${pctInt(b.pct)}`).join(', ')"
      >
        <template v-for="item in bucketItems" :key="item.level">
          <button
            v-if="report && item.pct > 0"
            type="button"
            :data-testid="`episode-plan-level-${item.level}-bar`"
            class="h-full cursor-pointer transition-[width,filter] duration-300 hover:brightness-115"
            :class="item.neutral ? 'bg-control-hover' : ''"
            :style="{ width: `${item.pct}%`, ...(item.color ? { background: item.color } : {}) }"
            :aria-label="`${item.label} ${pctInt(item.pct)}`"
            @click="emit('openLevel', item.level)"
          />
          <div
            v-else
            class="h-full transition-[width] duration-300"
            :class="item.neutral ? 'bg-control-hover' : ''"
            :style="{ width: `${item.pct}%`, ...(item.color ? { background: item.color } : {}) }"
          />
        </template>
      </div>

      <div class="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs tabular-nums">
        <template v-for="item in bucketItems" :key="item.level">
          <button
            v-if="report && item.pct > 0"
            type="button"
            :data-testid="`episode-plan-level-${item.level}`"
            class="inline-flex cursor-pointer items-center gap-1.5 transition-opacity hover:underline"
            :class="item.neutral ? 'text-ink-muted hover:text-ink' : 'font-medium text-ink'"
            @click="emit('openLevel', item.level)"
          >
            <span
              class="size-2 rounded-full"
              :class="item.neutral ? 'bg-control-hover ring-1 ring-hairline' : ''"
              :style="item.color ? { background: item.color } : undefined"
              aria-hidden="true"
            />
            <span>{{ item.label }}</span>
            <span :class="item.neutral ? 'text-ink-faint' : 'text-ink-muted'">{{ pctInt(item.pct) }}</span>
          </button>
          <span
            v-else
            class="inline-flex items-center gap-1.5"
            :class="item.neutral ? 'text-ink-muted' : 'font-medium text-ink'"
          >
            <span
              class="size-2 rounded-full"
              :class="item.neutral ? 'bg-control-hover ring-1 ring-hairline' : ''"
              :style="item.color ? { background: item.color } : undefined"
              aria-hidden="true"
            />
            <span>{{ item.label }}</span>
            <span :class="item.neutral ? 'text-ink-faint' : 'text-ink-muted'">{{ pctInt(item.pct) }}</span>
          </span>
        </template>
      </div>
      <p class="mt-1.5 text-xs text-ink-faint">{{ t('episodePlan.inExplain') }}</p>
    </div>
  </section>
</template>
