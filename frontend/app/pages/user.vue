<script setup lang="ts">
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import {
  mdiAccountOutline,
  mdiBellOutline,
  mdiBookOpenVariantOutline,
  mdiCodeTags,
  mdiCogOutline,
  mdiFormatListBulletedSquare,
  mdiHistory,
  mdiLinkVariant,
  mdiMagnify,
  mdiPaletteOutline,
  mdiViewDashboardOutline,
} from '@mdi/js';
import SettingsShell from '~/components/layout/SettingsShell.vue';
import { splitLocalePrefix } from '~/utils/routes';

const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();

const store = userStore();

const tabsPreferences = computed(() => [
  { name: t('accountSettings.tabs.general'), icon: mdiCogOutline, route: '/user/settings' },
  { name: t('accountSettings.tabs.themes'), icon: mdiPaletteOutline, route: '/user/themes' },
  { name: t('accountSettings.tabs.notifications'), icon: mdiBellOutline, route: '/user/notifications' },
]);

const tabsAccount = computed(() => [
  { name: t('accountSettings.tabs.account'), icon: mdiAccountOutline, route: '/user/account' },
  { name: t('accountSettings.tabs.activity'), icon: mdiHistory, route: '/user/activity' },
  { name: t('accountSettings.tabs.connections'), icon: mdiLinkVariant, route: '/user/connections' },
]);

const tabsStudy = computed(() => [
  { name: 'Nadeshiko Studio', icon: mdiViewDashboardOutline, route: '/studio/vocabulary', trailingChevron: true },
  // Favorites, hidden titles, and hidden categories share the search-filters tab.
  { name: t('accountSettings.tabs.media'), icon: mdiMagnify, route: '/user/media' },
  { name: t('accountSettings.tabs.dictionaries'), icon: mdiBookOpenVariantOutline, route: '/user/dictionaries' },
  { name: t('accountSettings.tabs.collections'), icon: mdiFormatListBulletedSquare, route: '/user/collections' },
]);

const tabsAdvanced = computed(() => [
  { name: t('accountSettings.tabs.developer'), icon: mdiCodeTags, route: '/user/developer', trailingChevron: false },
  ...(store.isAdmin
    ? [
        {
          name: t('adminDashboard.nav.openDashboard'),
          icon: mdiViewDashboardOutline,
          route: '/admin',
          trailingChevron: true,
        },
      ]
    : []),
]);

const search = ref('');
const groups = computed(() => [
  { title: '', tabs: tabsPreferences.value },
  { title: t('accountSettings.menu.accountTitle'), tabs: tabsAccount.value },
  { title: t('accountSettings.menu.studyTitle'), tabs: tabsStudy.value },
  { title: t('accountSettings.menu.advancedTitle'), tabs: tabsAdvanced.value },
]);

const topics = computed<Record<string, string[]>>(() => ({
  '/user/settings': [t('accountSettings.general.interfaceTitle'), t('accountSettings.general.displaySectionTitle'), t('accountSettings.account.mediaNameLanguage'), t('accountSettings.account.translationLanguages'),
    t('accountSettings.account.mediaCard'), t('accountSettings.account.motion')],
  '/user/themes': [t('accountSettings.themes.appearance'), t('accountSettings.themes.patronThemes'),
    t('accountSettings.account.themeOptions.dark'), t('accountSettings.account.themeOptions.light')],
  '/user/notifications': [t('notifications.alerts.title'), t('notifications.channels.emailSection'), t('notifications.channels.siteSection')],
  '/user/account': [t('accountSettings.account.usernameLabel'), t('accountSettings.account.emailLabel'),
    t('accountSettings.account.sessions.title'), t('accountSettings.account.logout')],
  '/user/activity': [t('accountSettings.activity.heatmap.title'), t('accountSettings.activity.overview.title')],
  '/user/media': [t('accountSettings.account.defaultSearchCategory'), t('accountSettings.account.questionableContent'),
    t('accountSettings.account.manageMedia'), t('accountSettings.account.hiddenCategories')],
  '/user/dictionaries': ['Yomitan', t('accountSettings.dictionaries.title'), t('accountSettings.account.dictionaryLinks'), t('accountSettings.account.definitionSize')],
  '/studio/vocabulary': ['Anki', t('accountSettings.tabs.vocabulary'), 'JPDB', 'WaniKani', t('vocabulary.wordSets.title'),
    t('mining.menu.preferences'), t('vocabulary.derivations.title'), 'leeches', 'Card Health', 'Leech Rescue', t('cardHealth.tab'), t('cardHealth.checks'), t('cardHealth.duplicates'), t('cardHealth.missing'), t('mining.leeches.minLapsesLabel'), t('mining.leeches.history'), t('mining.leeches.frequentLapses'), t('mining.leeches.rescued'), 'AnkiConnect', t('accountSettings.anki.deckLabel'), t('accountSettings.anki.noteFields'), t('accountSettings.anki.profile')],
  '/user/collections': [t('accountSettings.collections.createButton'), t('accountSettings.collections.table.visibility')],
  '/user/connections': [t('connections.title'), 'Patreon', 'AniList'],
  '/user/developer': [t('accountSettings.developer.apiUsageTitle'), t('accountSettings.developer.apiKeyManagement')],
}));

function normalize(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
const filteredGroups = computed(() => {
  const query = normalize(search.value);
  return groups.value.map(group => ({
    title: group.title,
    tabs: group.tabs.filter(tab => normalize([group.title, tab.name, ...(topics.value[tab.route] ?? [])].join(' ')).includes(query)),
  })).filter(group => group.tabs.length);
});
const visibleTabs = computed(() => filteredGroups.value.flatMap(group => group.tabs));
function openFirstMatch(event: KeyboardEvent) {
  if (event.isComposing || !search.value.trim()) return;
  const query = normalize(search.value);
  const first = visibleTabs.value.find(tab => normalize(tab.name) === query) ?? visibleTabs.value[0];
  if (first) {
    search.value = '';
    void navigateTo(localePath(first.route));
  }
}

// Strip the locale prefix so tab selection is language-independent.
const activeTabRoute = computed(() => {
  const { localizedPath } = splitLocalePrefix(route.path);
  const normalized = localizedPath.replace(/\/+$/, '') || '/';
  return normalized === '/user' ? '/user/settings' : normalized;
});

const activeTab = computed(() => {
  return groups.value.flatMap(group => group.tabs).find(tab => tab.route === activeTabRoute.value);
});

definePageMeta({
  robots: false,
  // Nuxt applies parent middleware to all /user/** children, parent first.
  // URL-specific redirects remain in the pages that own them.
  middleware: ['auth', 'locale-preference'],
});

watch(activeTabRoute, () => {
  search.value = '';
});
</script>

<template>
  <SettingsShell :title="t('accountSettings.menu.title')" :label="t('accountSettings.menu.tabsAriaLabel')"
    :groups="filteredGroups" :active-tab-route="activeTabRoute" @select="search = ''">
    <template #search>
      <div class="relative md:mb-4">
        <UiBaseIcon :path="mdiMagnify" size="17" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
        <input v-model="search" type="search" autocomplete="off" data-testid="settings-search"
          :placeholder="t('accountSettings.menu.search')" :aria-label="t('accountSettings.menu.search')"
          class="nd-input !h-9 !rounded-full !bg-surface !ps-9 !text-sm"
          @keydown.enter="openFirstMatch" @keydown.esc="search = ''" />
      </div>
      <p v-if="!visibleTabs.length" role="status" class="px-2 py-4 text-sm text-ink-muted">{{ t('accountSettings.menu.noMatches') }}</p>
    </template>
    <div class="settings-content">
      <header v-if="activeTab" class="mb-6 flex items-center justify-between gap-3">
        <h1 class="text-2xl font-semibold tracking-tight text-ink">{{ activeTab.name }}</h1>
        <NuxtLink v-if="activeTabRoute === '/user/account'" class="nd-btn" :to="localePath('/user/activity')">
          <UiBaseIcon :path="mdiHistory" size="16" />{{ t('accountSettings.tabs.activity') }}
        </NuxtLink>
        <NuxtLink v-else-if="activeTabRoute === '/user/activity'" class="nd-btn max-w-[55%]" :to="localePath('/user/account')">
          <UiBaseIcon :path="mdiAccountOutline" size="16" /><span class="truncate">{{ store.userName || t('accountSettings.tabs.account') }}</span>
        </NuxtLink>
      </header>
      <NuxtPage />
    </div>
  </SettingsShell>
</template>
