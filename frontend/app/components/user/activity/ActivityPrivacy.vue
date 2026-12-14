<script setup lang="ts">
import type { FamiliarMediaEntry } from '~/composables/useFamiliarMedia';

defineProps<{
  trackingEnabled: boolean;
  toggling: boolean;
  clearing: boolean;
  familiarEnabled: boolean;
  togglingFamiliar: boolean;
  familiarEntries: FamiliarMediaEntry[];
}>();

const emit = defineEmits<{
  'toggle-tracking': [];
  'clear-history': [];
  'toggle-familiar': [];
  'forget-familiar': [mediaPublicId: string];
}>();

const { t } = useI18n();
const { mediaName } = useMediaName();

/**
 * The row currently being forgotten, so only its own button goes quiet. A single
 * `forgetting` boolean would disable the whole list on one click.
 */
const forgettingId = ref<string | null>(null);

const onForget = (entry: FamiliarMediaEntry) => {
  forgettingId.value = entry.media.publicId;
  emit('forget-familiar', entry.media.publicId);
};

/** Pluralize each count independently; keep the separator localized. */
const familiarCounts = (entry: FamiliarMediaEntry): string =>
  t('accountSettings.activity.privacy.familiarCounts', {
    cards: t('accountSettings.activity.privacy.familiarCards', entry.ankiCount),
    plays: t('accountSettings.activity.privacy.familiarPlays', entry.playCount),
    shares: t('accountSettings.activity.privacy.familiarShares', entry.shareCount),
  });

const displayMediaName = (entry: FamiliarMediaEntry): string =>
  mediaName({
    nameEn: entry.media.nameEn || '',
    nameJa: entry.media.nameJa || '',
    nameRomaji: entry.media.nameRomaji || '',
  }) || entry.media.publicId;
</script>

<template>
  <section class="nd-settings-section">
    <h2 class="nd-settings-section-label">{{ t('accountSettings.activity.privacy.title') }}</h2>

    <div class="nd-settings-group">
      <div class="nd-settings-item">
        <div class="flex items-center justify-between gap-4">
          <div class="min-w-0 flex-1">
            <p class="nd-settings-row-title">{{ t('accountSettings.activity.privacy.trackingTitle') }}</p>
            <p class="nd-settings-row-desc">{{ t('accountSettings.activity.privacy.trackingDescription') }}</p>
          </div>
          <button
            type="button" class="nd-settings-switch"
            data-testid="activity-tracking-toggle" :aria-label="t('accountSettings.activity.privacy.trackingTitle')"
            :disabled="toggling"
            :aria-pressed="trackingEnabled"
            @click="emit('toggle-tracking')" />
        </div>
      </div>

      <div class="nd-settings-item">
        <div class="nd-settings-row">
          <div class="min-w-0 flex-1">
            <p class="nd-settings-row-title">{{ t('accountSettings.activity.privacy.clearHistoryTitle') }}</p>
            <p class="nd-settings-row-desc">{{ t('accountSettings.activity.privacy.clearHistoryDescription') }}</p>
          </div>
          <button
            type="button"
            data-testid="activity-history-clear"
            class="nd-btn-danger shrink-0"
            :disabled="clearing"
            @click="emit('clear-history')"
          >
            {{ clearing ? t('accountSettings.activity.privacy.clearing') : t('accountSettings.activity.privacy.clearHistoryButton') }}
          </button>
        </div>
      </div>

      <!-- Its own switch, beside the history one rather than under it: this
           stores a monthly count per title, the other a log of what you searched
           and when. Turning either off leaves the other running, and each is
           described by what it keeps so that is not a surprise. -->
      <div class="nd-settings-item">
        <div class="flex items-center justify-between gap-4">
          <div class="min-w-0 flex-1">
            <p class="nd-settings-row-title">{{ t('accountSettings.activity.privacy.familiarTitle') }}</p>
            <p class="nd-settings-row-desc">{{ t('accountSettings.activity.privacy.familiarDescription') }}</p>
          </div>
          <button
            type="button" class="nd-settings-switch"
            data-testid="familiar-media-toggle" :aria-label="t('accountSettings.activity.privacy.familiarTitle')"
            :disabled="togglingFamiliar"
            :aria-pressed="familiarEnabled"
            @click="emit('toggle-familiar')" />
        </div>

        <!-- Everything the tally holds, shown plainly. A switch that says "we
             remember what you study" is only honest if you can see what it
             remembered. -->
        <div class="mt-4 pt-3.5 border-t border-line-subtle">
          <p class="text-xs font-medium text-ink-muted">{{ t('accountSettings.activity.privacy.familiarListTitle') }}</p>
          <ul v-if="familiarEntries.length > 0" class="mt-2 space-y-1.5" data-testid="familiar-media-list">
            <li
              v-for="entry in familiarEntries"
              :key="entry.media.publicId"
              class="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm sm:flex-nowrap sm:justify-between"
            >
              <!-- The title takes a line of its OWN below `sm`, and truncates on it.
                   The count and the Forget button are both `shrink-0` and together
                   run to about 300px, so on a phone they left the title roughly one
                   character of width -- and since CJK breaks between any two
                   characters, `break-words` then ran the whole name vertically down
                   the card, one character per line.

                   `min-w-0` still matters on the wide layout: a flex item defaults
                   to `min-width: auto` and would otherwise refuse to shrink below
                   its content, overflowing the row instead of ellipsing. -->
              <span
                lang="ja"
                class="w-full min-w-0 truncate text-ink sm:w-auto sm:flex-1"
                :title="displayMediaName(entry)"
              >{{ displayMediaName(entry) }}</span>
              <span class="text-ink-muted text-xs shrink-0 sm:ml-auto">
                {{ familiarCounts(entry) }}
              </span>
              <!-- Per title, beside the whole-tally Forget above: a reader who
                   finds one wrong show in the list should not have to throw the
                   rest away to be rid of it. -->
              <button
                type="button"
                class="ml-auto shrink-0 text-xs text-ink-faint hover:text-red-400 transition-colors disabled:opacity-40 sm:ml-0"
                :disabled="forgettingId === entry.media.publicId"
                :title="t('accountSettings.activity.privacy.forgetTitleHint', { title: displayMediaName(entry) })"
                :aria-label="t('accountSettings.activity.privacy.forgetTitleHint', { title: displayMediaName(entry) })"
                :data-testid="`familiar-media-forget-${entry.media.publicId}`"
                @click="onForget(entry)"
              >
                {{ t('accountSettings.activity.privacy.forgetTitle') }}
              </button>
            </li>
          </ul>
          <p v-else class="mt-1.5 text-ink-faint text-xs">{{ t('accountSettings.activity.privacy.familiarListEmpty') }}</p>
        </div>
      </div>
    </div>
  </section>
</template>
