<script setup lang="ts">
import { useRoute } from 'vue-router';
import { miningSettingsPath } from '~/utils/miningSettings';

const localePath = useLocalePath();
const route = useRoute();
const store = userStore();
const { openLoginModal } = useLoginModal();

definePageMeta({
  robots: false,
  middleware: ['locale-preference'],
});

onMounted(() => {
  if (store.isLoggedIn) {
    void navigateTo(
      { path: localePath(miningSettingsPath(route.path)), query: route.query, hash: route.hash },
      { replace: true },
    );
  } else {
    openLoginModal('mining');
    void navigateTo(localePath('/'), { replace: true });
  }
});
</script>

<template>
  <div />
</template>
