<script setup lang="ts">
import { buildMediaPath } from '~/utils/routes';

const route = useRoute();
const localePath = useLocalePath();
await navigateTo(localePath(buildMediaPath(String(route.params.slug))), { redirectCode: 301, replace: true });
</script>

<template>
  <div />
</template>
