<script setup lang="ts">
import type { GrammarAccessOutcome } from '~/composables/useGrammarAccess';
import type { SearchableGrammarPoint } from '~/utils/grammar';

/**
 * Shown above search results only when the backend reports a combination access outcome (`trial`,
 * `limited-patreon`, `limited-sign-in`). Active grammar chips already live in the search bar.
 */
const props = withDefaults(
  defineProps<{
    slugs?: readonly string[];
    excluded?: readonly string[];
    catalog?: ReadonlyMap<string, SearchableGrammarPoint>;
    access?: GrammarAccessOutcome | null;
    words?: Record<string, string>;
  }>(),
  { slugs: () => [], excluded: () => [], catalog: () => new Map(), access: null, words: () => ({}) },
);

const { t } = useI18n();
const localePath = useLocalePath();
const { openLoginModal } = useLoginModal();

const ACCESS_MESSAGES: Partial<Record<GrammarAccessOutcome, string>> = {
  trial: 'searchFilters.noticeTrial',
  'limited-patreon': 'searchFilters.noticeLimitedPatreon',
  'limited-sign-in': 'searchFilters.noticeLimitedSignIn',
};

const isLimited = computed(() => props.access === 'limited-sign-in' || props.access === 'limited-patreon');

watch(
  () => props.access,
  (access) => {
    if (!import.meta.client || !access || !ACCESS_MESSAGES[access]) return;
    usePostHog()?.capture('grammar_filter_notice_shown', {
      access,
      grammar_count: props.slugs.length + props.excluded.length,
    });
  },
  { immediate: true },
);

function trackPlusCta() {
  if (!props.access) return;
  usePostHog()?.capture('grammar_filter_cta_clicked', { access: props.access });
}
</script>

<template>
  <UiCallout
    v-if="access && ACCESS_MESSAGES[access]"
    :variant="isLimited ? 'warning' : 'info'"
    data-testid="grammar-filter-notice"
    :class="isLimited ? 'mx-4 my-4 md:mx-0' : 'mx-4 my-3 md:mx-0'"
  >
    <div
      v-if="isLimited"
      class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      data-testid="grammar-filter-notice-access"
      :data-access="access"
    >
      <p class="font-medium text-white">
        {{ t(ACCESS_MESSAGES[access] ?? '') }}
      </p>
      <div class="flex shrink-0 flex-wrap items-center gap-2">
        <button
          v-if="access === 'limited-sign-in'"
          type="button"
          class="nd-btn-primary px-4 py-2 text-sm font-medium"
          @click="openLoginModal('grammar_combo')"
        >
          {{ t('searchFilters.grammarComboSignIn') }}
        </button>
        <NuxtLink
          :to="localePath('/plus')"
          :class="
            access === 'limited-sign-in'
              ? 'nd-btn px-4 py-2 text-sm font-medium'
              : 'nd-btn-primary px-4 py-2 text-sm font-medium'
          "
          @click="trackPlusCta"
        >
          {{ t('searchFilters.grammarComboSeePatreon') }}
        </NuxtLink>
      </div>
    </div>
    <p
      v-else
      class="flex flex-wrap items-center gap-x-3 gap-y-1"
      data-testid="grammar-filter-notice-access"
      :data-access="access"
    >
      <span>{{ t(ACCESS_MESSAGES[access] ?? '') }}</span>
      <NuxtLink :to="localePath('/plus')" class="font-semibold text-white underline underline-offset-2 hover:text-white/80" @click="trackPlusCta">
        {{ t('searchFilters.grammarComboSeePatreon') }}
      </NuxtLink>
    </p>
  </UiCallout>
</template>
