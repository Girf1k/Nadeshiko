<script setup lang="ts">
import { useId } from 'vue';

defineOptions({ inheritAttrs: false });
defineProps<{ label: string; description: string }>();
defineEmits<{ change: [event: Event] }>();
const id = useId();
</script>

<template>
  <div class="nd-settings-item">
    <div class="nd-settings-row">
      <div class="min-w-0 flex-1">
        <label :for="id" class="nd-settings-row-title block">{{ label }}</label>
        <p :id="id + '-description'" class="nd-settings-row-desc">{{ description }} <slot name="example" /></p>
      </div>
      <select v-bind="$attrs" :id="id" :aria-describedby="id + '-description'" class="nd-select" @change="$emit('change', $event)">
        <slot />
      </select>
    </div>
    <slot name="details" />
  </div>
</template>
