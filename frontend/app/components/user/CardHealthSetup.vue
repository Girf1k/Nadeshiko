<script setup lang="ts">
import { mdiCheck, mdiRefresh, mdiArrowRight, mdiBookCheckOutline } from '@mdi/js';

defineProps<{ step: 'connect' | 'mapping' | 'mobile' | 'empty' }>();
defineEmits<{ retry: [] }>();
const { t } = useI18n();
const localePath = useLocalePath();
</script>

<template>
  <section class="nd-settings-group" :data-testid="step === 'connect' ? 'leeches-no-anki' : 'health-' + step">
    <div class="nd-settings-item">
      <div class="flex items-center gap-2">
        <UiBaseIcon :path="mdiBookCheckOutline" size="20" class="shrink-0 text-ink-muted" />
        <h2 class="text-base font-semibold text-ink">
          {{ step === 'empty' ? t('cardHealth.noCards') : step === 'mapping' ? t('cardHealth.chooseFields') : t('mining.leeches.noAnkiTitle') }}
        </h2>
      </div>
      <p class="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">
        {{ step === 'empty' ? t('cardHealth.checkScope') : t('mining.leeches.noAnkiDesc') }}
      </p>
    </div>
    <div v-if="step === 'mobile'" class="nd-settings-item text-sm text-ink">{{ t('mining.leeches.mobileOfflineHint') }}</div>
    <template v-else-if="step !== 'empty'">
      <div class="nd-settings-item flex items-start gap-3 text-sm">
        <span class="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-lift text-xs font-semibold">
          <UiBaseIcon v-if="step === 'mapping'" :path="mdiCheck" size="16" class="text-emerald-500" />
          <template v-else>1</template>
        </span>
        <div class="min-w-0">
          <p class="nd-settings-row-title">{{ step === 'mapping' ? t('mining.leeches.ankiOnline') : t('vocabulary.ankiDetect.step1') }}</p>
          <p v-if="step === 'connect'" class="nd-settings-row-desc">{{ t('cardHealth.permission') }}</p>
        </div>
      </div>
      <div class="nd-settings-item flex items-start gap-3">
        <span class="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-lift text-xs font-semibold">2</span>
        <div>
          <p class="nd-settings-row-title">{{ t('cardHealth.chooseFields') }}</p>
          <p class="nd-settings-row-desc">{{ t('cardHealth.needMapping') }}</p>
        </div>
      </div>
    </template>
    <div v-if="step !== 'mobile'" class="nd-settings-item flex flex-wrap gap-2">
      <button v-if="step === 'connect'" type="button" class="nd-btn-accent" @click="$emit('retry')">
        <UiBaseIcon :path="mdiRefresh" size="15" />{{ t('mining.leeches.retryAnki') }}
      </button>
      <NuxtLink :to="localePath('/studio/anki')" :class="step === 'connect' ? 'nd-btn' : 'nd-btn-accent'">
        {{ t('mining.leeches.syncAnkiCta') }}<UiBaseIcon :path="mdiArrowRight" size="15" />
      </NuxtLink>
      <NuxtLink v-if="step === 'empty'" :to="localePath('/studio/vocabulary')" class="nd-btn">{{ t('accountSettings.tabs.vocabulary') }}</NuxtLink>
    </div>
  </section>
</template>
