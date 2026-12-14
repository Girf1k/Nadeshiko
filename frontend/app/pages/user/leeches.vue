<script setup lang="ts">
definePageMeta({
  middleware: defineNuxtRouteMiddleware((to) => navigateTo({
    path: useLocalePath()('/studio/card-health'),
    query: to.query,
    hash: to.hash,
  }, { replace: true })),
});
</script>

<template><div /></template>
