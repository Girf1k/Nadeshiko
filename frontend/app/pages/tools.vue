<script setup lang="ts">
import { splitLocalePrefix } from '~/utils/routes';
import type { HealthSession } from '~/utils/liveLeeches';

definePageMeta({
  robots: false,
  middleware: [
    () => {
      if (!userStore().isLoggedIn) {
        if (import.meta.client) useLoginModal().openLoginModal('mining');
        return navigateTo(useLocalePath()('/'), { replace: true });
      }
    },
    'locale-preference',
    (to) => {
      const path = to.path.replace(/\/+$/, '');
      if (splitLocalePrefix(path).localizedPath === '/tools') {
        return navigateTo({ path: `${path}/vocabulary`, query: to.query, hash: to.hash }, { replace: true });
      }
    },
  ],
});
const { t } = useI18n();
const route = useRoute();
const account = userStore();
const count = ref<number | null>(null);
const session = shallowRef<HealthSession | null>(null);
provide('cardHealthCount', count);
provide('cardHealthSession', session);

useSeoMeta({
  title: () => {
    const path = splitLocalePrefix(route.path).localizedPath.replace(/\/+$/, '');
    const titles: Record<string, string> = {
      '/tools/vocabulary': t('accountSettings.tabs.vocabulary'),
      '/tools/card-health': t('mining.tabs.leeches'),
      '/tools/anki': 'Anki',
      '/tools/dictionaries': t('accountSettings.tabs.dictionaries'),
      '/tools/collections': t('accountSettings.tabs.collections'),
    };
    const toolsTitle = t('navbar.menu.tools');
    return titles[path] ? `${titles[path]} · ${toolsTitle}` : toolsTitle;
  },
});

watch(() => account.userId, () => {
  session.value = null;
  count.value = null;
});
</script>

<template>
  <div class="nd-page-studio px-4 pt-5 text-ink md:px-0 sm:pt-7">
    <div class="nd-settings-content settings-content"><NuxtPage /></div>
  </div>
</template>
