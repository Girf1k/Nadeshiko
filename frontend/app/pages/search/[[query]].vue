<script setup lang="ts">
import { stripEpisodeHits, stripUnreadTokenFields, type SearchScope } from '~/composables/useSearchFetch';
import { useVocabulary } from '~/composables/useVocabulary';
import {
  buildDefaultMetaTags,
  buildMediaMetaTags,
  buildSentenceMetaTags,
  pageTitle,
  socialTitle,
} from '~/utils/metaTags';
import type { Media } from '@brigadasos/nadeshiko-sdk';
import { reportError } from '~/utils/reportError';
import { seoEpisodeLabel } from '~/utils/media';
import { buildMediaSentencesPath, decodeSearchQuery, readSearchRouteFilters } from '~/utils/routes';
import { cardForms, cardSenses, glossLanguageFor, pageGlossPreference } from '~/utils/wordCard';
import { personalEntryFor, type WordEntryAnswer } from '~/utils/personalWordEntry';
import { isEnglishWordQuery, isWordQuery, toHiragana } from '#shared/utils/wordEntry';

definePageMeta({
  // Leaving a title scope changes the route, not the list's scroll position.
  scrollToTop(_to, from) {
    return !/\/media\/[^/]+\/?$/.test(from.path);
  },
});

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const localePath = useLocalePath();

const { mediaName } = useMediaName();
const { contentRating } = useContentRating();
const { includedLanguages } = useTranslationVisibility();
const { hiddenMediaExcludeFilter } = useHiddenMedia();
const { hiddenCategories } = useHiddenCategories();
const { defaultCategorySlug } = useDefaultSearchCategory();
const { searchFilters: trackerSearchFilters, filterMode: trackerFilterMode } = useTrackerSync();
const {
  level: comprehensionLevel,
  mode: comprehensionMode,
  isEnabled: vocabEnabled,
  hasProfile: vocabHasProfile,
  loadOverview: loadVocabOverview,
} = useVocabulary();
// The first page's request and cache key depend on the reader's profile (the i+N underlines). Read it before asking,
// on the server too, so the page is fetched once, already annotated, instead of plain and then again once the
// profile arrives after mount. Kept in state after the first load: later searches do not wait for it.
if (userStore().isLoggedIn) await loadVocabOverview();

const routeFilters = computed(() => readSearchRouteFilters(route.query));
const mediaQueryParam = computed(() => routeFilters.value.mediaPublicId);
// Cache keys retain the raw spelling, even when it parses to the same number.
const episodeQueryParam = computed(() => getStringQueryValue(route.query.episode ?? route.query.episodeId));
const episodeNumberParam = computed(() => routeFilters.value.episode);

const searchQuery = computed(() => {
  if (route.params.query) {
    return decodeSearchQuery(String(route.params.query));
  }
  return String(route.query.query || '');
});

const { fetchSentences, fetchStats } = useSearchFetch();

const { favoriteMediaIds } = useFavoriteMedia();
// Still loaded here for the media filter's order; no longer sent with the search.
const { load: loadFamiliarMedia } = useFamiliarMedia();

// Starred titles come first in a word search (the backend serves them as their own block). Only the stars: they
// are the reader's own choice, and unlike the study tally -- which loads after the first render -- they do not change
// between page one and page two, which the rounds' cursor relies on.
const preferMedia = computed<string[]>(() => {
  if (!userStore().isLoggedIn) return [];
  return [...favoriteMediaIds.value];
});

const searchScope = computed<SearchScope>(() => ({
  query: searchQuery.value,
  // A named media scope overrides the default category, matching SearchContainer.
  category:
    routeFilters.value.category ??
    (mediaQueryParam.value ? 'all' : defaultCategorySlug.value),
  mediaPublicId: mediaQueryParam.value,
  episode: episodeNumberParam.value,
  sort: routeFilters.value.sort,
  // Apply shared random seeds during SSR too, avoiding a different shuffle at hydration.
  randomSeed: routeFilters.value.randomSeed,
  segmentPublicId: routeFilters.value.segmentPublicId,
  matchMode: routeFilters.value.matchMode,
  ...(routeFilters.value.grammar.length > 0 ? { grammar: routeFilters.value.grammar, grammarWords: routeFilters.value.grammarWords } : {}),
  ...(routeFilters.value.grammarExclude.length > 0 ? { grammarExclude: routeFilters.value.grammarExclude } : {}),
  ...(routeFilters.value.length ? { segmentLengthChars: routeFilters.value.length } : {}),
  collectionId: null,
  contentRating: contentRating.value,
  languages: includedLanguages.value,
  hiddenMediaExclude: hiddenMediaExcludeFilter.value,
  hiddenCategories: hiddenCategories.value,
  preferMedia: preferMedia.value,
  ...(trackerSearchFilters.value.include.length > 0 ? { trackerMediaInclude: trackerSearchFilters.value.include } : {}),
  ...(trackerSearchFilters.value.exclude.length > 0 ? { trackerMediaExclude: trackerSearchFilters.value.exclude } : {}),
  ...(trackerSearchFilters.value.emptyIncludeMatch ? { trackerEmptyInclude: true } : {}),
  // Same as SearchContainer's scope: a new search keeps the reader's i+N filter and underlines.
  ...(comprehensionLevel.value !== null
    ? { comprehension: { level: comprehensionLevel.value, mode: comprehensionMode.value } }
    : {}),
  ...(vocabEnabled.value && vocabHasProfile.value ? { annotateComprehension: true } : {}),
}));

const comprehensionCacheTag = computed(() =>
  comprehensionLevel.value !== null
    ? `comp-${comprehensionLevel.value}-${comprehensionMode.value}`
    : vocabEnabled.value && vocabHasProfile.value
      ? 'comp-annotated'
      : '',
);

const trackerCacheTag = computed(() => {
  const f = trackerSearchFilters.value;
  if (f.include.length === 0 && f.exclude.length === 0 && !f.emptyIncludeMatch) return '';
  return `tracker-${trackerFilterMode.value}-${f.include.length}-${f.exclude.length}-${f.emptyIncludeMatch ? 1 : 0}`;
});

const fetchSentenceData = async () => {
  const outcome = await fetchSentences(searchScope.value);
  // Strip unread fields before serializing the hydration payload.
  return outcome.status === 'ok' ? { ...outcome, data: stripUnreadTokenFields(outcome.data) } : outcome;
};

const fetchStatsData = async () => {
  const outcome = await fetchStats(searchScope.value);
  if (outcome.status === 'ok') {
    // Keep episode counts only for the URL's title; its drawer and meta description need them.
    return { ...outcome, data: stripEpisodeHits(outcome.data, mediaQueryParam.value) };
  }
  // fetchStats already reports failures with response context; do not report a duplicate.
  return outcome;
};

// Include the resolved default category and active tracker filter: the same URL can represent different searches.
const sentenceCacheKey = computed(() => {
  const params = [
    searchQuery.value,
    route.query.uuid,
    searchScope.value.category,
    mediaQueryParam.value,
    episodeQueryParam.value,
    route.query.sort,
    routeFilters.value.matchMode,
    routeFilters.value.grammar.join(','),
    routeFilters.value.grammarExclude.length > 0 ? `-${routeFilters.value.grammarExclude.join(',')}` : '',
    Object.keys(routeFilters.value.grammarWords).length ? `grammarWords:${JSON.stringify(routeFilters.value.grammarWords)}` : '',
    routeFilters.value.length ? `len:${route.query.len}` : '',
    trackerCacheTag.value,
    comprehensionCacheTag.value,
  ]
    .filter(Boolean)
    .join('-');
  return `search-sentence-outcomes-${params || 'default'}`;
});

const statsCacheKey = computed(() => {
  const params = [
    searchQuery.value,
    searchScope.value.category,
    mediaQueryParam.value,
    episodeQueryParam.value,
    routeFilters.value.matchMode,
    routeFilters.value.grammar.join(','),
    routeFilters.value.grammarExclude.length > 0 ? `-${routeFilters.value.grammarExclude.join(',')}` : '',
    Object.keys(routeFilters.value.grammarWords).length ? `grammarWords:${JSON.stringify(routeFilters.value.grammarWords)}` : '',
    routeFilters.value.length ? `len:${route.query.len}` : '',
    trackerCacheTag.value,
  ]
    .filter(Boolean)
    .join('-');
  return `search-stats-outcomes-${params || 'default'}`;
});

const sdk = useNadeshikoSdk();

// Skip expensive per-media/episode aggregations for crawlers: unique-query cache growth
// previously caused backend OOMs (Nadeshiko#522). Result totals still come from sentences;
// only the category breakdown in the meta description is lost. Any crawler replacement
// should use bounded category buckets, not restore the full aggregation.
const rendersForCrawler = useRequestTraffic() === 'bot';

// Reuse familiar-media rankings across queries, but scope the cache to the account
// so switching users without a reload cannot reuse the previous reader's ranking.
const familiarMediaCacheKey = computed(() => `familiar-media-${userStore().userEmail ?? 'anonymous'}`);

// A search for one word is that word's page: its dictionary entry goes above the sentences. Only on the word's own
// page (not scoped to a title or a single sentence), and only for a query that can be one word.
const entryLocale = computed(() => glossLanguageFor(locale.value));
const isUnscopedSearch = computed(
  () =>
    !mediaQueryParam.value &&
    episodeNumberParam.value == null &&
    !route.query.uuid &&
    !routeFilters.value.segmentPublicId,
);
const wantsWordEntry = computed(() => isWordQuery(searchQuery.value) && isUnscopedSearch.value);
// An English search (`eat`) gets the Japanese words that mean it, in the same box (task 62). Not the word's own page:
// no word title, description or structured data comes from it.
const wantsReverseEntry = computed(
  () => !wantsWordEntry.value && isEnglishWordQuery(searchQuery.value) && isUnscopedSearch.value,
);

const [
  { data: initialSentenceOutcome },
  { data: initialStatsOutcome },
  ,
  { data: scopedMedia },
  { data: wordEntryAnswer },
  { data: reverseEntryAnswer },
] = await Promise.all([
  useAsyncData(sentenceCacheKey.value, () => fetchSentenceData(), {
    server: true,
    lazy: false,
    watch: [],
  }),
  useAsyncData(statsCacheKey.value, () => fetchStatsData(), {
    server: !rendersForCrawler,
    lazy: false,
    watch: [],
  }),
  // Load rankings during SSR to avoid reshuffling the filter list after hydration.
  useAsyncData(familiarMediaCacheKey.value, () => loadFamiliarMedia(), {
    server: true,
    lazy: false,
    watch: [],
  }),
  // ?media= is not part of the page key; watch it to replace the card without a remount.
  useAsyncData(
    () => `search-scoped-media-${mediaQueryParam.value ?? 'none'}`,
    async () => {
      const id = mediaQueryParam.value;
      if (!id) return null;
      // Repeated title lookups use the shared server/utils/mediaCache.ts cache.
      const load = async () => {
        if (!import.meta.server) return sdk.getMedia(id);
        const { cachedMedia } = await import('~~/server/utils/mediaCache');
        return cachedMedia(id, () => sdk.getMedia(id));
      };
      return load().catch((error: unknown) => {
        reportError('search:scoped-media-fetch-failed', error, { 'media.publicId': id });
        return null;
      });
    },
    { server: true, lazy: false, watch: [mediaQueryParam], default: () => null as Media | null },
  ),
  // The entry is extra: a failed lookup leaves the page as it was, with its sentences.
  useAsyncData(
    () => `search-word-entry-${entryLocale.value}-${wantsWordEntry.value ? searchQuery.value : ''}`,
    async (): Promise<WordEntryAnswer | null> => {
      if (!wantsWordEntry.value) return null;
      try {
        return await $fetch<WordEntryAnswer>(
          `/api/dictionary/word-entry/${encodeURIComponent(searchQuery.value.trim())}`,
          { query: { locale: entryLocale.value } },
        );
      } catch {
        return null;
      }
    },
    { server: true, lazy: false, default: () => null as WordEntryAnswer | null },
  ),
  // Same for an English search: extra, and fetched alongside the sentences, so it never delays the page.
  useAsyncData(
    () => `search-reverse-entry-${entryLocale.value}-${wantsReverseEntry.value ? searchQuery.value.trim().toLowerCase() : ''}`,
    async (): Promise<WordEntryAnswer | null> => {
      if (!wantsReverseEntry.value) return null;
      try {
        return await $fetch<WordEntryAnswer>(
          `/api/dictionary/reverse/${encodeURIComponent(searchQuery.value.trim().toLowerCase())}`,
          { query: { locale: entryLocale.value } },
        );
      } catch {
        return null;
      }
    },
    { server: true, lazy: false, default: () => null as WordEntryAnswer | null },
  ),
]);

const wordEntry = computed(() => wordEntryAnswer.value?.entry ?? null);

/**
 * The same entry with the reader's own uploaded dictionaries (task 48), fetched in the browser once the page is up.
 * The server-rendered entry stays JMdict only: it is cached for everyone and is what crawlers and the page's
 * metadata read. This replaces it on screen only when the reader's dictionaries add something to it.
 */
const userState = userStore();
const personalWordEntry = ref<WordEntryAnswer | null>(null);
watch(
  () =>
    [
      wantsWordEntry.value ? searchQuery.value.trim() : '',
      entryLocale.value,
      userState.customDictionariesFingerprint,
    ] as const,
  async ([word, entryLang, stack]) => {
    personalWordEntry.value = null;
    if (!import.meta.client || !word || !stack) return;
    const answer = await personalEntryFor(word, entryLang, stack);
    // A later search may have started while this one was on its way.
    if (word === (wantsWordEntry.value ? searchQuery.value.trim() : '') && stack === userState.customDictionariesFingerprint) {
      personalWordEntry.value = answer;
    }
  },
  { immediate: true },
);
const shownWordEntry = computed(() => personalWordEntry.value ?? wordEntryAnswer.value);

/** Other spellings of the searched word, which an empty page offers when they have sentences (task 65). */
const emptyAlternates = computed<string[]>(() => {
  const entry = shownWordEntry.value?.entry;
  if (!entry || !wantsWordEntry.value) return [];
  return [entry.headword, ...cardForms(entry), entry.reading ? toHiragana(entry.reading) : ''].filter(Boolean);
});

/** The entry's first meanings in the page's language, for the meta description and structured data. */
const entryMeaning = computed(() => {
  const entry = wordEntry.value;
  if (!entry) return '';
  // As the entry prints them: the page's language, English when the word has nothing in it.
  return cardSenses(entry, pageGlossPreference(locale.value), 3)
    .map((sense) => sense.glosses[0]?.text ?? '')
    .filter(Boolean)
    .join('; ');
});

const initialSentenceData = computed(() =>
  initialSentenceOutcome.value?.status === 'ok' ? initialSentenceOutcome.value.data : null,
);
const initialStatsData = computed(() =>
  initialStatsOutcome.value?.status === 'ok' ? initialStatsOutcome.value.data : null,
);
if (initialSentenceOutcome.value?.status === 'forbidden' || initialStatsOutcome.value?.status === 'forbidden') {
  await navigateTo(localePath('/'), { redirectCode: 302 });
}

// Permanently redirect legacy title-only browse URLs using the slug already fetched.
// Word searches keep their scoped URL; ?uuid= belongs to search-redirect.ts.
const browsedMediaSlug = computed(() => {
  if (!mediaQueryParam.value || searchQuery.value || route.query.uuid) return null;
  const fromStats = initialStatsData.value?.media?.find((s) => s.mediaPublicId === mediaQueryParam.value)?.slug;
  return fromStats ?? initialSentenceData.value?.results?.[0]?.media?.slug ?? null;
});

if (browsedMediaSlug.value) {
  await navigateTo(localePath(buildMediaSentencesPath(browsedMediaSlug.value, episodeNumberParam.value)), {
    redirectCode: 301,
    replace: true,
  });
}

// Noindex only confirmed empty results, never failed fetches; keep follow for useful links.
// useRobotsRule updates the robots module's own rule, which wins meta-tag deduplication.
// Locale-wide indexing policy remains in route rules.
const emptyResultPage = computed(() => {
  const data = initialSentenceData.value;
  if (!searchQuery.value || data == null) return false;
  return (data.pagination?.estimatedTotalHits ?? data.results?.length ?? 0) === 0;
});
// Filtered search URLs (title/episode scope, category, sort, match mode, grammar, length, seed) multiply into a
// combinatorial URL space that Google crawls and drops ("Crawled - currently not indexed"), starving canonical word
// and media pages of crawl. Keep `follow` so internal links remain discoverable.
const hasSearchFilter = computed(() => {
  const filters = routeFilters.value;
  return (
    filters.mediaPublicId != null ||
    filters.episode != null ||
    filters.category != null ||
    filters.sort != null ||
    filters.randomSeed != null ||
    filters.matchMode != null ||
    filters.grammar.length > 0 ||
    filters.grammarExclude.length > 0 ||
    filters.length != null
  );
});
useRobotsRule(emptyResultPage.value || hasSearchFilter.value ? 'noindex, follow' : undefined);

const requestOrigin = useRequestURL().origin;
const metaTags = computed(() => {
  const defaultTitle = t('seo.search.title');
  const defaultDescription = t('seo.search.defaultDescription');

  const tags = buildDefaultMetaTags(defaultTitle, defaultDescription);

  const result = initialSentenceData.value?.results?.[0];
  const q = searchQuery.value;

  if (route.query.uuid && result) {
    const sentenceTags = buildSentenceMetaTags(
      result,
      mediaName,
      (n) => seoEpisodeLabel(t, result.media, n, result.segment.episodeTitle),
      (sentence, media) => t('seo.sentence.pageTitle', { sentence, media }),
    );
    tags.title = sentenceTags.title;
    tags.meta = sentenceTags.meta;
  } else if (q) {
    const stats = initialStatsData.value?.categories;
    const pagination = initialSentenceData.value?.pagination;
    const totalResults = pagination?.estimatedTotalHits || stats?.reduce((sum, s) => sum + (s.count ?? 0), 0) || 0;
    const isLowerBound = pagination?.estimatedTotalHitsRelation === 'AT_LEAST';

    const title = q;
    let description: string;

    if (totalResults > 0) {
      const countNum = formatNumber(totalResults);
      const count = isLowerBound ? `${t('seo.search.atLeast')}${countNum}` : countNum;
      let breakdown = '';
      if (stats && stats.length > 0) {
        const order = ['ANIME', 'JDRAMA'];
        const parts = order
          .map((cat) => stats.find((s) => s.category === cat))
          .filter((s): s is NonNullable<typeof s> => s != null)
          .filter((s) => (s.count ?? 0) > 0)
          .map((s) =>
            t('seo.search.fromCategory', {
              count: formatNumber(s.count ?? 0),
              category: t(`seo.search.category${s.category === 'ANIME' ? 'Anime' : 'Jdrama'}`),
            }),
          );
        if (parts.length > 0) {
          breakdown = t('seo.search.breakdownWrapper', { parts: parts.join(', ') });
        }
      }
      description = t('seo.search.descriptionWithResults', { count, query: q, breakdown });
    } else {
      description = t('seo.search.descriptionNoResults', { query: q });
    }
    // A dictionary word says what it means first: that is what a searcher looking it up wants to see.
    if (entryMeaning.value) {
      // An inflected query names the word it is a form of: 食べた (食べる): to eat.
      const named = wordEntryAnswer.value?.inflected ? `${q} (${wordEntry.value?.headword})` : q;
      description = `${named}: ${entryMeaning.value}. ${description}`;
    }

    const social = socialTitle(title);
    // Indexable word pages need descriptive titles; share-card titles stay short.
    tags.title = pageTitle(t('seo.search.wordTitle', { query: q }));
    tags.meta = [
      { name: 'description', content: description },
      { property: 'og:title', content: social },
      { property: 'og:description', content: description },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: social },
      { name: 'twitter:description', content: description },
    ];
  } else if (mediaQueryParam.value && (initialSentenceData.value?.results?.length ?? 0) > 0) {
    const firstResult = initialSentenceData.value?.results[0];
    const mediaStats = initialStatsData.value?.media?.find((s) => s.mediaPublicId === mediaQueryParam.value);
    return buildMediaMetaTags(
      {
        name: firstResult ? mediaName(firstResult.media) : '',
        bannerUrl: firstResult?.media?.bannerUrl,
        origin: requestOrigin,
        totalResults: mediaStats?.matchCount || 0,
        episodeHits: mediaStats?.episodeHits,
        episode: episodeNumberParam.value,
      },
      t,
      formatNumber,
    );
  }

  return tags;
});

useHead(metaTags);

// Curated word collections use CollectionPage, not SearchResultsPage: they are permanent
// indexable pages, not the internal search results Google advises excluding.
const breadcrumbItems = computed(() => {
  const items = [{ name: t('navbar.buttons.home'), item: localePath('/') }];

  // Emit only the matching parent: catalogue for media, search for words.
  if (mediaQueryParam.value) {
    items.push({ name: t('seo.media.title'), item: localePath('/media') });
    const firstResult = initialSentenceData.value?.results?.[0];
    if (firstResult) {
      items.push({ name: mediaName(firstResult.media), item: route.fullPath });
    }
  } else if (searchQuery.value) {
    items.push({ name: t('seo.search.title'), item: localePath('/search') });
    items.push({ name: searchQuery.value, item: route.path });
  } else {
    items.push({ name: t('seo.search.title'), item: localePath('/search') });
  }

  return items;
});

const schemaOrgNodes = computed(() => [
  defineWebPage({ '@type': 'CollectionPage' }),
  defineBreadcrumb({ itemListElement: breadcrumbItems.value }),
  // The word's entry, as the kanji pages describe theirs.
  // Only on the word's own page: 食べた's page is not the entry for 食べる.
  ...(wordEntry.value && !wordEntryAnswer.value?.inflected
    ? [
        {
          '@type': 'DefinedTerm',
          name: wordEntry.value.headword,
          inLanguage: 'ja',
          ...(entryMeaning.value ? { description: entryMeaning.value } : {}),
          ...(wordEntry.value.reading ? { alternateName: wordEntry.value.reading } : {}),
        },
      ]
    : []),
]);

useSchemaOrg(schemaOrgNodes);
</script>

<template>
    <div class="mx-auto">
            <div class="relative text-ink">
                    <div class="nd-page">
                        <h1 v-if="searchQuery" class="sr-only">{{ searchQuery }}</h1>
                        <div class="px-4 md:px-0">
                            <SearchBaseInputSegment />
                        </div>
                        <SearchContainer
                            :initial-sentence-outcome="initialSentenceOutcome"
                            :initial-stats-outcome="initialStatsOutcome"
                            :media-display-name="scopedMedia ? mediaName(scopedMedia) : null"
                            :empty-alternates="emptyAlternates">
                            <!-- Keep the hero below tabs. Use the requested scope; scopedMedia can lag a tick. -->
                            <template #below-tabs>
                                <MediaHeader v-if="scopedMedia && mediaQueryParam" :media="scopedMedia" heading="h2" />
                            </template>
                            <template #above-results>
                                <SearchWordEntry
                                    v-if="shownWordEntry?.entry && wantsWordEntry && !mediaQueryParam"
                                    :entry="shownWordEntry.entry"
                                    :others="shownWordEntry.others ?? []"
                                    :inflected-from="shownWordEntry.inflected ? searchQuery.trim() : null"
                                    :kanji-info="wordEntryAnswer?.kanji ?? {}"
                                    :watch-query="searchQuery.trim()" />
                                <SearchWordEntry
                                    v-else-if="reverseEntryAnswer?.entry && wantsReverseEntry"
                                    :entry="reverseEntryAnswer.entry"
                                    :others="reverseEntryAnswer.others ?? []"
                                    :entry-matched="reverseEntryAnswer.entryMatched ?? null"
                                    :kanji-info="reverseEntryAnswer.kanji ?? {}" />
                            </template>
                        </SearchContainer>
                    </div>
            </div>
        </div>
</template>
<style>
em {
    text-decoration: underline;
    text-underline-offset: 0.2em;
    font-style: normal;
    color: var(--accent-soft);
}

.highlight-tail {
    text-decoration: underline dotted;
    text-underline-offset: 0.2em;
    color: var(--accent-soft);
    opacity: 0.7;
}
</style>
