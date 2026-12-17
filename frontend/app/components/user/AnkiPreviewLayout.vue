<script setup lang="ts">
import { mdiFullscreen, mdiFullscreenExit, mdiWeatherNight, mdiWhiteBalanceSunny } from '@mdi/js';
import BaseModal from '~/components/common/BaseModal.vue';
const props = defineProps<{ label: string }>();
const back = defineModel<boolean>('back', { required: true });
const { t } = useI18n();
const expanded = defineModel<boolean>('expanded', { default: false });
const theme = document.documentElement.dataset.theme;
const night = ref(theme === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : theme !== 'light');
const themeLabel = computed(() => t(night.value ? 'navbar.buttons.lightMode' : 'navbar.buttons.darkMode'));
const expandLabel = computed(() => t(expanded.value ? 'adminLayout.close' : 'accountSettings.anki.fullscreen'));
const modalProps = computed(() => expanded.value ? {
  open: true,
  label: props.label,
  panelClass: 'flex h-full w-full flex-col gap-4 overflow-hidden bg-background p-4 sm:p-8',
  overlayClass: 'items-stretch',
  zIndexClass: 'z-[80]',
  onClose: () => { expanded.value = false; },
} : { class: 'flex min-w-0 flex-col gap-2' });
</script>

<template>
  <component :is="expanded ? BaseModal : 'div'" v-bind="modalProps">
    <div class="flex shrink-0 flex-wrap items-center gap-2" data-testid="anki-preview-controls">
      <!-- Every control is 36px: the side switch, the caller's tools, theme and full screen. -->
      <div class="nd-settings-segments nd-settings-inset me-auto [&>button]:min-h-[1.875rem]">
        <button v-for="side in [false, true]" :key="String(side)" type="button" :aria-pressed="back === side"
          @click="back = side">{{ side ? t('accountSettings.anki.cardBack') : t('accountSettings.anki.cardFront') }}</button>
      </div>
      <slot name="templates" />
      <button type="button" class="nd-btn nd-btn-icon" :title="themeLabel" :aria-label="themeLabel" @click="night = !night">
        <UiBaseIcon :path="night ? mdiWhiteBalanceSunny : mdiWeatherNight" size="16" />
      </button>
      <button type="button" class="nd-btn nd-btn-icon" :title="expandLabel" :aria-label="expandLabel" @click="expanded = !expanded">
        <UiBaseIcon :path="expanded ? mdiFullscreenExit : mdiFullscreen" size="18" />
      </button>
    </div>
    <slot :night="night" :expanded="expanded" />
  </component>
</template>
