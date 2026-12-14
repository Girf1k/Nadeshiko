<script setup lang="ts">
definePageMeta({
  middleware: defineNuxtRouteMiddleware((to) => {
    return navigateTo({
      path: useLocalePath()('/studio/vocabulary'),
      query: { ...to.query, tab: 'preferences' },
      hash: to.hash,
    }, { replace: true });
  }),
});
</script>

<template>
  <div />
</template>
