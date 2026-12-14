<script setup lang="ts">
import { mdiPlus } from '@mdi/js';
import { useI18n } from 'vue-i18n';

import { DEFAULT_THEME } from '~/composables/useThemePreference';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { useToastSuccess } from '~/utils/toast';
import {
  BASE_INK,
  CUSTOM_THEME_PRESETS,
  type CustomTheme,
  type CustomThemePresetId,
  customThemeVariables,
  encodeCustomTheme,
  isCustomTheme,
} from '~/utils/customTheme';
import SettingsSection from './SettingsSection.vue';
import CustomThemeEditor from '~/components/user/CustomThemeEditor.vue';
import ThemePreviewTile, { type ThemePreviewPalette } from '~/components/user/ThemePreviewTile.vue';

/**
 * The Themes section of the settings, as pictures rather than menus: Dark, Light or Match my device for everyone,
 * applied the moment one is clicked; below, the patron themes, the ready-made ones and your own.
 *
 * The everyday choice lives in a cookie (see useThemePreference) so the server's first render is already in it. A
 * patron theme is also saved on the account, which is where patron status is checked: a reader who is not a patron
 * is told how to become one instead of getting a theme the next page load would drop.
 */
const { t } = useI18n();
const localePath = useLocalePath();
const userStoreInstance = userStore();
const { preference, setPreference, customTheme, setCustomTheme, clearCustomTheme } = useThemePreference();

/** The site's own two themes, drawn with their real tokens (tailwind.css and themePalette.js). */
const DARK: ThemePreviewPalette = {
  background: '#1d1d1d',
  surface: '#252526',
  header: '#ef5552',
  ink: '#e8e8e8',
  accent: '#ef5552',
  line: '#3c3c3c',
};
const LIGHT: ThemePreviewPalette = {
  background: '#f5f5f7',
  surface: '#ffffff',
  header: '#ffffff',
  ink: '#1f1f1f',
  accent: '#d63c39',
  line: '#e3e3e8',
};

const APPEARANCE: Array<{ id: 'dark' | 'light' | 'system'; palette: ThemePreviewPalette; split?: ThemePreviewPalette }> =
  [
    { id: 'dark', palette: DARK },
    { id: 'light', palette: LIGHT },
    { id: 'system', palette: DARK, split: LIGHT },
  ];

const PRESET_IDS = Object.keys(CUSTOM_THEME_PRESETS) as CustomThemePresetId[];

function paletteOf(theme: CustomTheme): ThemePreviewPalette {
  const vars = customThemeVariables(theme);
  return {
    background: theme.background,
    surface: vars['--surface'] ?? theme.background,
    header: vars['--header-background'] ?? theme.accent,
    ink: BASE_INK[theme.base],
    accent: theme.accent,
    line: vars['--line'] ?? theme.background,
  };
}

const sameColours = (a: CustomTheme | null | undefined, b: CustomTheme) =>
  !!a && encodeCustomTheme(a) === encodeCustomTheme(b);

/** The theme on the account, if the server returned one (it does only while the reader may have it). */
const saved = computed<CustomTheme | null>(() => {
  const value = userStoreInstance.preferences?.customTheme;
  return isCustomTheme(value) ? value : null;
});

/** A theme the reader made themselves, shown as its own tile next to the ready-made ones. */
const ownTheme = computed<CustomTheme | null>(() => {
  const theme = saved.value ?? customTheme.value;
  if (!theme) return null;
  return PRESET_IDS.some((id) => sameColours(theme, CUSTOM_THEME_PRESETS[id])) ? null : theme;
});

const isActive = (theme: CustomTheme) => preference.value === 'custom' && sameColours(customTheme.value, theme);

const saving = ref(false);
const needsPatron = ref(false);
const editing = ref(false);

function selectAppearance(id: 'dark' | 'light' | 'system') {
  if (preference.value !== id) {
    posthog.capture('theme_changed', { theme: id, is_custom: false, $set: { theme: id } });
  }
  setPreference(id);
  void userStoreInstance.saveThemePreference(id);
}

async function applyCustom(theme: CustomTheme) {
  if (saving.value) return;
  saving.value = true;
  needsPatron.value = false;
  const value: CustomTheme = { ...theme };
  try {
    await useNadeshikoSdk().updateUserPreferences({ theme: 'custom', customTheme: value });
    userStoreInstance.preferences = { ...userStoreInstance.preferences, theme: 'custom', customTheme: value };
    setCustomTheme(value);
    editing.value = false;
    posthog.capture('theme_changed', {
      theme: 'custom',
      is_custom: true,
      preset: value.preset ?? 'custom',
      base: value.base,
      $set: { theme: 'custom' },
    });
    useToastSuccess(t('accountSettings.account.customTheme.saved'));
  } catch (error) {
    if (apiErrorStatus(error) === 403) {
      needsPatron.value = true;
      posthog.capture('custom_theme_patron_gate_hit', { preset: value.preset ?? 'custom' });
    } else {
      handleApiError('account:custom-theme-save-failed', error, {
        toastKey: 'accountSettings.account.preferenceError',
      });
    }
  } finally {
    saving.value = false;
  }
}

async function removeCustom() {
  if (saving.value) return;
  saving.value = true;
  try {
    const nextTheme = preference.value === 'custom' ? DEFAULT_THEME : undefined;
    await useNadeshikoSdk().updateUserPreferences({
      customTheme: null,
      ...(nextTheme ? { theme: nextTheme } : {}),
    });
    userStoreInstance.preferences = {
      ...userStoreInstance.preferences,
      customTheme: null,
      ...(nextTheme ? { theme: nextTheme } : {}),
    };
    clearCustomTheme();
    posthog.capture('custom_theme_removed', { $set: { theme: 'dark' } });
    useToastSuccess(t('accountSettings.account.customTheme.removed'));
  } catch (error) {
    handleApiError('account:custom-theme-remove-failed', error, {
      toastKey: 'accountSettings.account.preferenceError',
    });
  } finally {
    saving.value = false;
  }
}

/** Your own theme is already saved, so switching back to it only needs to update the active `theme` choice. */
function useOwnTheme(theme: CustomTheme) {
  if (saved.value && sameColours(saved.value, theme)) {
    if (!isActive(saved.value)) {
      posthog.capture('theme_changed', {
        theme: 'custom',
        is_custom: true,
        preset: 'custom',
        base: saved.value.base,
        $set: { theme: 'custom' },
      });
    }
    setCustomTheme(saved.value);
    void userStoreInstance.saveThemePreference('custom');
    return;
  }
  applyCustom(theme);
}

const editorStart = computed<CustomTheme>(() => ownTheme.value ?? saved.value ?? { ...CUSTOM_THEME_PRESETS.midnight });
</script>

<template>
  <div data-testid="theme-settings">
    <SettingsSection :title="t('accountSettings.themes.appearance')">
      <div class="nd-settings-item">
        <div class="theme-options">
          <p class="nd-settings-row-desc">{{ t('accountSettings.themes.description') }}</p>
          <div class="grid grid-cols-3 items-start gap-2 sm:gap-3" data-testid="theme-appearance">
            <ThemePreviewTile
              v-for="option in APPEARANCE"
              :key="option.id"
              :palette="option.palette"
              :split="option.split"
              :label="t(`accountSettings.account.themeOptions.${option.id}`)"
              :selected="preference === option.id"
              :data-testid="`theme-option-${option.id}`"
              @select="selectAppearance(option.id)"
            />
          </div>
        </div>
      </div>
    </SettingsSection>

    <SettingsSection :title="t('accountSettings.themes.patronThemes')">
      <template #badge>
        <span class="rounded-md bg-surface-lift px-2 py-0.5 text-xs font-medium text-ink">
          {{ t('accountSettings.account.customTheme.patronBadge') }}
        </span>
      </template>
      <div class="nd-settings-item">
        <p class="nd-settings-row-desc">{{ t('accountSettings.account.customTheme.description') }}</p>
        <div class="theme-presets mt-4 grid gap-2" data-testid="theme-patron">
          <ThemePreviewTile
            v-for="id in PRESET_IDS"
            :key="id"
            compact
            :palette="paletteOf(CUSTOM_THEME_PRESETS[id])"
            :label="t(`accountSettings.account.customTheme.presetNames.${id}`)"
            :selected="isActive(CUSTOM_THEME_PRESETS[id])"
            :disabled="saving"
            :data-testid="`custom-theme-preset-${id}`"
            @select="applyCustom(CUSTOM_THEME_PRESETS[id])"
          />
          <ThemePreviewTile
            v-if="ownTheme"
            compact
            :palette="paletteOf(ownTheme)"
            :label="t('accountSettings.themes.yourTheme')"
            :selected="isActive(ownTheme)"
            :disabled="saving"
            data-testid="custom-theme-own"
            @select="useOwnTheme(ownTheme)"
          />
          <button
            type="button"
            class="flex items-center justify-center gap-2 rounded-xl border border-dashed border-hairline px-2 py-3 text-sm text-ink-muted hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-brand"
            :aria-expanded="editing"
            data-testid="custom-theme-create"
            @click="editing = !editing"
          >
            <UiBaseIcon :path="mdiPlus" size="18" class="shrink-0" :class="{ 'rotate-45': editing }" />
            {{ editing ? t('accountSettings.themes.cancel') : t('accountSettings.themes.createOwn') }}
          </button>
        </div>

        <p
          v-if="needsPatron"
          role="status"
          class="mt-4 rounded-lg border border-hairline bg-surface-lift p-3 text-sm text-ink-muted"
          data-testid="custom-theme-needs-patron"
        >
          {{ t('accountSettings.account.customTheme.needsPatron') }}
          <NuxtLink :to="localePath('/plus')" class="text-brand hover:underline" data-testid="custom-theme-support-link">{{
            t('accountSettings.account.customTheme.seeSupport')
          }}</NuxtLink>
        </p>

        <CustomThemeEditor
          v-if="editing"
          :key="JSON.stringify(editorStart)"
          :initial="editorStart"
          :saving="saving"
          @save="applyCustom"
          @cancel="editing = false"
        />

        <button
          v-if="saved"
          type="button"
          class="mt-4 text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline"
          :disabled="saving"
          data-testid="custom-theme-remove"
          @click="removeCustom"
        >
          {{ t('accountSettings.account.customTheme.remove') }}
        </button>
      </div>
    </SettingsSection>
  </div>
</template>

<style scoped>
.theme-options {
  display: grid;
  align-items: center;
  gap: 1rem;
}
.theme-presets {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
@container (max-width: 22rem) {
  .theme-presets > button {
    flex-direction: column;
    justify-content: center;
    text-align: center;
  }
  .theme-presets :deep(svg) {
    margin-inline: 0;
  }
}
@container (min-width: 42rem) {
  .theme-options {
    grid-template-columns: 1fr minmax(23rem, 45%);
    gap: 2rem;
  }
  .theme-presets {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
