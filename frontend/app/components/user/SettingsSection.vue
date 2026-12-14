<script setup lang="ts">
import { useId } from 'vue';

defineProps<{ title: string }>();
const heading = useId();
</script>

<template>
  <section class="nd-settings-section" :aria-labelledby="heading">
    <div class="mb-2.5 flex flex-wrap items-center gap-2">
      <h2 :id="heading" class="nd-settings-section-label !mb-0">{{ title }}</h2>
      <slot name="badge" />
    </div>
    <div class="nd-settings-group">
      <slot />
    </div>
  </section>
</template>
