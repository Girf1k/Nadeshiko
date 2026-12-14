<script setup lang="ts">
import { ACTIVITY_TYPES, activityTypeLabel } from './activityHelpers';

defineProps<{
  modelValue: string | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [type: string | null];
}>();

const { t } = useI18n();
</script>

<template>
  <div class="nd-settings-segments flex-wrap">
    <button type="button" :aria-pressed="modelValue === null" @click="emit('update:modelValue', null)">
      {{ t('accountSettings.activity.filters.all') }}
    </button>
    <button
      v-for="type in ACTIVITY_TYPES"
      :key="type"
      type="button"
      :aria-pressed="modelValue === type"
      @click="emit('update:modelValue', modelValue === type ? null : type)"
    >
      {{ activityTypeLabel(type, t) }}
    </button>
  </div>
</template>
