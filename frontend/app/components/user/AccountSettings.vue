<script setup lang="ts">
import { mdiCellphone, mdiMonitor, mdiRefresh, mdiTablet } from '@mdi/js';
import { useI18n } from 'vue-i18n';

import type { UserSession } from '@/stores/auth';
import { handleApiError } from '~/utils/apiError';
import SettingsSection from './SettingsSection.vue';

const { t } = useI18n();
const { formatDate } = useFormat();

const user_store = userStore();
const sdk = useNadeshikoSdk();

const sessionsActionLoading = ref(false);
const sessionsError = ref('');
const deletingAccount = ref(false);
const deleteAccountError = ref('');
const loggingOut = ref(false);
const exportingData = ref(false);

const editingEmail = ref(false);
const newEmail = ref('');
const changingEmail = ref(false);
const changeEmailMessage = ref('');
const changeEmailError = ref('');

const requestEmailChange = async () => {
  if (changingEmail.value || !newEmail.value.trim()) return;
  changingEmail.value = true;
  changeEmailMessage.value = '';
  changeEmailError.value = '';
  try {
    const result = await user_store.changeEmail(newEmail.value.trim());
    if (result.success) {
      changeEmailMessage.value = t('accountSettings.account.changeEmailSuccess');
      editingEmail.value = false;
    } else {
      changeEmailError.value = result.error || t('accountSettings.account.changeEmailFailed');
    }
  } finally {
    changingEmail.value = false;
  }
};

const sessionsData = ref<UserSession[]>([]);
const sessionsLoading = ref(false);
const sessionRows = computed(() =>
  [...sessionsData.value].sort((a, b) => Number(isCurrentSession(b.token)) - Number(isCurrentSession(a.token))),
);

const refreshSessions = async () => {
  sessionsLoading.value = true;
  try {
    sessionsData.value = await user_store.listSessions();
  } finally {
    sessionsLoading.value = false;
  }
};

onMounted(() => {
  void refreshSessions();
});

function deviceType(userAgent?: string | null) {
  if (!userAgent) return 'unknownDevice';
  if (/ipad|tablet/i.test(userAgent)) return 'tablet';
  if (/mobi|android|iphone|ipod/i.test(userAgent)) return 'mobile';
  return 'desktop';
}

const deviceIcons = { mobile: mdiCellphone, tablet: mdiTablet, desktop: mdiMonitor, unknownDevice: mdiMonitor };

const detectOperatingSystem = (userAgent?: string | null) => {
  if (!userAgent) return t('accountSettings.account.sessionDetails.unknownOs');

  const ua = userAgent.toLowerCase();
  if (ua.includes('windows')) return 'Windows';
  if (ua.includes('android')) return 'Android';
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) return 'iOS';
  if (ua.includes('mac os x') || ua.includes('macintosh')) return 'macOS';
  if (ua.includes('cros')) return 'ChromeOS';
  if (ua.includes('linux')) return 'Linux';
  return t('accountSettings.account.sessionDetails.unknownOs');
};

const detectBrowser = (userAgent?: string | null) => {
  if (!userAgent) return t('accountSettings.account.sessionDetails.unknownBrowser');

  const ua = userAgent.toLowerCase();
  if (ua.includes('edg/')) return 'Edge';
  if (ua.includes('opr/') || ua.includes('opera/')) return 'Opera';
  if (ua.includes('firefox/')) return 'Firefox';
  if (ua.includes('chrome/')) return 'Chrome';
  if (ua.includes('safari/')) return 'Safari';
  return t('accountSettings.account.sessionDetails.unknownBrowser');
};

const formatUserAgent = (userAgent?: string | null) => {
  const device = deviceType(userAgent);
  if (!userAgent) return t('accountSettings.account.sessionDetails.unknownDevice');
  const label = {
    desktop: t('accountSettings.account.sessionDetails.desktop'),
    tablet: t('accountSettings.account.sessionDetails.tablet'),
    mobile: t('accountSettings.account.sessionDetails.mobile'),
    unknownDevice: t('accountSettings.account.sessionDetails.unknownDevice'),
  }[device];
  return [label, detectOperatingSystem(userAgent), detectBrowser(userAgent)].join(' · ');
};

const isCurrentSession = (token?: string) => {
  return !!token && token === user_store.currentSessionToken;
};

const revokeSingleSession = async (token?: string) => {
  if (!token || sessionsActionLoading.value) return;

  sessionsActionLoading.value = true;
  sessionsError.value = '';
  try {
    const success = await user_store.revokeSession(token);
    if (!success) {
      sessionsError.value = t('accountSettings.account.sessions.errors.revokeSingle');
      return;
    }

    if (user_store.isLoggedIn) {
      await refreshSessions();
    }
  } finally {
    sessionsActionLoading.value = false;
  }
};

const revokeOtherUserSessions = async () => {
  if (sessionsActionLoading.value) return;

  sessionsActionLoading.value = true;
  sessionsError.value = '';
  try {
    const success = await user_store.revokeOtherSessions();
    if (!success) {
      sessionsError.value = t('accountSettings.account.sessions.errors.revokeOthers');
      return;
    }

    await refreshSessions();
  } finally {
    sessionsActionLoading.value = false;
  }
};

const revokeAllUserSessions = async () => {
  if (sessionsActionLoading.value) return;
  if (!confirm(t('accountSettings.account.sessions.confirmRevokeAll'))) return;

  sessionsActionLoading.value = true;
  sessionsError.value = '';
  try {
    const success = await user_store.revokeSessions();
    if (!success) {
      sessionsError.value = t('accountSettings.account.sessions.errors.revokeAll');
      return;
    }
  } finally {
    sessionsActionLoading.value = false;
  }
};

const exportData = async () => {
  if (exportingData.value) return;
  exportingData.value = true;
  try {
    const data = await sdk.exportUserData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nadeshiko-data-export.json';
    a.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    // The download simply never starts otherwise, with nothing on screen to say why.
    handleApiError('account:data-export-failed', error, { toastKey: 'accountSettings.account.exportError' });
  } finally {
    exportingData.value = false;
  }
};

const deleteCurrentAccount = async () => {
  if (deletingAccount.value) return;
  if (!confirm(t('accountSettings.account.confirmDeleteAccount'))) return;

  deletingAccount.value = true;
  deleteAccountError.value = '';
  try {
    const success = await user_store.deleteAccount();
    if (!success) {
      deleteAccountError.value = t('accountSettings.account.deleteAccountError');
      return;
    }

    await user_store.logout(t('accountSettings.account.accountDeleted'));
  } finally {
    deletingAccount.value = false;
  }
};

const logoutCurrentUser = async () => {
  if (loggingOut.value) return;
  loggingOut.value = true;
  try {
    await user_store.logout();
  } finally {
    loggingOut.value = false;
  }
};
</script>

<template>
  <section class="nd-settings-section" :aria-label="$t('accountSettings.account.infoTitle')">
    <div class="flex flex-wrap items-center gap-4">
      <span aria-hidden="true" class="grid size-14 shrink-0 place-items-center rounded-full bg-brand/10 text-xl font-semibold text-brand">
        {{ Array.from(user_store.userName?.trim() || '?')[0]?.toUpperCase() }}
      </span>
      <div class="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
        <span class="sr-only">{{ $t('accountSettings.account.usernameLabel') }}</span>
        <p data-testid="account-username" class="text-lg font-semibold text-ink">
          {{ user_store.userName || $t('accountSettings.account.notAvailable') }}
        </p>
        <span class="sr-only">{{ $t('accountSettings.account.emailLabel') }}</span>
        <p data-testid="account-email" class="nd-settings-row-desc">
          {{ user_store.userEmail || $t('accountSettings.account.notAvailable') }}
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-if="!editingEmail"
          type="button"
          class="nd-btn shrink-0"
          @click="editingEmail = true; newEmail = ''; changeEmailMessage = ''; changeEmailError = ''"
        >
          {{ $t('accountSettings.account.changeEmail') }}
        </button>
        <button type="button" data-testid="account-sign-out" class="nd-btn shrink-0" :disabled="loggingOut" @click="logoutCurrentUser">
          {{ loggingOut ? $t('accountSettings.account.loggingOut') : $t('accountSettings.account.logout') }}
        </button>
      </div>
    </div>
    <template v-if="editingEmail">
      <div class="flex flex-wrap items-center gap-2 mt-2">
        <input
          v-model="newEmail"
          type="email"
          :placeholder="$t('accountSettings.account.changeEmailPlaceholder')"
          class="nd-input min-w-0 grow basis-60"
          :aria-label="$t('accountSettings.account.emailLabel')"
          :disabled="changingEmail"
          @keyup.enter="requestEmailChange"
        />
        <button
          type="button"
          class="nd-btn"
          :disabled="changingEmail || !newEmail.trim()"
          @click="requestEmailChange"
        >
          {{ changingEmail ? $t('accountSettings.account.changeEmailSending') : $t('accountSettings.account.changeEmailSend') }}
        </button>
        <button
          type="button"
          class="nd-btn"
          @click="editingEmail = false; changeEmailError = ''"
        >
          {{ $t('accountSettings.account.changeEmailCancel') }}
        </button>
      </div>
    </template>
    <p v-if="changeEmailMessage" class="text-green-400 text-sm mt-1.5">{{ changeEmailMessage }}</p>
    <p v-if="changeEmailError" class="text-[var(--danger)] text-sm mt-1.5">{{ changeEmailError }}</p>
  </section>

  <SettingsSection :title="$t('accountSettings.account.sessions.title')" data-testid="sessions-card">
    <template #badge>
      <button
        type="button"
        class="ms-auto inline-flex size-8 items-center justify-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink"
        :disabled="sessionsLoading || sessionsActionLoading"
        :title="$t('accountSettings.account.sessions.refresh')"
        :aria-label="$t('accountSettings.account.sessions.refresh')"
        @click="refreshSessions()"
      >
        <UiBaseIcon :path="mdiRefresh" size="18" :class="{ 'animate-spin motion-reduce:animate-none': sessionsLoading }" />
      </button>
    </template>
    <p v-if="sessionsError" role="alert" class="nd-settings-item text-sm text-[var(--danger)]">{{ sessionsError }}</p>
    <p v-if="sessionsLoading" data-testid="sessions-loading" role="status" class="nd-settings-item text-sm text-ink-muted">
      {{ $t('accountSettings.account.sessions.loading') }}
    </p>
    <template v-else>
      <div
        v-for="session in sessionRows"
        :key="session.token"
        :data-testid="isCurrentSession(session.token) ? 'session-row-current' : 'session-row'"
        class="nd-settings-item flex flex-wrap items-center gap-3"
      >
        <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-surface text-ink-muted" aria-hidden="true">
          <UiBaseIcon :path="deviceIcons[deviceType(session.userAgent)]" size="20" />
        </span>
        <div class="min-w-0 flex-1 basis-44">
          <p class="nd-settings-row-title flex flex-wrap items-center gap-x-3 gap-y-1">
            <span class="sr-only">{{ $t('accountSettings.account.sessions.table.userAgent') }}</span>
            {{ formatUserAgent(session.userAgent) }}
            <span v-if="isCurrentSession(session.token)" class="inline-flex items-center gap-1.5 text-xs text-ink-muted">
              <span class="size-1.5 rounded-full bg-emerald-500" />{{ $t('accountSettings.account.sessions.current') }}
            </span>
          </p>
          <div class="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-muted">
            <span>{{ $t('accountSettings.account.sessions.table.created') }} · {{ formatDate(session.createdAt, 'dateTime') }}</span>
            <span>{{ $t('accountSettings.account.sessions.table.expires') }} · {{ formatDate(session.expiresAt, 'dateTime') }}</span>
          </div>
        </div>
        <button
          v-if="!isCurrentSession(session.token)"
          type="button"
          class="nd-btn ms-auto"
          :disabled="sessionsActionLoading"
          @click="revokeSingleSession(session.token)"
        >
          {{ $t('accountSettings.account.sessions.revoke') }}
        </button>
      </div>
      <p v-if="!sessionRows.length" data-testid="sessions-empty-state" class="nd-settings-item text-sm text-ink-muted">
        {{ $t('accountSettings.account.sessions.empty') }}
      </p>
    </template>
    <div class="nd-settings-item flex flex-wrap justify-end gap-2">
      <button type="button" class="nd-btn !h-auto !whitespace-normal max-sm:w-full" :disabled="sessionsLoading || sessionsActionLoading" @click="revokeOtherUserSessions">
        {{ $t('accountSettings.account.sessions.logoutOtherDevices') }}
      </button>
      <button type="button" class="nd-btn-danger !h-auto max-sm:w-full" :disabled="sessionsLoading || sessionsActionLoading" @click="revokeAllUserSessions">
        {{ $t('accountSettings.account.sessions.logoutAllSessions') }}
      </button>
    </div>
  </SettingsSection>

  <SettingsSection :title="$t('accountSettings.account.additionalTitle')">
    <div class="nd-settings-item">
      <div class="nd-settings-row">
        <div class="min-w-0 flex-1">
          <p class="nd-settings-row-title">{{ $t('accountSettings.account.exportData') }}</p>
          <p class="nd-settings-row-desc">{{ $t('accountSettings.account.exportDataDescription') }}</p>
        </div>
        <button
          type="button"
          data-testid="account-export"
          class="nd-btn shrink-0"
          :disabled="exportingData"
          @click="exportData"
        >
          {{ exportingData ? $t('accountSettings.account.exportingData') : $t('accountSettings.account.exportData') }}
        </button>
      </div>
    </div>

    <div class="nd-settings-item">
      <div class="nd-settings-row">
        <div class="min-w-0 flex-1">
          <p class="nd-settings-row-title">{{ $t('accountSettings.account.deleteAccount') }}</p>
        </div>
        <button
          type="button"
          data-testid="account-delete"
          class="nd-btn-danger shrink-0"
          :disabled="deletingAccount"
          @click="deleteCurrentAccount"
        >
          {{ deletingAccount ? $t('accountSettings.account.deletingAccount') : $t('accountSettings.account.deleteAccountButton') }}
        </button>
      </div>
      <p v-if="deleteAccountError" class="text-[var(--danger)] text-sm mt-2">{{ deleteAccountError }}</p>
    </div>
  </SettingsSection>
</template>
