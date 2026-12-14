<script setup lang="ts">
import { miningSettingsPath } from '~/utils/miningSettings';

definePageMeta({
  middleware: defineNuxtRouteMiddleware((to) => {
    if (!userStore().isLoggedIn) return;
    const path = useLocalePath()(miningSettingsPath(to.path));
    return navigateTo({ path, query: to.query, hash: to.hash }, { replace: true });
  }),
});
</script>

<template>
  <div />
</template>
