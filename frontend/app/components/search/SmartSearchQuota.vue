<script setup lang="ts">
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import PlusLimitPanel from '~/components/common/PlusLimitPanel.vue';
import { useVocabulary } from '~/composables/useVocabulary';
import { authIntentStorage } from '~/utils/authAnalytics';
import {
  dismissPlusPanel,
  hasReportedPlusPanel,
  isPlusPanelDismissed,
  markPlusPanelReported,
  smartSearchDailyLimit,
} from '~/utils/featureNudges';
import { sessionIntentStorage } from '~/utils/nudgeBudget';
import { LOW_FREE_SMART_SEARCHES } from '~/utils/smartSearchQuota';
import { SUPPORT_TIERS } from '~/utils/supportTiers';

/**
 * Above the results of an i+N search, for a reader on the free daily samples: how many are left today, and,
 * once today's are gone, the inline Plus panel. The filter card shows the same count, but on a phone it sits
 * in a closed drawer.
 */

const { t } = useI18n();
const { formatUsdWhole } = useFormat();
const localePath = useLocalePath();
const { overview } = useVocabulary();

const remaining = computed(() => {
  if (!overview.value || isSmartSearchFilterAllowed(overview.value.access)) return null;
  const left = overview.value.quota?.remaining;
  return typeof left === 'number' ? left : null;
});
const limitHidden = ref(false);
const resetAt = computed(() => overview.value?.quota?.resetAtUtc ?? '');
const showLimitPanel = computed(
  () =>
    remaining.value === 0 &&
    !limitHidden.value &&
    !isPlusPanelDismissed(authIntentStorage(), 'smart_search', resetAt.value),
);
const dailyLimit = computed(() => smartSearchDailyLimit(overview.value?.quota));
const lowestPrice = formatUsdWhole(Math.min(...SUPPORT_TIERS.map((tier) => tier.priceUsd)));

function trackCta() {
  usePostHog()?.capture('smart_search_paywall_cta_clicked', { source: 'results', remaining: remaining.value });
}

function dismissLimit() {
  limitHidden.value = true;
  if (resetAt.value) dismissPlusPanel(authIntentStorage(), 'smart_search', resetAt.value);
}

function onLimitShown() {
  const period = resetAt.value;
  const session = sessionIntentStorage();
  if (hasReportedPlusPanel(session, 'smart_search', period)) return;
  markPlusPanelReported(session, 'smart_search', period);
  const level = useVocabulary().level?.value ?? null;
  usePostHog()?.capture('smart_search_paywall_shown', { source: 'quota-exhausted', level });
  usePostHog()?.capture('smart_search_limit_reached', { level, remaining: 0 });
}
</script>

<template>
  <PlusLimitPanel
    v-if="showLimitPanel"
    data-testid="smart-search-limit-panel"
    :title="t('plusLimit.smartSearch.title', { n: dailyLimit })"
    :body="t('plusLimit.smartSearch.body', { price: lowestPrice })"
    :action-label="t('plusLimit.seePlus')"
    :later-label="t('plusLimit.smartSearch.later')"
    :to="localePath('/plus')"
    placement="smart_search_quota"
    feature="smart_search"
    action-test-id="smart-search-limit-cta"
    @dismiss="dismissLimit"
    @shown="onLimitShown"
    @action="trackCta"
  />
  <NuxtLink
    v-else-if="remaining !== null"
    :to="`${localePath('/plus')}#support`"
    data-testid="smart-search-quota"
    class="mb-3 flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs transition-colors"
    :class="
      remaining <= LOW_FREE_SMART_SEARCHES
        ? 'border-brand/40 bg-brand/10 hover:bg-brand/15'
        : 'border-hairline bg-button-primary-main hover:bg-surface-hover'
    "
    @click="trackCta"
  >
    <span
      class="font-semibold tabular-nums"
      :class="remaining <= LOW_FREE_SMART_SEARCHES ? 'text-brand' : 'text-ink'"
    >
      {{ t('comprehensionFilter.freeRemaining', { count: remaining }) }}
    </span>
    <span class="text-ink-muted">
      <span class="font-semibold text-ink">{{ t('comprehensionFilter.paywall.title') }}</span>
      · {{ t('comprehensionFilter.paywall.price', { price: lowestPrice }) }}
    </span>
  </NuxtLink>
</template>
