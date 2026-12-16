<script setup lang="ts">
import { mdiCardMultiple, mdiDownload, mdiHistory, mdiRefresh, mdiSync } from '@mdi/js';
import type { Category } from '@brigadasos/nadeshiko-sdk';
import { DISCORD_BOT_INSTALL_URL, PATREON_URL } from '#shared/utils/socialLinks';
import { ALL_CATEGORIES, CATEGORY_LABEL_KEYS } from '~/utils/categories';
import { REQUEST_CATEGORY_ICONS } from '~/utils/contentRequests';
import { DEFAULT_OG_IMAGE_PATH } from '~/utils/metaTags';
import { mediaBrowsePath } from '~/utils/routes';
import type { RouteLocationRaw } from 'vue-router';
import { OPERATOR_HUES } from '~/utils/searchPopover';

const { t, locale } = useI18n();
const { url: siteUrl } = useSiteConfig();
const localePath = useLocalePath();
// Round counts down and suffix "+" so the displayed lower bound never exceeds the total.
const { formatNumber } = useFormat();

useSeoMeta({
  title: () => t('seo.home.title'),
  description: () => t('seo.home.description'),
  ogTitle: () => t('seo.home.title'),
  ogDescription: () => t('seo.home.description'),
  ogImage: `${useRequestURL().origin}${DEFAULT_OG_IMAGE_PATH}`,
  twitterCard: 'summary_large_image',
  twitterTitle: () => t('seo.home.title'),
  twitterDescription: () => t('seo.home.description'),
});

// Match the module's locale-specific WebSite ID so WebPage.isPartOf resolves.
// Nest SearchAction under potentialAction and localize its target to avoid a redirect.
useSchemaOrg([
  defineWebSite({
    '@id': `${siteUrl}${localePath('/')}#website`,
    name: 'Nadeshiko',
    potentialAction: [
      defineSearchAction({
        target: `${siteUrl}${localePath('/')}/search/{search_term_string}`,
      }),
    ],
  }),
]);

useHead({
  titleTemplate: '%s',
  link: [{ rel: 'search', type: 'application/opensearchdescription+xml', title: 'Nadeshiko', href: '/opensearch.xml' }],
});
const config = useRuntimeConfig();
const { mediaName } = useMediaName();

// The shared recent-media list uses Nitro's SWR cache instead of a direct SDK call.
const {
  data: media,
  pending: isLoading,
  error,
  refresh,
} = await useFetch('/api/home/recent-media', {
  key: 'recentMedia',
  default: () => null,
});

// Match the default translation languages: EN for most locales, ES for Spanish, both for Portuguese.
const otherLanguageExamples = computed(() => {
  const english = { query: 'school', label: 'School' };
  const spanish = { query: 'escuela', label: 'Escuela' };
  if (locale.value === 'en') return [english];
  if (locale.value === 'es') return [spanish];
  if (locale.value === 'pt-BR') return [english, spanish];
  return [english];
});

type ExampleToken = { text: string; op?: 'grammar' | 'exclude' | 'exact'; lang?: string };
type SearchExample = { key: string; to: RouteLocationRaw; tokens: ExampleToken[] };

// Each example shows the query as the search bar would read it: plain words plus coloured operator tokens.
const searchExamples = computed<{ label: string; examples: SearchExample[] }[]>(() => [
  {
    label: t('home.nadeDbDescriptionJpSearch'),
    examples: [{ key: 'ja', to: localePath('/search/彼女'), tokens: [{ text: '彼女', lang: 'ja' }] }],
  },
  {
    label: t('home.nadeDbDescriptionOtherSearch'),
    examples: otherLanguageExamples.value.map((example) => ({
      key: example.query,
      to: localePath(`/search/${example.query}`),
      tokens: [{ text: example.label }],
    })),
  },
  {
    label: t('home.nadeDbDescriptionGrammarSearch'),
    examples: [
      {
        key: 'te-iru',
        to: { path: localePath('/search'), query: { grammar: 'te-iru', grammarWord: 'te-iru:食べる' } },
        tokens: [{ op: 'grammar', text: '食べる + 〜ている', lang: 'ja' }],
      },
      {
        key: 'nagara-tai',
        to: { path: localePath('/search'), query: { grammar: 'nagara,tai' } },
        tokens: [
          { op: 'grammar', text: '〜ながら', lang: 'ja' },
          { op: 'grammar', text: '〜たい', lang: 'ja' },
        ],
      },
    ],
  },
  {
    label: t('home.nadeDbDescriptionExclusiveSearch'),
    examples: [
      {
        key: 'exclude',
        to: localePath(`/search/${encodeURIComponent('卒業 -みんな')}`),
        tokens: [
          { text: '卒業', lang: 'ja' },
          { op: 'exclude', text: 'みんな', lang: 'ja' },
        ],
      },
    ],
  },
  {
    label: t('home.nadeDbDescriptionExactSearch'),
    examples: [
      {
        key: 'exact',
        to: localePath(`/search/${encodeURIComponent('"食べられない"')}`),
        tokens: [{ op: 'exact', text: '食べられない', lang: 'ja' }],
      },
    ],
  },
]);

const selectedCategory = ref<Category | null>(null);

const filteredRecentMedia = computed(() => {
  if (!selectedCategory.value) return media.value?.media ?? [];
  const bucket = media.value?.byCategory?.[selectedCategory.value];
  if (bucket) return bucket;
  return (media.value?.media ?? []).filter((item) => item.category === selectedCategory.value);
});

const seeAllTo = computed<RouteLocationRaw>(() =>
  selectedCategory.value
    ? { path: localePath('/media'), query: { category: selectedCategory.value } }
    : localePath('/media'),
);

// Autocapture is disabled, so record the Discord install funnel's outbound click explicitly.
// Include the copy's locale; target="_blank" keeps this page alive without sendBeacon.
function reportBotInstallClick(): void {
  usePostHog()?.capture('discord_bot_install_clicked', { locale: locale.value, surface: 'home_key_features' });
}

function selectRecentCategory(category: Category | null): void {
  if (selectedCategory.value === category) return;
  selectedCategory.value = category;
  usePostHog()?.capture('home_recent_category_changed', { category: category ?? 'ALL' });
}
</script>

<template>
    <div class="mx-auto">
            <div class="relative text-white">
                    <div class="nd-page px-4 md:px-0">
                        <LayoutSystemAnnouncementBanner />
                        <SearchBaseInputSegment />
                        <!-- Match the gap above the search bar; bottom padding separates sections. -->
                        <div class="pt-3 pb-2 xl:pb-4">
                            <div class="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] dark:text-white/80 gap-8 xl:gap-10 items-start">
                                <div class="min-w-0">
                                    <div class="flex rounded-lg flex-col">
                                        <!-- The version is not a heading: keep it out of the document outline and search title. -->
                                        <div class="ml-2 mt-3 md:mt-0 sm:mt-0">
                                            <div class="inline-flex">
                                                <h1
                                                    class="text-3xl underline underline-offset-8 decoration-4 decoration-accent font-bold md:text-4xl md:leading-tight dark:text-white">
                                                    Nadeshiko
                                                </h1>
                                                <span
                                                    class="inline-flex ml-2 rounded-full items-end text-base font-medium text-white/80">
                                                    {{ $t('home.version', { version: config.public.appVersion }) }}
                                                </span>
                                            </div>
                                        </div>

                                        <!-- biome-ignore lint/a11y/noHeaderScope: vue-i18n scope, not a table header -->
                                        <i18n-t keypath="home.nadeDbDescription" tag="p" scope="global" class="ml-2 pt-5 text-base text-pretty">
                                            <template #sentenceMining>
                                                <a
                                                    href="https://unseen-japan.com/sentence-mining-japanese-how-to/"
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    class="underline underline-offset-4 text-brand hover:text-brand-hover transition-colors"
                                                >{{ $t('home.sentenceMiningLabel') }}</a>
                                            </template>
                                        </i18n-t>
                                        <dl class="ml-2 grid grid-cols-1 gap-y-2 py-3 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
                                            <template v-for="row in searchExamples" :key="row.label">
                                                <dt class="text-ink-muted sm:pt-0.5">{{ row.label }}</dt>
                                                <dd class="mb-1.5 flex flex-wrap gap-2 sm:mb-0">
                                                    <NuxtLink
                                                        v-for="example in row.examples"
                                                        :key="example.key"
                                                        :to="example.to"
                                                        class="inline-flex touch-manipulation flex-wrap items-center gap-x-1.5 gap-y-1 rounded-md border border-hairline bg-lift-strong px-2 py-0.5 transition-colors hover:bg-surface-hover"
                                                    >
                                                        <template v-for="(token, i) in example.tokens" :key="i">
                                                            <span
                                                                v-if="token.op"
                                                                class="inline-flex items-center gap-1 whitespace-nowrap rounded bg-[color-mix(in_srgb,var(--op)_14%,transparent)] px-1.5"
                                                                :style="{ '--op': OPERATOR_HUES[token.op] }"
                                                            >
                                                                <span class="font-semibold text-[color-mix(in_srgb,var(--op)_72%,var(--ink))]">{{ token.op }}:</span>
                                                                <span class="text-ink" :lang="token.lang">{{ token.text }}</span>
                                                            </span>
                                                            <span v-else class="whitespace-nowrap font-medium text-ink" :lang="token.lang">{{ token.text }}</span>
                                                        </template>
                                                    </NuxtLink>
                                                </dd>
                                            </template>
                                        </dl>
                                    </div>

                                    <div class="border-b pt-2 border-b-line-subtle" />

                                    <div class="my-4 flex text-sm font-medium">
                                        <div class="mr-4">
                                            <UiBaseIcon :path="mdiSync" w="size-12" h="" size="30" class="rotate-90" />
                                        </div>
                                        <div>
                                            <p class="mb-2">{{ $t('home.keyFeatures.feature1.title') }}</p>
                                            <span class="font-normal text-pretty dark:text-white/60">{{
                                                $t('home.keyFeatures.feature1.description') }}</span>
                                        </div>
                                    </div>

                                    <div class="mb-4 flex text-sm font-medium">
                                        <div class="mr-4">
                                            <UiBaseIcon :path="mdiDownload" w="size-12" h="" size="30" />
                                        </div>
                                        <div>
                                            <p class="mb-2">{{ $t('home.keyFeatures.feature2.title') }}</p>
                                            <span class="font-normal text-pretty dark:text-white/60">{{
                                                $t('home.keyFeatures.feature2.description') }}</span>
                                        </div>
                                    </div>

                                    <div class="mb-4 flex text-sm font-medium">
                                        <div class="mr-4">
                                            <UiBaseIcon :path="mdiHistory" w="size-12" h="" size="30" />
                                        </div>
                                        <div>
                                            <p class="mb-2">{{ $t('home.keyFeatures.feature3.title') }}</p>
                                            <span class="font-normal text-pretty dark:text-white/60">{{
                                                $t('home.keyFeatures.feature3.description') }}</span>
                                        </div>
                                    </div>

                                    <div class="mb-4 flex text-sm font-medium">
                                        <div class="mr-4">
                                            <UiBaseIcon :path="mdiCardMultiple" w="size-12" h="" size="30" />
                                        </div>
                                        <div>
                                            <p class="mb-2">{{ $t('home.keyFeatures.feature4.title') }}</p>
                                            <span class="font-normal text-pretty dark:text-white/60">{{
                                                $t('home.keyFeatures.feature4.description') }}</span>
                                        </div>
                                    </div>

                                    <div class="mb-4 flex text-sm font-medium">
                                        <div class="mr-4">
                                            <span class="inline-flex justify-center items-center size-12">
                                                <svg class="inline-block" width="30" height="30"
                                                    viewBox="0 0 127.14 96.36" fill="currentColor" aria-hidden="true">
                                                    <path
                                                        d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.79,32.65-1.71,56.6.54,80.21h0A105.73,105.73,0,0,0,32.71,96.36,77.7,77.7,0,0,0,39.6,85.25a68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1A105.25,105.25,0,0,0,126.6,80.22h0C129.24,52.84,122.09,29.11,107.7,8.07ZM42.45,65.69C36.18,65.69,31,60,31,53s5-12.74,11.43-12.74S54,46,53.89,53,48.84,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.25,60,73.25,53s5-12.74,11.44-12.74S96.23,46,96.12,53,91.08,65.69,84.69,65.69Z" />
                                                </svg>
                                            </span>
                                        </div>
                                        <div>
                                            <p class="mb-2">{{ $t('home.keyFeatures.feature5.title') }}</p>
                                            <span class="font-normal text-pretty dark:text-white/60">{{
                                                $t('home.keyFeatures.feature5.description') }} <a
                                                    :href="DISCORD_BOT_INSTALL_URL"
                                                    target="_blank" rel="noopener noreferrer"
                                                    @click="reportBotInstallClick"
                                                    class="underline underline-offset-4 text-brand hover:text-brand-hover transition-colors">{{
                                                        $t('home.keyFeatures.feature5.linkText') }}</a></span>
                                        </div>
                                    </div>

                                    <div class="mb-4 border-b border-b-line-subtle" />

                                    <!-- Full-width mobile cards need wrapping to avoid horizontal overflow. -->
                                    <div data-testid="stats-section" class="flex flex-wrap gap-3 2xl:gap-4 text-center">
                                        <div class="w-full sm:w-auto sm:flex-1">
                                            <div class="dark:bg-card-background px-3 2xl:px-4 py-3 rounded-lg h-full">
                                                <p class="font-medium text-xl 2xl:text-2xl text-white tabular-nums">
                                                    {{ formatNumber(Math.floor((media?.stats?.totalSegments || 0) / 100) * 100) }}+
                                                </p>
                                                <p class="leading-relaxed text-sm">
                                                    {{ $t('home.stats.sentenceCount') }}
                                                </p>
                                            </div>
                                        </div>
                                        <div class="w-full sm:w-auto sm:flex-1">
                                            <div class="dark:bg-card-background px-3 2xl:px-4 py-3 rounded-lg h-full">
                                                <p class="font-medium text-xl 2xl:text-2xl text-white tabular-nums">
                                                    {{ formatNumber(media?.stats?.totalEpisodes || 0) }}
                                                </p>
                                                <p class="leading-relaxed text-sm">
                                                    {{ $t('home.stats.episodeCount') }}
                                                </p>
                                            </div>
                                        </div>
                                        <div class="w-full sm:w-auto sm:flex-1">
                                            <div class="dark:bg-card-background px-3 2xl:px-4 py-3 rounded-lg h-full">
                                                <p class="font-medium text-xl 2xl:text-2xl text-white tabular-nums">{{
                                                    formatNumber(media?.stats?.totalMedia || 0) }}</p>
                                                <p class="leading-relaxed text-sm">
                                                    {{ $t('home.stats.mediaCount') }}
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="mt-4 border-b border-b-line-subtle" />
                                </div>

                                <div class="min-w-0">
                                    <section class="w-full rounded-lg">
                                        <div class="tab-content w-full">
                                            <div class="inline-flex justify-between items-center w-full mb-3">
                                                <h2
                                                    class="text-2xl font-bold text-balance md:leading-tight dark:text-white">
                                                    {{ $t('animeList.recentlyAddedTitle') }}
                                                </h2>
                                                <NuxtLink :to="seeAllTo"
                                                        data-testid="recently-added-see-all"
                                                        class="py-3 px-4 inline-flex shrink-0 justify-center rounded-lg items-center gap-4 transition-colors font-medium dark:hover:bg-button-primary-hover align-middle text-sm">
                                                        {{ $t('animeList.seeAll') }}
                                                        <svg aria-hidden="true" class="w-2.5 h-auto" width="17" height="16"
                                                            viewBox="0 0 17 16" fill="none"
                                                            xmlns="http://www.w3.org/2000/svg">
                                                            <path fill-rule="evenodd" clip-rule="evenodd"
                                                                d="M1 7C0.447715 7 -3.73832e-07 7.44771 -3.49691e-07 8C-3.2555e-07 8.55228 0.447715 9 1 9L13.0858 9L7.79289 14.2929C7.40237 14.6834 7.40237 15.3166 7.79289 15.7071C8.18342 16.0976 8.81658 16.0976 9.20711 15.7071L16.0303 8.88388C16.5185 8.39573 16.5185 7.60427 16.0303 7.11612L9.20711 0.292893C8.81658 -0.0976318 8.18342 -0.0976318 7.79289 0.292893C7.40237 0.683417 7.40237 1.31658 7.79289 1.70711L13.0858 7L1 7Z"
                                                                fill="currentColor" />
                                                        </svg>
                                                </NuxtLink>
                                            </div>

                                            <fieldset
                                                data-testid="recently-added-category-filter"
                                                class="nd-segmented mb-5 flex flex-wrap gap-0.5 rounded-md border border-hairline p-0.5 text-sm">
                                                <legend class="sr-only">{{ $t('animeList.recentlyAddedTitle') }}</legend>
                                                <button
                                                    type="button"
                                                    data-testid="recently-added-category-ALL"
                                                    class="flex min-w-0 flex-1 basis-[calc(33%-0.25rem)] sm:basis-0 touch-manipulation select-none items-center justify-center gap-1.5 whitespace-nowrap rounded px-3 py-1.5 transition-[background-color,color,scale] active:scale-[0.98] motion-reduce:transition-none"
                                                    :class="
                                                        selectedCategory === null
                                                            ? 'bg-control-hover font-semibold text-ink shadow-sm'
                                                            : 'text-ink-faint hover:text-ink'
                                                    "
                                                    :aria-pressed="selectedCategory === null"
                                                    @click="selectRecentCategory(null)">
                                                    <span>{{ $t('searchContainer.categoryAll') }}</span>
                                                </button>
                                                <button
                                                    v-for="category in ALL_CATEGORIES"
                                                    :key="category"
                                                    type="button"
                                                    :data-testid="`recently-added-category-${category}`"
                                                    class="flex min-w-0 flex-1 basis-[calc(33%-0.25rem)] sm:basis-0 touch-manipulation select-none items-center justify-center gap-1.5 whitespace-nowrap rounded px-3 py-1.5 transition-[background-color,color,scale] active:scale-[0.98] motion-reduce:transition-none"
                                                    :class="
                                                        selectedCategory === category
                                                            ? 'bg-control-hover font-semibold text-ink shadow-sm'
                                                            : 'text-ink-faint hover:text-ink'
                                                    "
                                                    :aria-pressed="selectedCategory === category"
                                                    @click="selectRecentCategory(category)">
                                                    <UiBaseIcon :path="REQUEST_CATEGORY_ICONS[category]" w="w-4" h="h-4" size="15" class="shrink-0" />
                                                    <span class="truncate">{{ $t(CATEGORY_LABEL_KEYS[category]) }}</span>
                                                </button>
                                            </fieldset>

                                                <div
                                                    v-if="isLoading"
                                                    role="status"
                                                    class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-x-4 2xl:gap-x-6 gap-y-3">
                                                    <span class="sr-only">{{ $t('common.loading') }}</span>
                                                    <div v-for="i in 10" :key="i" aria-hidden="true"
                                                        class="animate-pulse relative">
                                                        <div
                                                            class="w-full pb-[145%] rounded-lg items-center overflow-hidden relative bg-[rgb(var(--c-white)_/_0.06)] block">
                                                        </div>
                                                        <div
                                                            class="mt-2 text-center justify-center flex flex-col items-center">
                                                            <div
                                                                class="h-2.5 rounded-full bg-[rgb(var(--c-white)_/_0.06)] w-36 mt-2 mb-4">
                                                            </div>
                                                        </div>
                                                        <div
                                                            class="text-center mt-1 mb-4 justify-center flex flex-col items-center">
                                                            <div
                                                                class="h-2.5 rounded-full bg-[rgb(var(--c-white)_/_0.06)] w-28 mb-4">
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div
                                                    v-else-if="error"
                                                    class="flex items-center justify-center py-16">
                                                    <UiCallout
                                                        variant="danger"
                                                        :title="$t('searchContainer.errorMessage1')"
                                                        role="alert"
                                                        class="max-w-md w-full">
                                                        <template #actions>
                                                            <UiButtonPrimaryAction @click="refresh">
                                                                <UiBaseIcon :path="mdiRefresh" />
                                                                {{ $t('searchContainer.retryButton') }}
                                                            </UiButtonPrimaryAction>
                                                        </template>
                                                    </UiCallout>
                                                </div>

                                                <div
                                                    v-else-if="filteredRecentMedia.length === 0"
                                                    class="flex justify-center py-16">
                                                    <NuxtLink :to="seeAllTo"
                                                        class="py-3 px-4 inline-flex rounded-lg items-center transition-colors font-medium text-sm border border-hairline dark:hover:bg-button-primary-hover">
                                                        {{ $t('animeList.seeAll') }}
                                                    </NuxtLink>
                                                </div>

                                                <div
                                                    v-else
                                                    class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-x-4 2xl:gap-x-6 gap-y-6 2xl:gap-y-8">
                                                    <NuxtLink
                                                        v-for="(media_info, index) in filteredRecentMedia"
                                                        :key="media_info.publicId"
                                                        :to="localePath(mediaBrowsePath(media_info))"
                                                        data-testid="media-card"
                                                        class="w-full relative">
                                                        <div class="w-full">
                                                            <div
                                                                class="nd-cover-frame border-none pb-[145%] rounded-lg overflow-hidden relative bg-[rgb(var(--c-white)_/_0.06)] block">
                                                                <MediaCover
                                                                    :media="media_info"
                                                                    :alt="mediaName(media_info) || media_info.nameEn || media_info.nameRomaji || media_info.nameJa || 'Media cover image'" />
                                                            </div>
                                                        </div>

                                                        <div
                                                            class="mt-2 text-center justify-center flex flex-col items-center">
                                                            <h3 lang="ja" class="text-sm text-center font-semibold line-clamp-2">
                                                                {{ mediaName(media_info) }}
                                                            </h3>
                                                        </div>
                                                        <div
                                                            class="text-center mt-1 justify-center flex flex-col items-center">
                                                            <p class="text-sm text-center font-medium tabular-nums">
                                                                {{ formatNumber(media_info.segmentCount) }} {{ $t('animeList.sentenceCount') }}
                                                            </p>
                                                            <p class="text-sm text-center font-medium tabular-nums">
                                                                <MediaCountLabel :media="media_info" />
                                                            </p>
                                                        </div>
                                                    </NuxtLink>
                                                </div>
                                        </div>
                                    </section>
                                </div>
                            </div>
                        </div>
                    </div>
                <div class="pb-8 nd-page px-4 md:px-0">
                    <div class="rounded-lg p-6 dark:text-white/80 dark:bg-card-background relative">
                        <section class="py-2">
                            <div class="flex mb-2 flex-col md:flex-row">
                                <div class="md:flex-1">
                                    <h2 class="text-xl font-bold text-balance mb-3 md:leading-tight dark:text-white">{{
                                        $t('home.support.title') }}
                                    </h2>
                                    <p class="text-sm max-w-2xl text-pretty text-gray-200">
                                        {{ $t('home.support.description') }}
                                    </p>
                                </div>
                                <div class="md:flex-1 mx-2 flex items-center justify-end space-x-4">
                                    <div class="mt-5 w-auto bg-fixed-white p-1 rounded-md">
                                        <a href="https://github.com/Natsume-197/Nadeshiko">
                                            <img class="h-10 object-contain" src="/github-c80c5ec0.png" alt="GitHub" height="48" loading="lazy" />
                                        </a>
                                    </div>
                                    <div class="mt-5 w-auto">
                                        <a :href="PATREON_URL">
                                            <img class="h-12 object-contain rounded-md" src="/patreon-0c68395a.png"
                                                :alt="$t('home.supportOnPatreon')" height="48" loading="lazy" />
                                        </a>
                                    </div>
                                </div>
                            </div>
                        </section>
                    </div>
                </div>
            </div>
            <PollsHomePoll />
    </div>
</template>
