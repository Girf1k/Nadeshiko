<script setup lang="ts">
import SettingsSection from './SettingsSection.vue';
import type { Category } from '@brigadasos/nadeshiko-sdk';
import { ALL_CATEGORIES, CATEGORY_LABEL_KEYS, CATEGORY_SLUG_BY_API } from '~/utils/categories';
import { useToastSuccess } from '~/utils/toast';

const { t } = useI18n();
const { isCategoryHidden, canToggleCategory, toggleCategory } = useHiddenCategories();
const posthog = usePostHog();

const categories = ALL_CATEGORIES;
const hasLockedCategory = computed(() => categories.some((category) => !canToggleCategory(category)));

const categoryLabel = (category: Category): string => t(CATEGORY_LABEL_KEYS[category]);

const categoryDescription = (category: Category): string =>
  t(`accountSettings.account.hiddenCategoryDescriptions.${CATEGORY_SLUG_BY_API[category]}`);

// Confirm by name only after the toggle reports success; failures already report and roll back the switch.
const onToggle = async (category: Category) => {
  const wasHidden = isCategoryHidden(category);
  const saved = await toggleCategory(category);
  if (!saved) return;

  posthog?.capture('category_visibility_changed', {
    action: wasHidden ? 'unhidden' : 'hidden',
    category,
  });
  useToastSuccess(
    t(wasHidden ? 'accountSettings.account.categoryShownToast' : 'accountSettings.account.categoryHiddenToast', {
      name: categoryLabel(category),
    }),
  );
};
</script>

<template>
  <SettingsSection :title="t('accountSettings.account.hiddenCategories')">
    <div class="nd-settings-item">
      <p class="nd-settings-row-desc !mt-0">{{ t('accountSettings.account.hiddenCategoriesDescription') }}</p>
    </div>

    <div
      v-for="category in categories"
      :key="category"
      class="nd-settings-item flex items-center justify-between gap-4"
      data-testid="hidden-category-row"
    >
      <div class="min-w-0">
        <p class="nd-settings-row-title">{{ categoryLabel(category) }}</p>
        <p class="nd-settings-row-desc">{{ categoryDescription(category) }}</p>
      </div>

      <div class="flex items-center gap-3 shrink-0">
        <span class="hidden text-xs sm:inline" :class="isCategoryHidden(category) ? 'text-ink-faint' : 'text-ink-muted'">
          {{ isCategoryHidden(category) ? t('accountSettings.account.hiddenCategoryHidden') : t('accountSettings.account.hiddenCategoryShown') }}
        </span>
        <label class="flex min-h-9 items-center"
          :title="canToggleCategory(category) ? undefined : t('accountSettings.account.hiddenCategoriesLastVisible')">
          <span class="sr-only">{{ categoryLabel(category) }}</span>
          <input
            type="checkbox"
            class="nd-settings-switch"
            :checked="!isCategoryHidden(category)"
            :disabled="!canToggleCategory(category)"
            :aria-label="categoryLabel(category)"
            :data-testid="`hidden-category-toggle-${CATEGORY_SLUG_BY_API[category]}`"
            @change="onToggle(category)"
          />
        </label>
      </div>
    </div>

    <div v-if="hasLockedCategory" class="nd-settings-item border-t border-line-subtle !py-3">
      <p class="text-xs text-ink-faint">{{ t('accountSettings.account.hiddenCategoriesLastVisible') }}</p>
    </div>
  </SettingsSection>
</template>
