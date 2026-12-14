<script setup lang="ts">
import { announcementTitle } from '~/utils/announcement';

// Cache the shared answer through /api/announcement. No configured banner is an API error; failures also
// render nothing.
const { data } = await useFetch('/api/announcement', {
  key: 'system-announcement',
  default: () => ({ announcement: null }),
});

const { t } = useI18n();

const announcement = computed(() => data.value?.announcement ?? null);

// The heading is ours and translates; the message below it is admin-authored
// free text and has no per-locale variant, so a non-English reader still gets
// an English body. Worth knowing before writing one.
const typeLabel = computed(() => announcementTitle(t, announcement.value?.type));
</script>

<template>
  <UiCallout v-if="announcement?.active" variant="danger" :title="typeLabel" class="my-3">
    <p>
      <CommonAnnouncementText :message="announcement.message" />
    </p>
  </UiCallout>
</template>
