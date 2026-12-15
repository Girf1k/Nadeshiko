<script setup lang="ts">
// Keep links saved before the progress view moved into the kanji index.
definePageMeta({
  middleware: defineNuxtRouteMiddleware((to) => navigateTo({
    path: useLocalePath()('/kanji'),
    query: { ...to.query, view: 'progress' },
    hash: to.hash,
  }, { replace: true })),
});
</script>

<template><div /></template>
