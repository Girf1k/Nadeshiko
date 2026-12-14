<script setup lang="ts">
import { learnMatchScore, learnQuery } from '#shared/utils/learnSearch';
import type { LevelRowItem } from '~/components/learn/LevelRow.vue';
import { buildGrammarLevelPath, buildGrammarPath, type GrammarIndex, type GrammarLevel } from '~/utils/grammar';

/**
 * The grammar index (task 57): one JLPT level at a time, its units in study order, each lesson a card with its
 * meaning. Same look as the vocabulary and kanji lists. The level is in the path (`/grammar/n4`, N5 the bare
 * `/grammar`) so each level is its own page; a level without lessons yet is a 404. The search box filters the level's
 * lessons by pattern, meaning or romaji (`?q=temo`), in the page itself.
 */
const props = defineProps<{ level: GrammarLevel }>();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const { url: siteUrl } = useSiteConfig();
const { formatNumber } = useFormat();

const level = computed(() => props.level);

const { data: index, error } = await useAsyncData(
  () => `grammar-index-${level.value}`,
  () => $fetch<GrammarIndex>('/api/grammar', { query: { level: level.value } }),
  { server: true, lazy: false, watch: [level] },
);
// A backend outage is a 503, so a crawler keeps the page; a level with nothing in it is not a page yet.
if (error.value) throw createError({ statusCode: 503, statusMessage: 'Grammar temporarily unavailable' });
if (!index.value?.levels.some((item) => item.level === level.value && item.points > 0)) {
  throw createError({ statusCode: 404, statusMessage: 'Grammar level not found' });
}

/** Only the levels that have lessons yet. */
const levels = computed(() => (index.value?.levels ?? []).filter((item) => item.points > 0));
const query = computed(() => learnQuery(route.query.q));
const setQuery = (value: string) => {
  const { q: _q, ...rest } = route.query;
  void router.replace({ query: value ? { ...rest, q: value } : rest });
};

/** The level's units, each with only the lessons that match the search, and none left empty. */
const units = computed(() =>
  (index.value?.units ?? [])
    .map((unit) => ({
      ...unit,
      points: query.value
        ? unit.points.filter(
            (point) =>
              learnMatchScore(query.value, {
                names: [point.pattern, point.slug, point.slug.replace(/-/g, ' ')],
                meanings: [point.meaning],
              }) !== null,
          )
        : unit.points,
    }))
    .filter((unit) => unit.points.length > 0),
);

const levelPath = (id: GrammarLevel) => localePath(buildGrammarLevelPath(id));

const levelItems = computed<LevelRowItem[]>(() =>
  levels.value.map((item) => ({
    id: item.level.toLowerCase(),
    label: item.level,
    count: formatNumber(item.points),
    to: levelPath(item.level),
  })),
);

const levelUrl = computed(() => levelPath(level.value));
const lessonCount = computed(() => levels.value.find((item) => item.level === level.value)?.points ?? 0);
const title = computed(() => t('seo.grammar.title', { level: level.value }));
const description = computed(() =>
  t('seo.grammar.description', { level: level.value, count: formatNumber(lessonCount.value) }),
);
useSeoMeta({
  title: () => title.value,
  description: () => description.value,
  ogTitle: () => title.value,
  ogDescription: () => description.value,
});
// The level's lessons as a list, so search engines see every lesson the page links to.
useSchemaOrg(
  computed(() => [
    defineWebPage({
      '@type': 'CollectionPage',
      mainEntity: {
        '@type': 'ItemList',
        itemListElement: (index.value?.units ?? [])
          .flatMap((unit) => unit.points)
          .map((point, at) => ({
            '@type': 'ListItem',
            position: at + 1,
            name: `${point.pattern}: ${point.meaning}`,
            url: new URL(localePath(buildGrammarPath(point.name), 'en'), siteUrl).href,
          })),
      },
    }),
    defineBreadcrumb({
      itemListElement: [
        { name: t('navbar.buttons.home'), item: localePath('/') },
        { name: t('navbar.menu.learn'), item: localePath('/learn') },
        { name: `${t('grammar.title')} ${level.value}`, item: levelUrl.value },
      ],
    }),
  ]),
);
</script>

<template>
  <div class="nd-page-studio grammar-index px-4 md:px-0 pb-16 pt-5 sm:pt-7">
    <header class="grammar-index__head">
      <h1 class="grammar-index__title">{{ t('learn.heading.grammar', { level }) }}</h1>
      <LearnSearchBox :model-value="query" surface="grammar" @update:model-value="setQuery" />
    </header>

    <LearnLevelRow
      :items="levelItems"
      :current="level.toLowerCase()"
      :label="t('grammar.levels')"
      test-id="grammar-level"
    />

    <p v-if="query && units.length === 0" class="grammar-index__empty">{{ t('learn.noResults') }}</p>

    <div class="grammar-index__units nd-level" :data-level="level.toLowerCase()">
      <section v-for="unit in units" :key="unit.number" class="grammar-unit">
        <header class="grammar-unit__head">
          <span class="grammar-unit__badge" :aria-label="t('grammar.unit', { number: unit.number })">{{ unit.number }}</span>
          <h2 class="grammar-unit__title">{{ unit.title }}</h2>
          <span v-if="!query" class="grammar-unit__count">{{ t('grammar.lessons', { count: formatNumber(unit.points.length) }) }}</span>
        </header>
        <ol class="grammar-unit__list">
          <li v-for="point in unit.points" :key="point.slug">
            <NuxtLink :to="localePath(buildGrammarPath(point.name))" class="grammar-point" data-testid="grammar-point">
              <span class="grammar-point__order">{{ point.order }}</span>
              <span class="grammar-point__pattern" lang="ja">{{ point.pattern }}</span>
              <span class="grammar-point__meaning">{{ point.meaning }}</span>
            </NuxtLink>
          </li>
        </ol>
      </section>
    </div>
  </div>
</template>

<style scoped>
.grammar-index__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  margin-bottom: 8px;
}

.grammar-index__empty {
  padding: 32px 0;
  text-align: center;
  color: var(--ink-muted);
}

.grammar-index__title {
  font-size: 32px;
  font-weight: 800;
  color: var(--ink);
}

.grammar-index__units {
  display: flex;
  flex-direction: column;
  gap: 36px;
}

.grammar-unit__head {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}

.grammar-unit__badge {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--level) 16%, transparent);
  color: var(--level);
  font-size: 16px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.grammar-unit__title {
  font-size: 19px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink);
}

.grammar-unit__count {
  font-size: 13px;
  color: var(--ink-faint);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.grammar-unit__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 8px;
}

.grammar-point {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  align-items: baseline;
  column-gap: 10px;
  row-gap: 2px;
  height: 100%;
  padding: 12px 14px 12px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  transition:
    border-color 0.12s ease,
    background-color 0.12s ease;
}

.grammar-point:hover {
  border-color: var(--level);
  background: var(--surface-lift);
}

.grammar-point__order {
  grid-row: 1 / 3;
  align-self: center;
  font-size: 12px;
  color: var(--ink-faint);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.grammar-point__pattern {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ink);
}

.grammar-point__meaning {
  grid-column: 2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--ink-muted);
}

.grammar-point:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

@media (max-width: 640px) {
  .grammar-unit__list {
    grid-template-columns: minmax(0, 1fr);
  }

  .grammar-unit__title {
    font-size: 17px;
  }
}
</style>
