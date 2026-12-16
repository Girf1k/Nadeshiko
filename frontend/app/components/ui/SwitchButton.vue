<script setup lang="ts">
// A bordered on/off control the height of UiSelectMenu (36px), for toolbars: icon, label, then the switch.
const model = defineModel<boolean>({ required: true });
defineProps<{ icon?: string; label: string }>();
</script>

<template>
  <button type="button" role="switch" :aria-checked="model"
    class="inline-flex h-9 shrink-0 cursor-pointer items-center gap-2.5 rounded-lg border border-hairline bg-button-primary-main ps-3 pe-2.5 text-sm font-semibold text-ink hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
    @click="model = !model">
    <UiBaseIcon v-if="icon" :path="icon" size="18" class="shrink-0" />
    {{ label }}
    <UiSwitchKnob :on="model" />
  </button>
</template>
