<script setup lang="ts">
definePageMeta({
  middleware: defineNuxtRouteMiddleware((to) =>
    navigateTo(
      {
        path: useLocalePath()('/tools/collections'),
        query: to.query,
        hash: to.hash,
      },
      { replace: true },
    ),
  ),
});
</script>

<template><div /></template>
