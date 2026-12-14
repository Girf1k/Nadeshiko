<script setup lang="ts">
import { mdiAlert, mdiAlertCircleOutline, mdiClose, mdiFire, mdiLightbulbOutline } from '@mdi/js';
import { computed, useSlots } from 'vue';
import UiBaseIcon from './BaseIcon.vue';

export type CalloutVariant = 'tip' | 'info' | 'warning' | 'danger';

const props = withDefaults(
  defineProps<{
    variant?: CalloutVariant;
    title?: string;
    icon?: string | false;
    dismissible?: boolean;
    dismissLabel?: string;
  }>(),
  {
    variant: 'info',
    title: undefined,
    icon: undefined,
    dismissible: false,
    dismissLabel: 'Close',
  },
);

const emit = defineEmits<{
  dismiss: [];
}>();

const slots = useSlots();

const VARIANT_STYLES: Record<CalloutVariant, { container: string; icon: string }> = {
  tip: {
    container: 'border-green-500 bg-green-950',
    icon: mdiLightbulbOutline,
  },
  info: {
    container: 'border-sky-400 bg-cyan-950',
    icon: mdiAlertCircleOutline,
  },
  warning: {
    container: 'border-amber-500 bg-yellow-950',
    icon: mdiAlert,
  },
  danger: {
    container: 'border-red-500 bg-red-950',
    icon: mdiFire,
  },
};

const variantStyle = computed(() => VARIANT_STYLES[props.variant]);
const resolvedIcon = computed(() => (props.icon === false ? null : (props.icon ?? variantStyle.value.icon)));
const hasTitle = computed(() => Boolean(props.title || slots.title));
const hasBody = computed(() => Boolean(slots.default));
const hasActions = computed(() => Boolean(slots.actions));
</script>

<template>
  <div
    class="rounded-lg border-s-4 px-4 py-3.5 text-white"
    :class="variantStyle.container"
    :data-callout-variant="variant"
  >
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0 flex-1">
        <div v-if="hasTitle" class="flex items-center gap-2">
          <slot name="icon">
            <UiBaseIcon
              v-if="resolvedIcon"
              :path="resolvedIcon"
              size="18"
              w="w-5"
              h="h-5"
              class="shrink-0 text-white"
            />
          </slot>
          <div class="text-xs font-bold uppercase tracking-wide text-white">
            <slot name="title">{{ title }}</slot>
          </div>
        </div>

        <div
          v-if="hasBody"
          class="text-sm leading-relaxed text-white/90"
          :class="hasTitle ? 'mt-2' : 'flex items-start gap-2.5'"
        >
          <template v-if="!hasTitle">
            <slot name="icon">
              <UiBaseIcon
                v-if="resolvedIcon"
                :path="resolvedIcon"
                size="18"
                w="w-5"
                h="h-5"
                class="mt-0.5 shrink-0 text-white"
              />
            </slot>
            <div class="min-w-0 flex-1">
              <slot />
            </div>
          </template>
          <slot v-else />
        </div>
      </div>

      <div v-if="hasActions || dismissible" class="flex shrink-0 items-center gap-2 self-center">
        <slot name="actions" />
        <button
          v-if="dismissible"
          type="button"
          class="rounded p-1 text-white/70 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
          :aria-label="dismissLabel"
          @click="emit('dismiss')"
        >
          <UiBaseIcon :path="mdiClose" size="16" w="w-4" h="h-4" />
        </button>
      </div>
    </div>
  </div>
</template>
