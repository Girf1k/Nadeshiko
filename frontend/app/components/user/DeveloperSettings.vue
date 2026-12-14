<script setup lang="ts">
import SettingsSection from './SettingsSection.vue';
import { mdiKeyOutline, mdiPlus, mdiPencilOutline, mdiContentCopy, mdiDotsVertical, mdiAlertOutline } from '@mdi/js';
import { useTimeoutFn } from '@vueuse/core';

import type { ApiKeyListItem, ApiKeyScope } from '@/stores/api';
import { normalizeApiKey, API_KEY_SCOPES, READ_ONLY_API_KEY_SCOPES, FULL_ACCOUNT_API_KEY_SCOPES } from '@/stores/api';
import { handleApiError } from '~/utils/apiError';
import { FREE_MONTHLY_API_REQUESTS, HIGHEST_MONTHLY_API_REQUESTS } from '~/utils/supportTiers';

const { t } = useI18n();
const fieldId = useId();
const { formatDate, formatNumber } = useFormat();
const localePath = useLocalePath();
const api_store = apiStore();
const sdk = useNadeshikoSdk();
const isLoading = ref(false);
const generatedApiKey = ref<string | null>(null);
const deactivatedApiKey = ref(false);
const apiKeyCopied = ref(false);

// Clears the inline "Copied!" hint, and is cancelled on unmount by `useTimeoutFn`.
const { start: scheduleCopiedReset } = useTimeoutFn(() => (apiKeyCopied.value = false), 2000, { immediate: false });

async function copyApiKey() {
  if (!generatedApiKey.value) return;
  if (!(await copyToClipboard(generatedApiKey.value))) return;
  apiKeyCopied.value = true;
  scheduleCopiedReset();
}

const modalKeyName = ref('');

type ScopePreset = 'readOnly' | 'fullAccount' | 'custom';
const modalScopePreset = ref<ScopePreset>('readOnly');
const modalCustomScopes = ref<ApiKeyScope[]>([...READ_ONLY_API_KEY_SCOPES]);

// Default to read-only for third-party tools: extra write scopes create risk; missing scopes only require
// another visit.
const selectedScopes = computed<ApiKeyScope[]>(() => {
  if (modalScopePreset.value === 'readOnly') return [...READ_ONLY_API_KEY_SCOPES];
  if (modalScopePreset.value === 'fullAccount') return [...FULL_ACCOUNT_API_KEY_SCOPES];
  return modalCustomScopes.value;
});

const renameKeyId = ref<string | null>(null);
const renameKeyName = ref('');

// Tells "no API keys yet" apart from "the list could not be loaded".
const fetchApiKeyList = async (): Promise<unknown[] | null> => {
  const unwrap = (data: unknown): unknown[] => {
    if (Array.isArray(data)) return data;
    if (
      data &&
      typeof data === 'object' &&
      'apiKeys' in data &&
      Array.isArray((data as Record<string, unknown>).apiKeys)
    ) {
      return (data as Record<string, unknown>).apiKeys as unknown[];
    }
    return [];
  };

  const data = await sdk.authApiKeyList().catch((error: unknown) => {
    handleApiError('api-keys:list-failed', error, { toastKey: false });
    return null;
  });
  return data === null ? null : unwrap(data);
};

const fetchMe = () =>
  sdk.getMe().catch((error: unknown) => {
    // Quota falls back to placeholder numbers, which would otherwise read as a
    // genuine "0 requests used" to anyone whose session just failed to load.
    handleApiError('api-keys:quota-fetch-failed', error, { toastKey: false });
    return null;
  });

// These non-public routes carry the reader's session cookie during SSR, not the service key; listed keys
// belong to them.
const { data: apiData, refresh: refreshApiKeys } = await useAsyncData('developer-api-keys', async () => {
  const [keysRaw, meRes] = await Promise.all([fetchApiKeyList(), fetchMe()]);

  const keys = (Array.isArray(keysRaw) ? keysRaw : [])
    .map(normalizeApiKey)
    .filter((k) => k.isActive)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return {
    keys,
    loadFailed: keysRaw === null,
    quotaFailed: !meRes?.quota,
    quota: {
      quotaUsed: meRes?.quota?.used ?? 0,
      quotaLimit: meRes?.quota?.limit ?? FREE_MONTHLY_API_REQUESTS,
      quotaRemaining: meRes?.quota?.remaining ?? 0,
      periodEnd: meRes?.quota?.periodEnd ?? null,
      tier: meRes?.quota?.tier ?? null,
      burst: meRes?.quota?.burst ?? null,
    },
  };
});

const loadFailed = computed(() => apiData.value?.loadFailed ?? true);
const quotaFailed = computed(() => apiData.value?.quotaFailed ?? true);
const fieldOptions = computed(
  () =>
    apiData.value ?? {
      keys: [] as ApiKeyListItem[],
      quota: {
        quotaUsed: 0,
        quotaLimit: FREE_MONTHLY_API_REQUESTS,
        quotaRemaining: FREE_MONTHLY_API_REQUESTS,
        periodEnd: null,
        tier: null,
        burst: null,
      },
    },
);

const quotaPercentage = computed(() => {
  const used = fieldOptions.value.quota.quotaUsed;
  const limit = Math.max(1, fieldOptions.value.quota.quotaLimit);
  return (used / limit) * 100;
});

/** Show the burst ceiling separately from monthly quota: either can cause 429. A live counter would already be
 * stale at paint.
 */
const burstPerMinute = computed(() => {
  const burst = fieldOptions.value.quota.burst;
  if (!burst?.max || !burst.windowMs) return null;
  return Math.round(burst.max * (60_000 / burst.windowMs));
});

// The day the month's allowance comes back. `periodEnd` is the last instant of
// the period, so the refill is the day after it.
const quotaResetsOn = computed(() => {
  const periodEnd = fieldOptions.value.quota.periodEnd;
  if (!periodEnd) return null;
  const end = new Date(periodEnd);
  if (Number.isNaN(end.getTime())) return null;
  return formatDate(new Date(end.getTime() + 1));
});

const showCreateModal = ref(false);
const showRenameModal = ref(false);

const openCreateModal = () => {
  modalKeyName.value = '';
  modalScopePreset.value = 'readOnly';
  modalCustomScopes.value = [...READ_ONLY_API_KEY_SCOPES];
  showCreateModal.value = true;
};

const closeCreateModal = () => {
  showCreateModal.value = false;
};

const openRenameModal = (item: ApiKeyListItem) => {
  renameKeyId.value = item.id;
  renameKeyName.value = item.name;
  showRenameModal.value = true;
};

const closeRenameModal = () => {
  showRenameModal.value = false;
};

const confirmRenameApiKey = async () => {
  if (!renameKeyId.value || !renameKeyName.value) return;

  isLoading.value = true;

  try {
    // The store reports the failure and answers with a non-200 status rather than
    // throwing, so branching on `status` is the only way to notice it here.
    const response = await api_store.renameApiKey(renameKeyId.value, renameKeyName.value);
    if (response.status !== 200) {
      useToastError(t('accountSettings.developer.renameKeyError'));
      return;
    }
    closeRenameModal();
    await refreshApiKeys();
  } finally {
    isLoading.value = false;
  }
};

const confirmCreateApiKey = async () => {
  if (!modalKeyName.value || selectedScopes.value.length === 0) {
    return;
  }

  isLoading.value = true;
  generatedApiKey.value = null;

  try {
    const response = await api_store.createApiKeyGeneral(modalKeyName.value, selectedScopes.value);
    if (!response?.key) {
      useToastError(t('accountSettings.developer.createKeyError'));
      return;
    }
    generatedApiKey.value = response.key;
    closeCreateModal();
    await refreshApiKeys();
  } finally {
    isLoading.value = false;
  }
};

// Key labels are free text and readers do name them in Japanese, so Enter may
// be confirming an IME conversion rather than submitting -- see #399.
const createKeyEnterSubmit = useEnterSubmit(confirmCreateApiKey);
const renameKeyEnterSubmit = useEnterSubmit(confirmRenameApiKey);

const deactivateApiKey = async (item: ApiKeyListItem) => {
  try {
    isLoading.value = true;

    const response = await api_store.deactivateApiKey(item.id);
    if (response.status !== 200) {
      useToastError(t('accountSettings.developer.deactivateKeyError'));
      return;
    }
    deactivatedApiKey.value = true;
    await refreshApiKeys();
  } finally {
    isLoading.value = false;
  }
};
</script>

<template>
  <SettingsSection :title="$t('accountSettings.developer.apiUsageTitle')">
    <template v-if="!quotaFailed" #badge>
      <span class="ms-auto rounded-full bg-surface px-2 py-0.5 text-xs tabular-nums text-ink-muted">
        {{ quotaPercentage.toFixed(0) }}%
      </span>
    </template>
    <div v-if="quotaFailed" class="nd-settings-item flex flex-wrap items-center justify-between gap-3" data-testid="quota-load-error">
      <p role="alert" class="text-sm text-ink-muted">{{ $t('errors.generic') }}</p>
      <button type="button" class="nd-btn" @click="refreshApiKeys()">{{ $t('searchContainer.retryButton') }}</button>
    </div>
    <template v-else>
      <div class="nd-settings-item">
        <p class="nd-settings-row-title tabular-nums">
          {{ $t('accountSettings.developer.apiUsageRemaining', {
            used: formatNumber(fieldOptions.quota.quotaUsed),
            limit: formatNumber(fieldOptions.quota.quotaLimit),
          }) }}
        </p>
        <div class="mt-3 h-2 overflow-hidden rounded-full bg-lift-strong" role="progressbar"
          :aria-label="$t('accountSettings.developer.apiUsageTitle')"
          :aria-valuenow="Math.min(100, Math.round(quotaPercentage))" aria-valuemin="0" aria-valuemax="100">
          <div class="h-full rounded-full bg-brand-solid transition-[width] motion-reduce:transition-none"
            :style="{ width: Math.min(100, quotaPercentage) + '%' }" />
        </div>
          <!--
            The two limits, side by side. They are exhausted independently and
            answer the same 429, so a page naming only the month leaves a reader
            who is bursting with no way to read their own error.
          -->
          <div v-if="quotaResetsOn || burstPerMinute" class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
              <span v-if="quotaResetsOn">
                  {{ $t('accountSettings.developer.quotaResets', { date: quotaResetsOn }) }}
                  <span v-if="fieldOptions.quota?.tier">
                      <!-- "Free" is the site's own word and is translated; supporter tiers keep their Patreon names. -->
                      &middot; {{ fieldOptions.quota.tier.id === 'free'
                        ? $t('accountSettings.developer.quotaTierFree')
                        : $t('accountSettings.developer.quotaTier', { tier: fieldOptions.quota.tier.displayName }) }}
                  </span>
              </span>
              <span v-if="burstPerMinute">
                  {{ $t('accountSettings.developer.burstLimit', { max: burstPerMinute }) }}
              </span>
          </div>
      </div>

      <div class="nd-settings-item space-y-1 text-sm text-ink-muted">
          <!-- Only on the free tier: an override or a Patreon tier already has its answer, and the placeholder shown
               when /me fails has no tier at all. -->
          <p v-if="fieldOptions.quota?.tier?.id === 'free'" data-testid="quota-patreon-hint">
              {{ $t('accountSettings.developer.patreonHint', { max: formatNumber(HIGHEST_MONTHLY_API_REQUESTS) }) }}
              <NuxtLink :to="localePath('/plus')" class="text-brand hover:underline">{{ $t('accountSettings.developer.patreonHintSupport') }}</NuxtLink>
              &middot;
              <NuxtLink :to="localePath('/user/connections')" class="text-brand hover:underline">{{ $t('accountSettings.developer.patreonHintLink') }}</NuxtLink>
          </p>
          <p>
              {{ t('accountSettings.developer.usageLimitMessage.prefix') }}
              <a href="mailto:contact@nadeshiko.co" class="text-brand hover:underline">contact@nadeshiko.co</a>.
          </p>
      </div>
    </template>
  </SettingsSection>

  <SettingsSection :title="$t('accountSettings.developer.apiKeyManagement')">
    <template #badge>
      <button type="button" class="nd-btn-accent ms-auto !h-auto" data-testid="add-api-key-button" @click="openCreateModal">
        <UiBaseIcon :path="mdiPlus" size="17" />
        {{ $t('accountSettings.developer.addApiKey') }}
      </button>
    </template>
    <div v-if="generatedApiKey" class="nd-settings-item">
      <UiCallout
        variant="tip"
        :title="$t('accountSettings.developer.keyCreated')"
        role="alert"
        data-testid="api-key-created-alert"
      >
        <div class="flex items-center gap-2">
          <code class="block min-w-0 flex-1 overflow-x-auto rounded bg-surface px-3 py-2 font-mono text-sm text-ink whitespace-nowrap">{{ generatedApiKey }}</code>
          <button
            type="button"
            class="shrink-0 rounded p-1.5 text-white hover:bg-white/10 transition-colors"
            :title="$t('accountSettings.developer.copyApiKey')"
            @click="copyApiKey"
          >
            <UiBaseIcon :path="mdiContentCopy" size="18" />
          </button>
        </div>
        <p v-if="apiKeyCopied" class="mt-1 text-xs text-white/80">{{ t('accountSettings.developer.copied') }}</p>
        <p class="mt-2">
          {{ $t('accountSettings.developer.keyCreatedMessage', { key: generatedApiKey }) }}
        </p>
      </UiCallout>
    </div>

    <div v-if="deactivatedApiKey" class="nd-settings-item">
      <UiCallout
        variant="info"
        :title="$t('accountSettings.developer.keyDeactivated')"
        role="alert"
        data-testid="api-key-deactivated-alert"
      />
    </div>


    <div v-if="isLoading" class="nd-settings-item text-sm text-ink-muted" role="status">
      {{ $t('common.loading') }}
    </div>
    <div v-if="loadFailed" class="nd-settings-item flex flex-wrap items-center justify-between gap-3" data-testid="api-keys-load-error">
      <p class="text-sm text-ink-muted" role="alert">{{ $t('accountSettings.developer.loadError') }}</p>
      <button type="button" class="nd-btn" @click="refreshApiKeys()">{{ $t('searchContainer.retryButton') }}</button>
    </div>
    <div v-if="!isLoading && !loadFailed && !fieldOptions.keys.length" class="nd-settings-item flex items-center gap-3">
      <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-surface text-ink-muted">
        <UiBaseIcon :path="mdiKeyOutline" size="20" />
      </span>
      <div>
        <p class="nd-settings-row-title">{{ $t('accountSettings.developer.noKeysFound') }}</p>
        <p class="nd-settings-row-desc">{{ $t('accountSettings.developer.noKeysMessage') }}</p>
      </div>
    </div>
    <div v-for="item in fieldOptions.keys" :key="item.id" class="nd-settings-item" data-testid="api-key-row">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span class="sr-only">{{ $t('accountSettings.developer.tableHeaders.name') }}</span>
            <p class="nd-settings-row-title [overflow-wrap:anywhere]">{{ item.name }}</p>
            <span class="inline-flex items-center gap-1.5 text-xs text-ink-muted">
              <span class="size-1.5 rounded-full" :class="item.isActive ? 'bg-emerald-500' : 'bg-ink-faint'" />
              <span class="sr-only">{{ $t('accountSettings.developer.tableHeaders.status') }}</span>
              {{ item.isActive ? $t('accountSettings.developer.statusActive') : $t('accountSettings.developer.statusInactive') }}
            </span>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-muted">
            <span class="sr-only">{{ $t('accountSettings.developer.tableHeaders.key') }}</span>
            <code class="break-all">{{ item.hint }}•••</code>
            <span>{{ $t('accountSettings.developer.tableHeaders.createdAt') }} · {{ formatDate(item.createdAt) }}</span>
          </div>
          <div v-if="item.permissions.length" class="mt-2 flex flex-wrap items-center gap-1.5">
            <span class="sr-only">{{ $t('accountSettings.developer.tableHeaders.permissions') }}</span>
            <span v-for="permission in item.permissions" :key="permission.name"
              class="rounded-md bg-surface px-2 py-1 text-xs text-ink-muted [overflow-wrap:anywhere]">
              {{ permission.name }}
            </span>
          </div>
        </div>
        <SearchDropdownContainer
            class="shrink-0"
            :dropdown-id="`nd-apikey-actions-${item.id}`"
            teleport
            teleport-align="end"
            dropdown-container-class="z-60 min-w-[15rem]"
        >
            <SearchDropdownMainButton
                :show-chevron="false"
                :aria-label="`${$t('accountSettings.developer.options')} · ${item.name}`"
                dropdown-button-class="nd-btn !size-9 !p-0"
            >
                <UiBaseIcon :path="mdiDotsVertical" w="w-5" h="h-5" size="20" />
            </SearchDropdownMainButton>
            <template #content>
                <SearchDropdownItem
                    :text="$t('accountSettings.developer.rename')"
                    :icon-path="mdiPencilOutline"
                    @click="openRenameModal(item)"
                />
                <SearchDropdownItem
                    danger
                    :text="$t('accountSettings.developer.deactivate')"
                    :icon-path="mdiAlertOutline"
                    @click="deactivateApiKey(item)"
                />
            </template>
        </SearchDropdownContainer>
      </div>
    </div>
  </SettingsSection>

    <CommonBaseModal
        data-testid="create-apikey-modal"
        :open="showCreateModal"
        overlay-class="items-center justify-center bg-fixed-scrim/40"
        panel-class="max-h-[calc(100%-3.5rem)] flex flex-col bg-background border border-hairline shadow-sm rounded-xl w-full sm:max-w-lg m-3 sm:mx-auto"
        @close="closeCreateModal"
    >
                <div
                    class="nd-modal-header"
                >
                    <h3 class="font-bold text-ink">{{ $t('accountSettings.developer.createApiKeyModal.title') }}</h3>
                    <button
                        type="button"
                        class="inline-flex flex-shrink-0 justify-center items-center h-8 w-8 rounded-md text-ink-muted hover:text-ink transition-all text-sm"
                        @click="closeCreateModal"
                    >
                        <span class="sr-only">{{ t('common.close') }}</span>
                        <svg aria-hidden="true"
                            class="w-3.5 h-3.5"
                            width="8"
                            height="8"
                            viewBox="0 0 8 8"
                            fill="none"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path
                                d="M0.772004 0.772004C0.907186 0.636856 1.08918 0.560669 1.279 0.560669C1.46882 0.560669 1.65081 0.636856 1.786 0.772004L6.228 5.21401C6.36315 5.34919 6.43933 5.53119 6.43933 5.72101C6.43933 5.91082 6.36315 6.09282 6.228 6.22801C6.09282 6.36315 5.91082 6.43933 5.721 6.43933C5.53119 6.43933 5.34919 6.36315 5.214 6.22801L0.772004 1.786C0.636856 1.65081 0.560669 1.46882 0.560669 1.279C0.560669 1.08918 0.636856 0.907186 0.772004 0.772004Z"
                                fill="currentColor"
                            />
                            <path
                                d="M6.228 0.772004C6.36315 0.907186 6.43933 1.08918 6.43933 1.279C6.43933 1.46882 6.36315 1.65081 6.228 1.786L1.786 6.22801C1.65081 6.36315 1.46882 6.43933 1.279 6.43933C1.08918 6.43933 0.907186 6.36315 0.772004 6.22801C0.636856 6.09282 0.560669 5.91082 0.560669 5.72101C0.560669 5.53119 0.636856 5.34919 0.772004 5.21401L5.214 0.772004C5.34919 0.636856 5.53119 0.560669 5.721 0.560669C5.91082 0.560669 6.09282 0.636856 6.228 0.772004Z"
                                fill="currentColor"
                            />
                        </svg>
                    </button>
                </div>
                <div class="overflow-y-auto p-4">
                    <div class="flex flex-col gap-4">
                        <div>
                            <label :for="`${fieldId}-modalKeyName`" class="block text-sm font-medium text-ink mb-1">
                                {{ $t('accountSettings.developer.createApiKeyModal.nameLabel') }}
                            </label>
                            <input
                                :id="`${fieldId}-modalKeyName`"
                                v-model="modalKeyName"
                                type="text"
                                class="nd-input"
                                :placeholder="$t('accountSettings.developer.createApiKeyModal.namePlaceholder')"
                                v-on="createKeyEnterSubmit"
                            />
                        </div>

                        <fieldset class="min-w-0">
                            <legend class="block text-sm font-medium text-ink mb-1">
                                {{ $t('accountSettings.developer.createApiKeyModal.scopesLabel') }}
                            </legend>
                            <div class="flex flex-col gap-2">
                                <label
                                    v-for="preset in (['readOnly', 'fullAccount', 'custom'] as const)"
                                    :key="preset"
                                    class="flex items-center gap-2 cursor-pointer rounded-lg border p-3 border-hairline hover:bg-lift transition-colors"
                                    :class="{ 'border-button-accent-main dark:border-button-accent-main': modalScopePreset === preset }"
                                >
                                    <input
                                        v-model="modalScopePreset"
                                        type="radio"
                                        :value="preset"
                                        :data-testid="`create-apikey-preset-${preset}`"
                                        class="shrink-0"
                                    />
                                    <span class="text-sm font-medium text-ink">
                                        {{ $t(`accountSettings.developer.createApiKeyModal.presets.${preset}.label`) }}
                                    </span>
                                </label>
                            </div>

                            <div v-if="modalScopePreset === 'custom'" class="mt-3 flex flex-col gap-1.5 pl-1">
                                <label
                                    v-for="scope in API_KEY_SCOPES"
                                    :key="scope"
                                    class="flex items-center gap-2 cursor-pointer text-sm text-ink"
                                >
                                    <input
                                        v-model="modalCustomScopes"
                                        type="checkbox"
                                        :value="scope"
                                        :data-testid="`create-apikey-scope-${scope}`"
                                    />
                                    <code class="font-mono text-xs">{{ scope }}</code>
                                </label>
                                <p v-if="modalCustomScopes.length === 0" class="text-xs text-red-400 mt-1">
                                    {{ $t('accountSettings.developer.createApiKeyModal.scopesRequired') }}
                                </p>
                            </div>
                        </fieldset>
                    </div>
                </div>
                <div
                    class="flex justify-end items-center gap-2 py-3 px-4 border-t dark:border-modal-border"
                >
                    <button
                        type="button"
                        data-testid="create-apikey-submit"
                        class="nd-btn-accent disabled:cursor-not-allowed"
                        :disabled="!modalKeyName || selectedScopes.length === 0 || isLoading"
                        @click="confirmCreateApiKey"
                    >
                        {{ $t('accountSettings.developer.createApiKeyModal.create') }}
                    </button>
                </div>
    </CommonBaseModal>

    <CommonBaseModal
        data-testid="rename-apikey-modal"
        :open="showRenameModal"
        overlay-class="items-center justify-center bg-fixed-scrim/40"
        panel-class="max-h-[calc(100%-3.5rem)] flex flex-col bg-background border border-hairline shadow-sm rounded-xl w-full sm:max-w-lg m-3 sm:mx-auto"
        @close="closeRenameModal"
    >
                <div
                    class="nd-modal-header"
                >
                    <h3 class="font-bold text-ink">{{ $t('accountSettings.developer.renameApiKeyModal.title') }}</h3>
                    <button
                        type="button"
                        class="inline-flex flex-shrink-0 justify-center items-center h-8 w-8 rounded-md text-ink-muted hover:text-ink transition-all text-sm"
                        @click="closeRenameModal"
                    >
                        <span class="sr-only">{{ t('common.close') }}</span>
                        <svg aria-hidden="true" class="w-3.5 h-3.5" width="8" height="8" viewBox="0 0 8 8" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <path d="M0.772004 0.772004C0.907186 0.636856 1.08918 0.560669 1.279 0.560669C1.46882 0.560669 1.65081 0.636856 1.786 0.772004L6.228 5.21401C6.36315 5.34919 6.43933 5.53119 6.43933 5.72101C6.43933 5.91082 6.36315 6.09282 6.228 6.22801C6.09282 6.36315 5.91082 6.43933 5.721 6.43933C5.53119 6.43933 5.34919 6.36315 5.214 6.22801L0.772004 1.786C0.636856 1.65081 0.560669 1.46882 0.560669 1.279C0.560669 1.08918 0.636856 0.907186 0.772004 0.772004Z" fill="currentColor" />
                            <path d="M6.228 0.772004C6.36315 0.907186 6.43933 1.08918 6.43933 1.279C6.43933 1.46882 6.36315 1.65081 6.228 1.786L1.786 6.22801C1.65081 6.36315 1.46882 6.43933 1.279 6.43933C1.08918 6.43933 0.907186 6.36315 0.772004 6.22801C0.636856 6.09282 0.560669 5.91082 0.560669 5.72101C0.560669 5.53119 0.636856 5.34919 0.772004 5.21401L5.214 0.772004C5.34919 0.636856 5.53119 0.560669 5.721 0.560669C5.91082 0.560669 6.09282 0.636856 6.228 0.772004Z" fill="currentColor" />
                        </svg>
                    </button>
                </div>
                <div class="overflow-y-auto p-4">
                    <div class="flex flex-col gap-4">
                        <div>
                            <label :for="`${fieldId}-renameKeyName`" class="block text-sm font-medium text-ink mb-1">
                                {{ $t('accountSettings.developer.renameApiKeyModal.nameLabel') }}
                            </label>
                            <input
                                :id="`${fieldId}-renameKeyName`"
                                v-model="renameKeyName"
                                type="text"
                                class="nd-input"
                                :placeholder="$t('accountSettings.developer.renameApiKeyModal.namePlaceholder')"
                                v-on="renameKeyEnterSubmit"
                            />
                        </div>
                    </div>
                </div>
                <div
                    class="flex justify-end items-center gap-2 py-3 px-4 border-t dark:border-modal-border"
                >
                    <button
                        type="button"
                        data-testid="rename-apikey-submit"
                        class="nd-btn-accent disabled:cursor-not-allowed"
                        :disabled="!renameKeyName || isLoading"
                        @click="confirmRenameApiKey"
                    >
                        {{ $t('accountSettings.developer.renameApiKeyModal.save') }}
                    </button>
                </div>
    </CommonBaseModal>

</template>
<style></style>
