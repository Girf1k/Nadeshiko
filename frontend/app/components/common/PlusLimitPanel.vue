<script setup lang="ts">
/**
 * Inline upgrade card for a free limit that has just run out. Not a corner nudge: it replaces the
 * small text link in the feature the reader is already using.
 */
const props = defineProps<{
  title: string;
  body: string;
  actionLabel: string;
  laterLabel: string;
  to: string;
  placement: string;
  feature: string;
  actionTestId?: string;
}>();

const emit = defineEmits<{ dismiss: []; shown: []; action: [] }>();

onMounted(() => {
  usePostHog()?.capture('plus_cta_shown', { placement: props.placement, feature: props.feature });
  emit('shown');
});

function onAction() {
  usePostHog()?.capture('plus_cta_clicked', { placement: props.placement, feature: props.feature });
  emit('action');
}
</script>

<template>
  <section class="plus-limit-panel" :aria-label="title">
    <p class="text-[15px] font-semibold leading-snug text-ink">{{ title }}</p>
    <p class="mt-2 text-sm leading-snug text-ink-muted">{{ body }}</p>
    <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
      <button type="button" class="nd-btn" @click="emit('dismiss')">{{ laterLabel }}</button>
      <NuxtLink :to="to" class="nd-btn-accent" :data-testid="actionTestId" @click="onAction">
        {{ actionLabel }}
      </NuxtLink>
    </div>
  </section>
</template>

<style scoped>
.plus-limit-panel {
  width: 100%;
  padding: 1rem;
  border-radius: 0.75rem;
  background: var(--modal-background);
  border: 1px solid var(--modal-border);
}
</style>
