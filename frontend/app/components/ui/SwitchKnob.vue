<script setup lang="ts">
// The pill of a switch control. The button around it owns role="switch" and aria-checked.
defineProps<{ on: boolean }>();
</script>

<template>
  <span aria-hidden="true" class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
    :class="on ? 'bg-brand' : 'bg-white/15'">
    <span class="inline-block size-3.5 rounded-full bg-fixed-white transition-transform"
      :class="on ? 'translate-x-[1.1rem]' : 'translate-x-[0.2rem]'" />
  </span>
</template>
