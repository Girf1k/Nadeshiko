<script setup lang="ts">
import SettingsSection from './SettingsSection.vue';
import { mdiDeleteOutline, mdiPause, mdiPlay, mdiTextBoxSearchOutline } from '@mdi/js';
import type { ListWordWatchesResponse } from '@brigadasos/nadeshiko-sdk';
import { useWordWatches, wordWatchErrorKey, type WordWatch } from '~/composables/useWordWatches';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { wordPath } from '~/composables/useNotifications';
import { useToastError, useToastSuccess } from '~/utils/toast';

/**
 * `/user/notifications` (task 52): notification settings. The reader's word alerts, and where each kind of notice
 * reaches them (the bell, email, or both). The notices themselves are read in the bell's floating panel, not here.
 */
const { t } = useI18n();
const localePath = useLocalePath();
const store = userStore();
const sdk = useNadeshikoSdk();
const watches = useWordWatches();

const alerts = ref<ListWordWatchesResponse | null>(null);
const alertsError = ref(false);
/** One change at a time: an alert action or a channel switch. */
const busy = ref(false);

async function loadAlerts() {
  alertsError.value = false;
  try {
    alerts.value = await watches.list();
  } catch (caught) {
    alertsError.value = true;
    handleApiError('notifications.alerts', caught, { toastKey: false });
  }
}

onMounted(loadAlerts);

/** Applies a change to the list in place; the limit does not move, so there is nothing to fetch again. */
function setAlerts(items: WordWatch[]) {
  if (!alerts.value) return;
  alerts.value = { ...alerts.value, items, activeCount: items.filter((item) => item.status === 'ACTIVE').length };
}

async function changeAlert(alert: WordWatch, patch: { mode?: WordWatch['mode']; paused?: boolean }) {
  if (busy.value) return;
  busy.value = true;
  try {
    const next = await watches.update(alert.id, patch);
    setAlerts((alerts.value?.items ?? []).map((item) => (item.id === next.id ? next : item)));
  } catch (caught) {
    useToastError(t(wordWatchErrorKey(apiErrorStatus(caught), patch.mode ?? alert.mode)));
  } finally {
    busy.value = false;
  }
}

async function removeAlert(alert: WordWatch) {
  if (busy.value) return;
  busy.value = true;
  try {
    await watches.remove(alert.id);
    setAlerts((alerts.value?.items ?? []).filter((item) => item.id !== alert.id));
  } catch (caught) {
    handleApiError('notifications.alert-remove', caught, { toastKey: 'notifications.watch.error' });
  } finally {
    busy.value = false;
  }
}


function statusLabel(alert: WordWatch): string {
  if (alert.status === 'PAUSED') return t('notifications.alerts.statusPaused');
  if (alert.status === 'FULFILLED') return t('notifications.alerts.statusFulfilled');
  return alert.mode === 'FIRST' ? t('notifications.alerts.modeFirst') : t('notifications.alerts.modeNew');
}

/**
 * Channels and email preferences: one card for everything Nadeshiko sends (the bell and product emails).
 * Absent means on for both; email categories also follow the master `productEmails.enabled` switch.
 * Sends only the key that changed, merged over stored preferences, so concurrent device edits are kept.
 */
const SITE_CATEGORIES = ['words', 'requests', 'reports'] as const;
type SiteCategory = (typeof SITE_CATEGORIES)[number];
const NOTIFICATION_CATEGORIES = ['words', 'requests', 'recap', 'checkins', 'updates'] as const;
type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

const channels = [...new Set([...SITE_CATEGORIES, ...NOTIFICATION_CATEGORIES])].map(category => ({
  category,
  site: SITE_CATEGORIES.find(key => key === category),
  email: NOTIFICATION_CATEGORIES.find(key => key === category),
}));

const emailMasterOn = computed(() => store.preferences?.productEmails?.enabled !== false);

function isSiteOn(category: SiteCategory): boolean {
  return store.preferences?.siteNotifications?.[category] !== false;
}

function isEmailOn(category: NotificationCategory): boolean {
  return emailMasterOn.value && store.preferences?.productEmails?.[category] !== false;
}

async function toggleEmailMaster() {
  if (busy.value) return;
  busy.value = true;
  const next = !emailMasterOn.value;
  try {
    const productEmails = { ...(store.preferences?.productEmails ?? {}), enabled: next };
    await sdk.updateUserPreferences({ productEmails });
    store.preferences = { ...(store.preferences ?? {}), productEmails };
    usePostHog()?.capture('setting_changed', { setting_name: 'productEmails', value: next });
    useToastSuccess(
      t(next ? 'accountSettings.account.productEmailsOnToast' : 'accountSettings.account.productEmailsOffToast'),
    );
  } catch (caught) {
    handleApiError('account:product-emails-toggle-failed', caught, {
      toastKey: 'accountSettings.account.preferenceError',
      context: { 'preference.key': 'productEmails' },
    });
  } finally {
    busy.value = false;
  }
}

async function toggleSiteChannel(category: SiteCategory) {
  if (busy.value) return;
  busy.value = true;
  const next = !isSiteOn(category);
  try {
    const siteNotifications = { ...(store.preferences?.siteNotifications ?? {}), [category]: next };
    await sdk.updateUserPreferences({ siteNotifications });
    store.preferences = { ...(store.preferences ?? {}), siteNotifications };
    usePostHog()?.capture('setting_changed', { setting_name: `notifications.${category}.site`, value: next });
    useToastSuccess(
      t(next ? 'accountSettings.emails.turnedOn' : 'accountSettings.emails.turnedOff', {
        name: `${t(`accountSettings.emails.${category}Title`)} (${t('notifications.channels.site')})`,
      }),
    );
  } catch (caught) {
    handleApiError('notifications.channel', caught, { toastKey: 'accountSettings.emails.preferenceError' });
  } finally {
    busy.value = false;
  }
}

async function toggleEmailCategory(category: NotificationCategory) {
  if (busy.value || !emailMasterOn.value) return;
  busy.value = true;
  const next = !(store.preferences?.productEmails?.[category] !== false);
  try {
    const productEmails = { ...(store.preferences?.productEmails ?? {}), [category]: next };
    await sdk.updateUserPreferences({ productEmails });
    store.preferences = { ...(store.preferences ?? {}), productEmails };
    usePostHog()?.capture('setting_changed', { setting_name: `productEmails.${category}`, value: next });
    useToastSuccess(
      t(next ? 'accountSettings.emails.turnedOn' : 'accountSettings.emails.turnedOff', {
        name: t(`accountSettings.emails.${category}Title`),
      }),
    );
  } catch (caught) {
    handleApiError('account:product-emails-category-failed', caught, {
      toastKey: 'accountSettings.emails.preferenceError',
      context: { 'preference.key': `productEmails.${category}` },
    });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SettingsSection id="alerts" :title="$t('notifications.alerts.title')">
    <template #badge>
      <span v-if="alerts" class="rounded-full bg-surface px-2 py-0.5 text-xs tabular-nums text-ink-muted" data-testid="alerts-count">
        {{
          alerts.limit === null
            ? alerts.activeCount
            : $t('notifications.alerts.count', { active: alerts.activeCount, limit: alerts.limit })
        }}
      </span>
    </template>
    <div v-if="alertsError" class="nd-settings-item flex flex-wrap items-center justify-between gap-3">
      <p class="text-sm text-ink-muted" role="alert">{{ $t('notifications.alerts.loadError') }}</p>
      <button type="button" class="nd-btn" @click="loadAlerts">{{ $t('searchContainer.retryButton') }}</button>
    </div>
    <p v-else-if="!alerts" class="nd-settings-item text-sm text-ink-muted" role="status">{{ $t('common.loading') }}</p>
    <div v-else-if="alerts.items.length === 0" class="nd-settings-item">
      <p class="text-sm text-ink-muted">{{ $t('notifications.alerts.empty') }}</p>
    </div>

    <ul v-else class="divide-y divide-line-subtle" data-testid="alerts-list">
      <li v-for="alert in alerts.items" :key="alert.id" class="flex flex-wrap items-center gap-3 px-5 py-3.5">
        <NuxtLink :to="localePath(wordPath(alert))" class="min-w-0 flex-1 basis-36 break-words hover:underline" data-testid="alert-word">
          <span class="text-base font-semibold text-ink" lang="ja">{{ alert.query }}</span>
          <span class="block text-xs text-ink-muted mt-0.5">{{ statusLabel(alert) }}</span>
        </NuxtLink>
        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="alert.status === 'FULFILLED' && alert.matchMode !== 'CONTAINS'"
            type="button"
            class="nd-btn !h-8 !px-2.5 !text-xs"
            :disabled="busy"
            data-testid="alert-follow"
            @click="changeAlert(alert, { mode: 'NEW_SENTENCES' })"
          >
            <UiBaseIcon :path="mdiTextBoxSearchOutline" :size="14" w="w-3.5" h="h-3.5" aria-hidden="true" />
            {{ $t('notifications.alerts.followNew') }}
          </button>
          <button
            v-if="alert.status === 'ACTIVE'"
            type="button"
            class="nd-btn !h-8 !px-2.5 !text-xs"
            :disabled="busy"
            data-testid="alert-pause"
            @click="changeAlert(alert, { paused: true })"
          >
            <UiBaseIcon :path="mdiPause" :size="14" w="w-3.5" h="h-3.5" aria-hidden="true" />
            {{ $t('notifications.alerts.pause') }}
          </button>
          <button
            v-if="alert.status === 'PAUSED'"
            type="button"
            class="nd-btn !h-8 !px-2.5 !text-xs"
            :disabled="busy"
            data-testid="alert-resume"
            @click="changeAlert(alert, { paused: false })"
          >
            <UiBaseIcon :path="mdiPlay" :size="14" w="w-3.5" h="h-3.5" aria-hidden="true" />
            {{ $t('notifications.alerts.resume') }}
          </button>
          <button
            type="button"
            class="nd-btn !h-8 !px-2.5 !text-xs"
            :disabled="busy"
            :aria-label="$t('notifications.alerts.removeWord', { word: alert.query })"
            data-testid="alert-remove"
            @click="removeAlert(alert)"
          >
            <UiBaseIcon :path="mdiDeleteOutline" :size="14" w="w-3.5" h="h-3.5" aria-hidden="true" />
            {{ $t('notifications.alerts.remove') }}
          </button>
        </div>
      </li>
    </ul>
  </SettingsSection>

  <SettingsSection :title="$t('notifications.channels.title')" data-testid="site-notifications-card">
    <div class="nd-settings-item channel-row" data-testid="emails-card">
      <div class="col-span-2 min-w-0">
        <p class="nd-settings-row-title">{{ $t('accountSettings.emails.allTitle') }}</p>
        <p class="nd-settings-row-desc">{{ $t('accountSettings.emails.allDescription') }}</p>
      </div>
      <button
        type="button" class="nd-settings-switch justify-self-center"
        data-testid="product-emails-toggle"
        :aria-label="$t('accountSettings.emails.allTitle')"
        :disabled="busy"
        :aria-pressed="emailMasterOn"
        @click="toggleEmailMaster"
      />
    </div>
    <div class="nd-settings-item channel-row !py-2 text-center text-xs font-medium text-ink-muted" aria-hidden="true">
      <span />
      <span>{{ $t('notifications.channels.site') }}</span>
      <span>{{ $t('notifications.channels.email') }}</span>
    </div>
    <div v-for="row in channels" :key="row.category" class="nd-settings-item channel-row">
      <div class="min-w-0">
        <p class="nd-settings-row-title">{{ $t(`accountSettings.emails.${row.category}Title`) }}</p>
        <p class="nd-settings-row-desc">{{ $t(`accountSettings.emails.${row.category}Description`) }}</p>
      </div>
      <button
        v-if="row.site"
        type="button" class="nd-settings-switch justify-self-center"
        :data-testid="`channel-${row.site}-site`"
        :aria-label="`${$t(`accountSettings.emails.${row.site}Title`)}: ${$t('notifications.channels.site')}`"
        :aria-pressed="isSiteOn(row.site)"
        :disabled="busy"
        @click="row.site && toggleSiteChannel(row.site)"
      />
      <span v-else aria-hidden="true" class="text-center text-ink-faint">–</span>
      <button
        v-if="row.email"
        type="button" class="nd-settings-switch justify-self-center"
        :data-testid="`email-category-${row.email}`"
        :aria-label="`${$t(`accountSettings.emails.${row.email}Title`)}: ${$t('notifications.channels.email')}`"
        :aria-pressed="isEmailOn(row.email)"
        :disabled="busy || !emailMasterOn"
        @click="row.email && toggleEmailCategory(row.email)"
      />
      <span v-else aria-hidden="true" class="text-center text-ink-faint">–</span>
    </div>
  </SettingsSection>
</template>

<style scoped>
.channel-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(2, clamp(2.75rem, 8cqi, 5rem));
  align-items: center;
  column-gap: 0.5rem;
}
</style>
