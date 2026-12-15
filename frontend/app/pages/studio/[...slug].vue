<script setup lang="ts">
const ALLOWED_SLUGS = new Set(['vocabulary', 'card-health', 'kanji', 'anki', 'dictionaries']);

definePageMeta({
  robots: false,
  middleware: defineNuxtRouteMiddleware((to) => {
    const parts = Array.isArray(to.params.slug) ? to.params.slug : [to.params.slug ?? ''];
    const first = parts[0] ?? '';
    const target = ALLOWED_SLUGS.has(first) ? `/tools/${first}` : '/tools/vocabulary';
    return navigateTo(
      {
        path: useLocalePath()(target),
        query: to.query,
        hash: to.hash,
      },
      { replace: true },
    );
  }),
});
</script>

<template><div /></template>
