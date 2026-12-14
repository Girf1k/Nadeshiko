<script setup lang="ts">
import { mdiClose, mdiShieldAlertOutline } from '@mdi/js';
import type { WatchingPromptTitle } from '~/utils/trackerFilter';

const props = defineProps<{
  watchingTitles: WatchingPromptTitle[];
  planToWatchCount: number;
}>();

defineEmits<{ dismiss: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();

const primary = computed(() => props.watchingTitles[0] ?? null);
const extraCount = computed(() => Math.max(0, props.watchingTitles.length - 1));
</script>

<template>
  <UiCallout
    v-if="primary"
    variant="warning"
    :icon="mdiShieldAlertOutline"
    data-testid="tracker-spoiler-prompt"
    class="mx-4 my-3 md:mx-0"
  >
    <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <span>
        {{
          extraCount > 0
            ? t('trackerFilter.spoilerPromptMultiple', {
                title: primary.title,
                episode: primary.progress,
                others: extraCount,
              })
            : t('trackerFilter.spoilerPromptSingle', {
                title: primary.title,
                episode: primary.progress,
              })
        }}
      </span>
      <span aria-hidden="true" class="text-white/30">·</span>
      <NuxtLink
        :to="localePath('/plus')"
        data-testid="tracker-spoiler-prompt-cta"
        class="font-semibold text-white underline underline-offset-2 hover:text-white/80 transition-colors"
      >
        {{
          planToWatchCount > 0
            ? t('trackerFilter.spoilerPromptCtaWithPlanning')
            : t('trackerFilter.spoilerPromptCta')
        }}
      </NuxtLink>
    </div>
    <template #actions>
      <button
        type="button"
        data-testid="tracker-spoiler-prompt-dismiss"
        :aria-label="t('trackerFilter.dismissPrompt')"
        class="inline-flex items-center rounded p-1 text-white/70 hover:bg-white/10 hover:text-white transition-colors"
        @click="$emit('dismiss')"
      >
        <UiBaseIcon :path="mdiClose" size="16" w="w-4" h="h-4" />
      </button>
    </template>
  </UiCallout>
</template>
