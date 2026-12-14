<script setup lang="ts">
import { mdiChevronLeft, mdiChevronRight } from '@mdi/js';
import type { LevelRowItem } from '~/components/learn/LevelRow.vue';
import { learnQuery } from '#shared/utils/learnSearch';
import { buildVocabularyPath, buildWordSearchPath } from '~/utils/routes';
import { glossLanguageFor } from '~/utils/wordCard';

/**
 * The JLPT vocabulary lists (task 57): every word of one level, the ones our subtitles use most first, a hundred to a
 * page. Each word leads to its search, so a learner goes from the list to real sentences. The level is in the path
 * and the page in the query (`/vocabulary/n4?page=2`, N5 the bare `/vocabulary`), each a plain link, so every page is
 * crawlable; a level or page that does not exist is a 404. The search box looks through every level at once
 * (`?q=勉強`), each match tagged with its level.
 */
type Level = 'n5' | 'n4' | 'n3' | 'n2' | 'n1';
const LEVELS: Level[] = ['n5', 'n4', 'n3', 'n2', 'n1'];

interface VocabularyWord {
  id: string;
  headword: string;
  reading: string | null;
  furigana: Array<{ text: string; ruby?: string }> | null;
  gloss: string | null;
  frequency: number | null;
  /** Only in search results, which mix levels. */
  level?: Level;
}

interface VocabularyAnswer {
  level: Level;
  levels: Array<{ level: Level; count: number }>;
  total: number;
  page: number;
  pages: number;
  words: VocabularyWord[];
}

const PAGE_SIZE = 100;

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { formatNumber } = useFormat();

const levelParam = String(route.params.level ?? 'n5');
if (!LEVELS.includes(levelParam as Level)) throw createError({ statusCode: 404, statusMessage: 'Vocabulary level not found' });
if (route.params.level === 'n5') {
  await navigateTo({ path: localePath('/vocabulary'), query: route.query }, { redirectCode: 301, replace: true });
}
const level = computed<Level>(() => String(route.params.level ?? 'n5') as Level);
const page = computed(() => {
  const value = typeof route.query.page === 'string' ? Number(route.query.page) : 1;
  return Number.isInteger(value) && value > 1 ? value : 1;
});
const query = computed(() => learnQuery(route.query.q));
const glossLocale = computed(() => glossLanguageFor(locale.value));

/** Searching keeps the level in the address, so clearing the box goes back to it. */
const setQuery = (value: string) => {
  const { q: _q, page: _page, ...rest } = route.query;
  void router.replace({ query: value ? { ...rest, q: value } : rest });
};

const { data, error } = await useAsyncData(
  () => `vocabulary-${glossLocale.value}-${level.value}-${page.value}-${query.value}`,
  () =>
    $fetch<VocabularyAnswer>('/api/dictionary/vocabulary', {
      query: {
        locale: glossLocale.value,
        level: level.value,
        page: page.value,
        ...(query.value ? { q: query.value } : {}),
      },
    }),
  { server: true, lazy: false, watch: [level, page, query] },
);
if (error.value) throw createError({ statusCode: 503, statusMessage: 'Dictionary temporarily unavailable' });
// The list answers a page past the end with its last page: that address is not a page.
if (!query.value && data.value && data.value.page !== page.value) {
  throw createError({ statusCode: 404, statusMessage: 'Vocabulary page not found' });
}

/** A level's page: N5 is the bare `/vocabulary`, so it has one address. */
const levelPath = (id: Level, pageNumber = 1) => ({
  path: localePath(buildVocabularyPath(id)),
  query: pageNumber > 1 ? { page: String(pageNumber) } : {},
});
const searchPath = (word: string) => localePath(buildWordSearchPath(word));

/** The page links: all of them up to seven, else the first, the last and the two around the current one. */
const pageLinks = computed<Array<number | null>>(() => {
  const total = data.value?.pages ?? 1;
  const current = data.value?.page ?? 1;
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const links: Array<number | null> = [1];
  if (current > 3) links.push(null);
  for (let n = Math.max(2, current - 1); n <= Math.min(total - 1, current + 1); n++) links.push(n);
  if (current < total - 2) links.push(null);
  links.push(total);
  return links;
});

/** A word's place in the whole level, so the numbers run on across pages. */
const position = (index: number) => ((data.value?.page ?? 1) - 1) * PAGE_SIZE + index + 1;

const levelItems = computed<LevelRowItem[]>(() =>
  (data.value?.levels ?? []).map((item) => ({
    id: item.level,
    label: item.level.toUpperCase(),
    count: formatNumber(item.count),
    to: levelPath(item.level),
  })),
);

const levelName = computed(() => level.value.toUpperCase());
/** Page 2 and on name their page and words, so no two pages of a level share a title or description. */
const pageNumber = computed(() => (query.value ? 1 : (data.value?.page ?? 1)));
const title = computed(() =>
  pageNumber.value > 1
    ? t('seo.vocabulary.titlePage', { level: levelName.value, page: formatNumber(pageNumber.value) })
    : t('seo.vocabulary.title', { level: levelName.value }),
);
const description = computed(() => {
  const count = formatNumber(data.value?.total ?? 0);
  if (pageNumber.value <= 1) return t('seo.vocabulary.description', { level: levelName.value, count });
  const from = (pageNumber.value - 1) * PAGE_SIZE + 1;
  const to = Math.min(pageNumber.value * PAGE_SIZE, data.value?.total ?? 0);
  return t('seo.vocabulary.descriptionPage', {
    level: levelName.value,
    count,
    from: formatNumber(from),
    to: formatNumber(to),
  });
});
useSeoMeta({
  title: () => title.value,
  description: () => description.value,
  ogTitle: () => title.value,
  ogDescription: () => description.value,
});
useSchemaOrg(
  computed(() => [
    defineWebPage(),
    defineBreadcrumb({
      itemListElement: [
        { name: t('navbar.buttons.home'), item: localePath('/') },
        { name: t('navbar.menu.learn'), item: localePath('/learn') },
        { name: `${t('vocabularyList.title')} ${levelName.value}`, item: localePath(buildVocabularyPath(level.value)) },
      ],
    }),
  ]),
);
</script>

<template>
  <div class="nd-page-studio vocabulary px-4 md:px-0 pb-16 pt-5 sm:pt-7">
    <header class="vocabulary__head">
      <!-- A search looks through every level, so its heading names none. -->
      <h1 class="vocabulary__title">{{ query ? t('vocabularyList.title') : t('learn.heading.vocabulary', { level: levelName }) }}</h1>
      <LearnSearchBox :model-value="query" surface="vocabulary" @update:model-value="setQuery" />
    </header>

    <template v-if="data">
      <LearnLevelRow
        :items="levelItems"
        :current="query ? '' : data.level"
        :label="t('vocabularyList.levels')"
        test-id="vocabulary-level"
      />

      <p v-if="query && data.words.length === 0" class="vocabulary__empty">{{ t('learn.noResults') }}</p>

      <ol class="vocabulary__list nd-level" :data-level="data.level">
        <li v-for="(word, index) in data.words" :key="word.id">
          <NuxtLink
            :to="searchPath(word.headword)"
            class="vocabulary__word"
            :class="{ 'nd-level': word.level }"
            :data-level="word.level"
            data-testid="vocabulary-word"
          >
            <span v-if="word.level" class="vocabulary__position vocabulary__position--level">{{ word.level.toUpperCase() }}</span>
            <span v-else class="vocabulary__position">{{ position(index) }}</span>
            <span class="vocabulary__headword" lang="ja">
              <template v-if="word.furigana">
                <template v-for="(segment, segmentIndex) in word.furigana" :key="segmentIndex">
                  <ruby v-if="segment.ruby">{{ segment.text }}<rt>{{ segment.ruby }}</rt></ruby>
                  <span v-else>{{ segment.text }}</span>
                </template>
              </template>
              <ruby v-else-if="word.reading">{{ word.headword }}<rt>{{ word.reading }}</rt></ruby>
              <template v-else>{{ word.headword }}</template>
            </span>
            <span v-if="word.gloss" class="vocabulary__gloss">{{ word.gloss }}</span>
          </NuxtLink>
        </li>
      </ol>

      <nav v-if="!query && data.pages > 1" class="vocabulary__pages nd-level" :data-level="data.level" :aria-label="t('vocabularyList.pages')">
        <NuxtLink
          v-if="data.page > 1"
          :to="levelPath(data.level, data.page - 1)"
          class="vocabulary__page"
          :aria-label="t('blog.pagination.previousPage')"
        ><UiBaseIcon :path="mdiChevronLeft" :size="18" /></NuxtLink>
        <template v-for="(link, linkIndex) in pageLinks" :key="link ?? `gap-${linkIndex}`">
          <span v-if="link === null" class="vocabulary__gap">…</span>
          <NuxtLink
            v-else
            :to="levelPath(data.level, link)"
            class="vocabulary__page"
            :aria-current="link === data.page ? 'page' : undefined"
            data-testid="vocabulary-page"
          >{{ link }}</NuxtLink>
        </template>
        <NuxtLink
          v-if="data.page < data.pages"
          :to="levelPath(data.level, data.page + 1)"
          class="vocabulary__page"
          :aria-label="t('blog.pagination.nextPage')"
        ><UiBaseIcon :path="mdiChevronRight" :size="18" /></NuxtLink>
      </nav>
    </template>
  </div>
</template>

<style scoped>
.vocabulary__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  margin-bottom: 8px;
}

.vocabulary__empty {
  padding: 32px 0;
  text-align: center;
  color: var(--ink-muted);
}

.vocabulary__title {
  font-size: 32px;
  font-weight: 800;
  color: var(--ink);
}

.vocabulary__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 8px;
}

.vocabulary__word {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  grid-template-rows: auto auto;
  align-items: end;
  column-gap: 10px;
  height: 100%;
  padding: 10px 14px 12px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  transition:
    border-color 0.12s ease,
    background-color 0.12s ease;
}

.vocabulary__word:hover {
  border-color: var(--level);
  background: var(--surface-lift);
}

.vocabulary__position {
  grid-row: 1 / 3;
  align-self: center;
  font-size: 12px;
  color: var(--ink-faint);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.vocabulary__position--level {
  font-weight: 700;
  color: var(--level);
}

.vocabulary__headword {
  font-size: 22px;
  line-height: 1.5;
  color: var(--ink);
}

.vocabulary__headword rt {
  font-size: 11px;
  color: var(--ink-muted);
}

.vocabulary__gloss {
  grid-column: 2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--ink-muted);
}

.vocabulary__pages {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 6px;
  margin-top: 24px;
}

.vocabulary__page {
  display: inline-grid;
  place-items: center;
  min-width: 36px;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.vocabulary__page:hover {
  border-color: var(--level);
  color: var(--ink);
}

.vocabulary__page[aria-current='page'] {
  border-color: color-mix(in srgb, var(--level) 45%, transparent);
  background: color-mix(in srgb, var(--level) 14%, transparent);
  color: var(--level);
}

.vocabulary__gap {
  color: var(--ink-faint);
}

.vocabulary__word:focus-visible,
.vocabulary__page:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

@media (max-width: 640px) {
  .vocabulary__list {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
