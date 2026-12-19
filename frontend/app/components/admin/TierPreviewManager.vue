<script setup lang="ts">
import { mdiCheckCircle, mdiEyeOutline, mdiRestart, mdiShieldCrownOutline } from '@mdi/js';
import { useAdminTierPreview } from '~/composables/useAdminTierPreview';

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const { activeTierId, activeTier, tiers, loaded, pending, load, setTier } = useAdminTierPreview();
const error = ref<string | null>(null);

onMounted(() => {
  void load(true);
});

async function selectTier(tierId: string | null) {
  if (pending.value || activeTierId.value === tierId) return;
  error.value = null;
  try {
    await setTier(tierId);
  } catch {
    error.value = t('adminTierPreview.saveError');
  }
}
</script>

<template>
  <div class="space-y-6">
    <AdminUiPageHeader :title="t('adminTierPreview.title')">
      <template #meta>
        <AdminUiBadge v-if="activeTier" tone="info" dot>
          {{ t('adminTierPreview.activeBadge', { name: activeTier.displayName }) }}
        </AdminUiBadge>
        <AdminUiBadge v-else tone="neutral">
          {{ t('adminTierPreview.realAccountBadge') }}
        </AdminUiBadge>
      </template>
      <template v-if="activeTierId" #actions>
        <button
          type="button"
          class="nd-btn"
          :disabled="pending"
          data-testid="tier-preview-reset"
          @click="selectTier(null)"
        >
          <UiBaseIcon :path="mdiRestart" size="16" w="w-4" h="h-4" />
          {{ t('adminTierPreview.exit') }}
        </button>
      </template>
    </AdminUiPageHeader>

    <p class="max-w-2xl text-sm text-ink-muted">
      {{ t('adminTierPreview.description') }}
    </p>

    <p
      v-if="error"
      class="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-400"
      role="alert"
    >
      {{ error }}
    </p>

    <AdminUiCard :title="t('adminTierPreview.chooseTitle')">
      <div v-if="!loaded && tiers.length === 0" class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div v-for="n in 4" :key="n" class="h-28 animate-pulse rounded-lg bg-surface-lift" />
      </div>

      <div v-else class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <!-- Real admin account -->
        <button
          type="button"
          data-testid="tier-preview-option-real"
          :disabled="pending"
          :aria-pressed="activeTierId === null"
          class="flex flex-col items-start gap-2 rounded-lg border p-4 text-start transition-colors disabled:opacity-60"
          :class="
            activeTierId === null
              ? 'border-accent bg-accent/10'
              : 'border-hairline bg-background hover:bg-surface-hover'
          "
          @click="selectTier(null)"
        >
          <div class="flex w-full items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 font-semibold text-ink">
              <UiBaseIcon :path="mdiShieldCrownOutline" size="16" w="w-4" h="h-4" class="text-brand" />
              {{ t('adminTierPreview.realAccountTitle') }}
            </span>
            <UiBaseIcon
              v-if="activeTierId === null"
              :path="mdiCheckCircle"
              size="18"
              w="w-4.5"
              h="h-4.5"
              class="shrink-0 text-brand"
            />
          </div>
          <p class="text-xs text-ink-muted">{{ t('adminTierPreview.realAccountDesc') }}</p>
        </button>

        <!-- Configured tiers -->
        <button
          v-for="tier in tiers"
          :key="tier.id"
          type="button"
          :data-testid="`tier-preview-option-${tier.id}`"
          :disabled="pending"
          :aria-pressed="activeTierId === tier.id"
          class="flex flex-col items-start gap-2 rounded-lg border p-4 text-start transition-colors disabled:opacity-60"
          :class="
            activeTierId === tier.id
              ? 'border-sky-400 bg-sky-500/10'
              : 'border-hairline bg-background hover:bg-surface-hover'
          "
          @click="selectTier(tier.id)"
        >
          <div class="flex w-full items-center justify-between gap-2">
            <span class="inline-flex items-center gap-2 font-semibold text-ink">
              <UiBaseIcon :path="mdiEyeOutline" size="16" w="w-4" h="h-4" class="text-ink-muted" />
              {{ tier.displayName }}
            </span>
            <div class="flex items-center gap-1.5">
              <AdminUiBadge :tone="tier.isPatron ? 'success' : 'neutral'">
                {{ tier.isPatron ? t('adminTierPreview.plusTier') : t('adminTierPreview.freeTier') }}
              </AdminUiBadge>
              <UiBaseIcon
                v-if="activeTierId === tier.id"
                :path="mdiCheckCircle"
                size="18"
                w="w-4.5"
                h="h-4.5"
                class="shrink-0 text-sky-400"
              />
            </div>
          </div>
          <dl class="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-ink-muted">
            <span>{{ t('adminTierPreview.quota', { count: formatNumber(tier.monthlyQuotaLimit) }) }}</span>
            <span>{{ t('adminTierPreview.boosts', { count: formatNumber(tier.monthlyRequestBoosts) }) }}</span>
          </dl>
          <div v-if="tier.features.length" class="flex flex-wrap gap-1 pt-0.5">
            <span
              v-for="feature in tier.features"
              :key="feature"
              class="rounded bg-surface-lift px-1.5 py-0.5 font-mono text-[11px] text-ink-muted"
            >
              {{ feature }}
            </span>
          </div>
        </button>
      </div>
    </AdminUiCard>

    <AdminUiCard :title="t('adminTierPreview.notesTitle')">
      <ul class="list-disc space-y-1.5 ps-5 text-sm text-ink-muted">
        <li>{{ t('adminTierPreview.noteAdminKept') }}</li>
        <li>{{ t('adminTierPreview.noteScope') }}</li>
        <li>
          {{ t('adminTierPreview.noteBrowserOnly') }}
          <NuxtLink :to="localePath('/media')" class="font-medium text-brand hover:underline">
            {{ t('adminTierPreview.openSite') }}
          </NuxtLink>
        </li>
      </ul>
    </AdminUiCard>
  </div>
</template>
