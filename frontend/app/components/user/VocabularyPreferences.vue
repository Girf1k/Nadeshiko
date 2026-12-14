<script setup lang="ts">
import { useVocabulary } from '~/composables/useVocabulary';

const { t } = useI18n();
const { overview, loading, working, loadOverview, setDerivationGroup } = useVocabulary();
const requested = ref(false);
onMounted(async () => {
  await loadOverview();
  requested.value = true;
});
const groups = computed(() => overview.value?.derivationGroups ?? []);
const sections = computed(() => [true, false].map(recommended => ({
  recommended,
  items: groups.value.filter(group => group.byDefault === recommended),
})).filter(section => section.items.length));
</script>

<template>
  <section class="nd-settings-section" data-testid="derivation-groups">
    <h2 class="nd-settings-section-label">{{ t('vocabulary.derivations.title') }}</h2>
    <p class="nd-settings-row-desc mb-4 max-w-prose">{{ t('vocabulary.derivations.intro') }}</p>
    <div v-if="sections.length" class="space-y-6">
      <div v-for="section in sections" :key="String(section.recommended)">
        <p v-if="!section.recommended" class="mb-2.5 text-sm font-medium text-ink-muted">
          {{ t('vocabulary.derivations.offByDefault') }}
        </p>
        <div class="nd-settings-group">
          <label v-for="group in section.items" :key="group.key" class="nd-settings-item flex cursor-pointer items-center justify-between gap-4">
            <span class="min-w-0">
              <span class="nd-settings-row-title block">
                <span class="sr-only">{{ t('vocabulary.derivations.colForm') }} </span>
                {{ t(`vocabulary.derivations.groups.${group.key}`) }}
              </span>
              <span class="nd-settings-row-desc block">
                <span class="sr-only">{{ t('vocabulary.derivations.colExample') }} </span>
                <span lang="ja">{{ group.base }} → {{ group.derived }}</span>
              </span>
            </span>
            <button type="button" class="nd-settings-switch" role="switch"
              :aria-checked="group.enabled"
              :aria-label="t(`vocabulary.derivations.groups.${group.key}`)"
              :title="t('vocabulary.derivations.colEnabled')"
              :disabled="working"
              @click="setDerivationGroup(group.key, !group.enabled)" />
          </label>
        </div>
      </div>
    </div>
    <p v-else-if="loading || !requested" role="status" class="text-sm text-ink-muted">{{ t('accountSettings.anki.loading') }}</p>
    <div v-else role="status" class="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
      {{ t('errors.generic') }}
      <button type="button" class="nd-btn" @click="loadOverview(true)">{{ t('searchErrors.retry') }}</button>
    </div>
  </section>
</template>
