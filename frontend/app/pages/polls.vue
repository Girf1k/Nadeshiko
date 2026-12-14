<script setup lang="ts">
import { mdiChartBoxOutline } from '@mdi/js';
import type { Poll } from '@brigadasos/nadeshiko-sdk';
import PollCard from '~/components/polls/PollCard.vue';
import { handleApiError } from '~/utils/apiError';
import { DEFAULT_OG_IMAGE_PATH } from '~/utils/metaTags';

/** Every poll (task 60): open ones first, then closed ones with their results. Loaded in the browser, like the
 * home card, because each reader sees their own vote and the counts it unlocks. */
const { t } = useI18n();
const user = userStore();

useSeoMeta({
  title: () => t('polls.title'),
  ogTitle: () => t('polls.title'),
  ogImage: `${useRequestURL().origin}${DEFAULT_OG_IMAGE_PATH}`,
});

const PAGE_SIZE = 20;
const open = ref<Poll[]>([]);
const closed = ref<Poll[]>([]);
const closedTotal = ref(0);
const closedPage = ref(1);
const loading = ref(true);
const failed = ref(false);

async function fetchPolls(status: 'OPEN' | 'CLOSED', page: number) {
  return $fetch<{ items: Poll[]; total: number }>('/v1/polls', { query: { status, page, take: PAGE_SIZE } });
}

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    const [openPage, closedFirst] = await Promise.all([fetchPolls('OPEN', 1), fetchPolls('CLOSED', 1)]);
    open.value = openPage.items;
    closed.value = closedFirst.items;
    closedTotal.value = closedFirst.total;
    closedPage.value = 1;
  } catch (error) {
    failed.value = true;
    handleApiError('polls.list', error, { toastKey: false });
  } finally {
    loading.value = false;
  }
}

async function loadMoreClosed() {
  try {
    const next = await fetchPolls('CLOSED', closedPage.value + 1);
    closedPage.value += 1;
    closed.value = [...closed.value, ...next.items];
  } catch (error) {
    handleApiError('polls.more', error);
  }
}

const { replacePoll } = useOpenPolls();

function replace(updated: Poll) {
  open.value = open.value.map((poll) => (poll.id === updated.id ? updated : poll));
  replacePoll(updated);
}

onMounted(load);
watch(
  () => user.isLoggedIn,
  () => load(),
);
</script>

<template>
  <div class="nd-page-narrow px-4 pb-16 pt-5 text-ink md:px-0 sm:pt-7">
    <h1 class="text-3xl font-extrabold tracking-tight text-ink sm:text-[2.125rem] sm:leading-tight">
      {{ t('polls.title') }}
    </h1>

    <UiCallout v-if="failed" variant="danger" role="alert" class="mt-5">
      {{ t('errors.generic') }}
    </UiCallout>

    <div v-else-if="loading" class="mt-6 flex flex-col gap-4" aria-busy="true">
      <div v-for="n in 2" :key="n" class="h-44 animate-pulse rounded-xl border border-hairline bg-surface" />
    </div>

    <template v-else>
      <section class="mt-6">
        <div
          v-if="open.length === 0"
          class="flex flex-col items-center gap-3 rounded-xl border border-dashed border-hairline px-6 py-12 text-center"
        >
          <UiBaseIcon :path="mdiChartBoxOutline" w="w-10" h="h-10" size="40" class="text-ink-faint" />
          <p class="text-sm text-ink-muted">{{ t('polls.noneOpen') }}</p>
        </div>
        <h2 v-else class="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-muted">{{ t('polls.open') }}</h2>
        <div class="flex flex-col gap-4">
          <PollCard v-for="poll in open" :key="poll.id" :poll="poll" @voted="replace" />
        </div>
      </section>

      <section v-if="closed.length > 0" class="mt-10">
        <h2 class="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-muted">{{ t('polls.closedTitle') }}</h2>
        <div class="flex flex-col gap-4">
          <PollCard v-for="poll in closed" :key="poll.id" :poll="poll" />
        </div>
        <button
          v-if="closed.length < closedTotal"
          type="button"
          class="mt-4 inline-flex h-9 items-center rounded-lg border border-hairline bg-surface px-4 text-sm font-semibold text-ink-muted transition hover:border-line-hover hover:text-ink"
          @click="loadMoreClosed"
        >
          {{ t('polls.more') }}
        </button>
      </section>
    </template>
  </div>
</template>
