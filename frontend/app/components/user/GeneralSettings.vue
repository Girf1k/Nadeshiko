<script setup lang="ts">
import { useI18n } from 'vue-i18n';

import { handleApiError } from '~/utils/apiError';
import { MEDIA_CARD_DEFAULTS } from '~/composables/useMediaCardDefault';
import { MOTION_LEVELS, type MotionLevel } from '~/composables/useMotionPreference';
import { normalizeTranslationLanguages, type TranslationLanguage } from '~/composables/useTranslationLanguages';
import { useToastSuccess } from '~/utils/toast';
import SettingsSection from './SettingsSection.vue';
import SettingsSelectRow from './SettingsSelectRow.vue';

const { t, locale } = useI18n();
const user_store = userStore();
const sdk = useNadeshikoSdk();
const posthog = usePostHog();

const savingPreferences = ref(false);

/**
 * Which way the title card starts above a title's sentences. Read through the
 * composable so this select and the card cannot disagree about what the stored
 * value means -- and note this is only a starting position: the card's own row
 * opens and closes it without touching this.
 */
const { preference: mediaCardDefault } = useMediaCardDefault();

const updatePreference = async (key: string, value: string) => {
  savingPreferences.value = true;
  try {
    await sdk.updateUserPreferences({ [key]: value });
    user_store.preferences = { ...user_store.preferences, [key]: value };
    posthog?.capture('setting_changed', { setting_name: key, value });
    useToastSuccess(t('accountSettings.account.preferenceSaved'));
  } catch (error) {
    handleApiError('account:preference-update-failed', error, {
      toastKey: 'accountSettings.account.preferenceError',
      context: { 'preference.key': key },
    });
  } finally {
    savingPreferences.value = false;
  }
};

const mediaNameExamples: Record<string, string> = {
  ENGLISH: 'Attack on Titan',
  JAPANESE: '進撃の巨人',
  ROMAJI: 'Shingeki no Kyojin',
};

const mediaNameLanguageLabel = computed(() => {
  const lang = user_store.preferences?.mediaNameLanguage || 'ENGLISH';
  return t(`accountSettings.account.mediaNameLanguageOptions.${lang}`);
});

const mediaNameExample = computed(() => {
  const lang = user_store.preferences?.mediaNameLanguage || 'ENGLISH';
  return mediaNameExamples[lang] ?? mediaNameExamples.ENGLISH;
});

const exampleLanguage = computed(() => {
  const language = user_store.preferences?.mediaNameLanguage;
  if (language === 'ROMAJI') return 'ja-Latn';
  return language === 'JAPANESE' ? 'ja' : 'en';
});

const updateMediaNameLanguage = (value: string) => updatePreference('mediaNameLanguage', value);

const translationLanguageSelection = computed(() =>
  normalizeTranslationLanguages(user_store.preferences?.translationLanguages, locale.value).join(','),
);

const updateTranslationLanguages = async (value: string) => {
  const languages = value
    .split(',')
    .filter((language): language is TranslationLanguage => language === 'EN' || language === 'ES');
  if (languages.length === 0) return;

  savingPreferences.value = true;
  try {
    await sdk.updateUserPreferences({ translationLanguages: languages });
    user_store.preferences = { ...user_store.preferences, translationLanguages: languages };
    posthog?.capture('setting_changed', { setting_name: 'translationLanguages', value: languages.join(',') });
    useToastSuccess(t('accountSettings.account.preferenceSaved'));
  } catch (error) {
    handleApiError('account:translation-languages-update-failed', error, {
      toastKey: 'accountSettings.account.preferenceError',
      context: { 'preference.key': 'translationLanguages' },
    });
  } finally {
    savingPreferences.value = false;
  }
};

const { preference: motionPreference, setPreference: setMotionPreference } = useMotionPreference();
</script>

<template>
  <SettingsSection :title="$t('accountSettings.general.displaySectionTitle')">
    <SettingsSelectRow
      :label="$t('accountSettings.account.mediaNameLanguage')"
      :description="$t('accountSettings.account.mediaNameLanguageDescription', { language: mediaNameLanguageLabel })"
      :value="user_store.preferences?.mediaNameLanguage || 'ENGLISH'"
      :disabled="savingPreferences"
      @change="updateMediaNameLanguage(($event.target as HTMLSelectElement).value)"
    >
      <template #example>
        <em :lang="exampleLanguage">{{ mediaNameExample }}</em>
      </template>
      <option value="ENGLISH">{{ $t('accountSettings.account.mediaNameLanguageOptions.ENGLISH') }}</option>
      <option value="JAPANESE">{{ $t('accountSettings.account.mediaNameLanguageOptions.JAPANESE') }}</option>
      <option value="ROMAJI">{{ $t('accountSettings.account.mediaNameLanguageOptions.ROMAJI') }}</option>
    </SettingsSelectRow>
    <SettingsSelectRow
      :label="$t('accountSettings.account.translationLanguages')"
      :description="$t('accountSettings.account.translationLanguagesDescription')"
      data-testid="translation-languages"
      :value="translationLanguageSelection"
      :disabled="savingPreferences"
      @change="updateTranslationLanguages(($event.target as HTMLSelectElement).value)"
    >
      <option value="EN">{{ $t('accountSettings.account.translationLanguageOptions.EN') }}</option>
      <option value="ES">{{ $t('accountSettings.account.translationLanguageOptions.ES') }}</option>
      <option value="EN,ES">{{ $t('accountSettings.account.translationLanguageOptions.EN_ES') }}</option>
      <option value="ES,EN">{{ $t('accountSettings.account.translationLanguageOptions.ES_EN') }}</option>
    </SettingsSelectRow>
  </SettingsSection>

  <SettingsSection :title="$t('accountSettings.general.interfaceTitle')">
    <SettingsSelectRow
      :label="$t('accountSettings.account.mediaCard')"
      :description="$t(`accountSettings.account.mediaCardHint_${mediaCardDefault}`)"
      data-testid="media-card-default"
      :value="mediaCardDefault"
      :disabled="savingPreferences"
      @change="updatePreference('mediaCardDefault', ($event.target as HTMLSelectElement).value)"
    >
      <option v-for="option in MEDIA_CARD_DEFAULTS" :key="option" :value="option">
        {{ $t(`accountSettings.account.mediaCardOptions.${option}`) }}
      </option>
    </SettingsSelectRow>
    <!-- Motion is stored locally and remains available during account saves. -->
    <SettingsSelectRow
      :label="$t('accountSettings.account.motion')"
      :description="$t(`accountSettings.account.motionHint_${motionPreference}`)"
      data-testid="motion-preference"
      :value="motionPreference"
      @change="setMotionPreference(($event.target as HTMLSelectElement).value as MotionLevel)"
    >
      <option v-for="option in MOTION_LEVELS" :key="option" :value="option">
        {{ $t(`accountSettings.account.motionOptions.${option}`) }}
      </option>
    </SettingsSelectRow>
  </SettingsSection>
</template>
