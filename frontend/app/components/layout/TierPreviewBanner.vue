<script setup lang="ts">
import { useAdminTierPreview } from '~/composables/useAdminTierPreview';
import { userStore } from '~/stores/auth';

const store = userStore();
const { isAdmin, isImpersonating } = storeToRefs(store);
const localePath = useLocalePath();
const { activeTier, pending, load, setTier } = useAdminTierPreview();

watch(
  isAdmin,
  (admin) => {
    if (admin) void load();
  },
  { immediate: true },
);

async function exitPreview() {
  await setTier(null, { reload: true });
}
</script>

<template>
  <ClientOnly>
    <div
      v-if="isAdmin && !isImpersonating && activeTier"
      data-testid="tier-preview-banner"
      class="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 bg-[#38bdf8] px-4 py-2 text-sm font-medium text-fixed-black"
    >
      <!-- biome-ignore lint/a11y/noHeaderScope: vue-i18n scope, not a table header -->
      <i18n-t keypath="adminTierPreview.banner" tag="span" scope="global">
        <template #name><strong>{{ activeTier.displayName }}</strong></template>
      </i18n-t>
      <div class="flex items-center gap-2">
        <NuxtLink
          :to="localePath('/admin/preview')"
          class="rounded bg-black/10 px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-black/20"
        >
          {{ $t('adminTierPreview.switch') }}
        </NuxtLink>
        <button
          type="button"
          class="rounded bg-black/20 px-3 py-1 text-xs font-semibold transition-colors hover:bg-black/30 disabled:opacity-60"
          :disabled="pending"
          @click="exitPreview"
        >
          {{ $t('adminTierPreview.exit') }}
        </button>
      </div>
    </div>
  </ClientOnly>
</template>
