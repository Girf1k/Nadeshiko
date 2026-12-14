<script setup lang="ts">
import { createReusableTemplate } from '@vueuse/core';
import type ProgressPanel from './ProgressPanel.vue';
import type { LevelRowItem } from '~/components/learn/LevelRow.vue';
import { learnQuery } from '#shared/utils/learnSearch';
import { DEFAULT_OG_IMAGE_PATH } from '~/utils/metaTags';
import { buildKanjiIndexPath, buildKanjiPath, KANJI_INDEX_GROUPINGS, type KanjiIndexGrouping } from '~/utils/routes';
import { glossLanguageFor } from '~/utils/wordCard';

/**
 * The kanji index (task 44): every jōyō and JLPT kanji, one group at a time, by JLPT level (N5 first), school grade,
 * Kanji Kentei level or stroke count. Each kanji is a tile leading to its own page, so this is how readers browse kanji by level and how search
 * engines reach the 2,136 kanji pages. The group is in the path (`/kanji/grade/g3`, JLPT N5 the bare `/kanji`), each
 * group a plain link, so every group is its own crawlable page; a group that does not exist is a 404. The search box
 * looks through every kanji (`?q=たべる`), whatever the group.
 */
const props = defineProps<{ by: KanjiIndexGrouping; group: string }>();
interface IndexKanji {
  character: string;
  reading: string | null;
  meaning: string | null;
  jlpt: number | null;
}
type Grouping = KanjiIndexGrouping;
const GROUPINGS = KANJI_INDEX_GROUPINGS;

interface IndexAnswer {
  by: Grouping;
  level: string;
  groups: Array<{ id: string; count: number }>;
  kanji: IndexKanji[];
}

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const account = userStore();
const { openLoginModal } = useLoginModal();
const mounted = ref(false);
onMounted(() => { mounted.value = true; });
// Shared SSR HTML is always the public dictionary. Personal data lives in the lazy panel only.
const requested = computed(() => mounted.value && route.query.view === 'progress');
const progress = computed(() => requested.value && account.isLoggedIn && !!account.userId);
// The Tools entry opens the full progress map. Keep a specific level or search in context.
const overview = ref<boolean>();
const compact = computed(() => progress.value && (overview.value ??
  (props.by === 'jlpt' && props.group === 'n5' && !query.value)));
const panel = ref<InstanceType<typeof ProgressPanel>>();
watch(progress, () => { overview.value = undefined; });

function switchView(personal: boolean) {
  const { view: _view, ...rest } = route.query;
  void router.push({ path: route.path, query: personal ? { ...rest, view: 'progress' } : rest, hash: route.hash });
}

function indexPath(path: string) {
  const localized = localePath(path);
  return requested.value ? { path: localized, query: { view: 'progress' } } : localized;
}

const by = computed(() => props.by);
const level = computed(() => props.group);
const query = computed(() => learnQuery(route.query.q));
const glossLocale = computed(() => glossLanguageFor(locale.value));

/** Searching keeps the grouping and group in the address, so clearing the box goes back to them. */
const setQuery = (value: string) => {
  const { q: _q, ...rest } = route.query;
  void router.replace({ query: value ? { ...rest, q: value } : rest });
};

// On client navigation the full map needs no dictionary tiles. Fetch both in parallel.
const backgroundIndex = route.query.view === 'progress' && account.isLoggedIn && !!account.userId &&
  by.value === 'jlpt' && level.value === 'n5' && !query.value;
const { data, error, refresh } = await useAsyncData(
  () => `kanji-index-${glossLocale.value}-${by.value}-${level.value}-${query.value}`,
  () =>
    $fetch<IndexAnswer>('/api/dictionary/kanji-index', {
      query: {
        locale: glossLocale.value,
        by: by.value,
        level: level.value,
        ...(query.value ? { q: query.value } : {}),
      },
    }),
  { server: true, lazy: backgroundIndex, watch: [by, level, query] },
);
if (error.value && !backgroundIndex) throw createError({ statusCode: 503, statusMessage: 'Dictionary temporarily unavailable' });
// The index answers an unknown group with the grouping's first one: that address is not a page.
if (data.value && (data.value.by !== by.value || data.value.level !== level.value)) {
  throw createError({ statusCode: 404, statusMessage: 'Kanji group not found' });
}

/** The Kanji Kentei level of a group id: `k10` is 10級, `kp2` is 準2級. */
const kankenLabel = (id: string) => `${id.startsWith('kp') ? '準' : ''}${id.replace(/^kp?/, '')}級`;

/** A group's name: N5…N1 and "no JLPT level"; grade 1…6, secondary school, and other kanji; Kanken 10級…1級 and
 *  "no Kanken level"; "5 strokes". */
const groupLabel = (id: string) => {
  if (/^n\d$/.test(id)) return id.toUpperCase();
  if (id === 'knone') return t('kanjiIndex.noKanken');
  if (/^kp?\d+$/.test(id)) return `${t('kanjiIndex.byKanken')} ${kankenLabel(id)}`;
  if (/^s\d+$/.test(id)) return t('kanjiIndex.strokeGroup', { count: Number(id.slice(1)) });
  if (/^g\d$/.test(id)) return t('tokenTooltip.kanjiGrade', { grade: Number(id.slice(1)) });
  if (id === 'secondary') return t('kanjiIndex.secondary');
  if (id === 'none') return t('kanjiIndex.noJlpt');
  return t('tokenTooltip.kanjiOther');
};

/** A group's button: the stroke count alone (its size only in the tooltip), as about thirty buttons share the row;
 *  otherwise its name. */
const groupButton = (id: string) => {
  if (/^s\d+$/.test(id)) return id.slice(1);
  if (/^kp?\d+$/.test(id)) return kankenLabel(id);
  return groupLabel(id);
};

const groupingLabel = (grouping: Grouping) =>
  ({
    jlpt: 'JLPT',
    grade: t('kanjiIndex.byGrade'),
    kanken: t('kanjiIndex.byKanken'),
    strokes: t('kanjiIndex.byStrokes'),
  })[grouping];

const groupPath = (id: string) => indexPath(buildKanjiIndexPath(by.value, id));

/** The group row: stroke pills show the number alone (about thirty share the row), the others their size too. */
const groupItems = computed<LevelRowItem[]>(() =>
  (data.value?.groups ?? []).map((group) => ({
    id: group.id,
    label: groupButton(group.id),
    count: by.value === 'strokes' ? undefined : String(group.count),
    title: `${groupLabel(group.id)} · ${group.count}`,
    to: groupPath(group.id),
  })),
);
const kanjiPath = (character: string) => localePath(buildKanjiPath(character));

const currentLabel = computed(() => (data.value ? groupLabel(data.value.level) : ''));
const pageTitle = computed(() =>
  compact.value
    ? t('myKanji.title')
    : query.value || !currentLabel.value
      ? t('kanjiIndex.title')
      : t('learn.heading.kanji', { group: currentLabel.value }),
);
const selection = computed(() => ({
  label: query.value || currentLabel.value,
  glyphs: data.value?.kanji.map(item => item.character) ?? [],
}));
const tiles = computed(() => {
  const marks = progress.value ? panel.value?.annotations : undefined;
  return (data.value?.kanji ?? []).filter(item => !marks || marks.has(item.character))
    .map(item => ({ ...item, mark: marks?.get(item.character) }));
});
const title = computed(() => t('seo.kanjiIndex.title', { group: currentLabel.value }));
const description = computed(() =>
  t('seo.kanjiIndex.description', { group: currentLabel.value, count: data.value?.kanji.length ?? 0 }),
);

const requestOrigin = useRequestURL().origin;

useSeoMeta({
  title: () => progress.value ? t('myKanji.title') : title.value,
  description: () => description.value,
  ogTitle: () => title.value,
  ogDescription: () => description.value,
  // Each group shares its own image (server/routes/og/kanji-index); the default one until the group is known.
  ogImage: () =>
    data.value
      ? `${requestOrigin}/og/kanji-index/${data.value.by}-${data.value.level}.png`
      : `${requestOrigin}${DEFAULT_OG_IMAGE_PATH}`,
  ogImageWidth: () => (data.value ? 1200 : undefined),
  ogImageHeight: () => (data.value ? 630 : undefined),
  twitterCard: 'summary_large_image',
  twitterTitle: () => title.value,
  twitterDescription: () => description.value,
});
const [DefineBrand, ReuseBrand] = createReusableTemplate();
const [DefineGroupingNav, ReuseGroupingNav] = createReusableTemplate();
const [DefineSearchBox, ReuseSearchBox] = createReusableTemplate();
const [DefineLevelRow, ReuseLevelRow] = createReusableTemplate();
</script>

<template>
  <div class="nd-page-studio kanji-index px-4 md:px-0 pb-16 pt-5 sm:pt-7">
    <DefineBrand>
      <div class="kanji-index__brand">
        <h1 class="kanji-index__title">{{ pageTitle }}</h1>
        <fieldset class="kanji-index__by" :aria-label="t('kanjiIndex.title')">
          <button type="button" class="kanji-index__by-option" :aria-pressed="!requested"
            data-testid="kanji-explore" @click="switchView(false)">{{ t('navbar.menu.explore') }}</button>
          <button type="button" class="kanji-index__by-option" :aria-pressed="requested"
            data-testid="kanji-progress" @click="switchView(true)">{{ t('kanjiIndex.progress') }}</button>
        </fieldset>
      </div>
    </DefineBrand>

    <DefineGroupingNav>
      <!-- How to group them: the ways a learner already counts their kanji. -->
      <nav class="kanji-index__by" :aria-label="$t('kanjiIndex.groupBy')">
        <NuxtLink
          v-for="grouping in GROUPINGS"
          :key="grouping"
          :to="indexPath(buildKanjiIndexPath(grouping))"
          class="kanji-index__by-option"
          :aria-current="by === grouping ? 'page' : undefined"
          :data-testid="`kanji-index-by-${grouping}`"
        >{{ groupingLabel(grouping) }}</NuxtLink>
      </nav>
    </DefineGroupingNav>

    <DefineSearchBox>
      <LearnSearchBox class="kanji-index__search" :model-value="query" surface="kanji" @update:model-value="setQuery" />
    </DefineSearchBox>

    <DefineLevelRow>
      <LearnLevelRow v-if="data"
        :items="groupItems"
        :current="query ? '' : data.level"
        :label="$t('kanjiIndex.groups')"
        test-id="kanji-index-group"
      />
    </DefineLevelRow>

    <header v-if="!progress" class="kanji-index__head">
      <ReuseBrand />
    </header>

    <template v-if="data || progress">
      <div v-if="!progress" class="kanji-index__bar">
        <ReuseGroupingNav />
        <ReuseSearchBox />
      </div>

      <ReuseLevelRow v-if="!progress" />

      <UiCallout v-if="requested && !progress" variant="info" class="mb-4">
        <p class="max-w-prose">{{ t('myKanji.hint') }}</p>
        <template #actions>
          <button type="button" class="nd-btn-accent shrink-0"
            @click="openLoginModal('unknown')">{{ t('kanjiIndex.signIn') }}</button>
        </template>
      </UiCallout>

      <LazyKanjiProgressPanel v-if="progress" ref="panel" :key="account.userId ?? undefined"
        :selection="compact ? undefined : selection" :grouping="by" :class="{ 'mb-4': !compact }">
        <template #selection>
          <ReuseBrand />
        </template>
        <template #layout>
          <button type="button" class="nd-btn" :aria-pressed="compact" data-testid="kanji-overview"
            @click="overview = !compact">
            {{ compact ? t('kanjiIndex.cards') : t('kanjiIndex.allGroups') }}
          </button>
        </template>
        <template v-if="!compact" #filters>
          <ReuseGroupingNav />
        </template>
        <template v-if="!compact" #search>
          <ReuseSearchBox />
        </template>
        <template v-if="!compact" #levels>
          <ReuseLevelRow />
        </template>
      </LazyKanjiProgressPanel>

      <section v-if="!compact && data" class="kanji-index__box">
        <div class="kanji-index__box-head">
          <b class="truncate">{{ query || currentLabel }}</b>
          <template v-if="progress && panel?.summary">
            <span class="ms-auto h-1.5 w-1/4 shrink-0 overflow-hidden rounded-full bg-surface-lift">
              <span class="block h-full rounded-full" :style="{ background: panel.summary.color, width: `${100 * panel.summary.familiar / panel.summary.total}%` }" />
            </span>
            <span class="shrink-0 text-sm tabular-nums">{{ panel.summary.familiar }} / {{ panel.summary.total }}</span>
            <span class="w-12 text-end text-xs text-ink-muted">{{ Math.round(100 * panel.summary.familiar / panel.summary.total) }}%</span>
          </template>
          <span v-else class="ms-auto text-sm tabular-nums text-ink-muted">{{ tiles.length }}</span>
        </div>

        <p v-if="query && data.kanji.length === 0" class="kanji-index__empty">{{ $t('learn.noResults') }}</p>

        <ul v-else class="kanji-index__grid nd-level" :data-level="data.level"
          :style="progress && panel ? { '--scale': panel.tileSize / 40 } : undefined">
          <li v-for="kanji in tiles" :key="kanji.character" class="flex min-w-0 flex-col"
            :style="kanji.mark ? { '--tone': kanji.mark.color } : undefined">

            <NuxtLink
              :to="kanjiPath(kanji.character)"
              class="kanji-index__tile" :data-mastery="kanji.mark?.state"
              :class="{ 'nd-level': query && kanji.jlpt }"
              :data-level="query && kanji.jlpt ? `n${kanji.jlpt}` : undefined"
              data-testid="kanji-index-tile"
            >
              <span v-if="query && kanji.jlpt" class="kanji-index__level">N{{ kanji.jlpt }}</span>
              <span class="kanji-index__kanji" lang="ja">{{ kanji.character }}</span>
              <span v-if="kanji.reading" class="kanji-index__reading" lang="ja">{{ kanji.reading }}</span>
              <span v-if="kanji.meaning" class="kanji-index__meaning">{{ kanji.meaning }}</span>
            </NuxtLink>
            <button v-if="kanji.mark" type="button" class="kanji-index__status"
              :aria-label="`${kanji.character} · ${kanji.mark.label}`" @click="panel?.inspect(kanji.character)">
              {{ kanji.mark.label }}
            </button>
          </li>
        </ul>
      </section>
    </template>
    <template v-if="!compact && !data">
      <button v-if="error" class="nd-btn" type="button" @click="refresh()">{{ t('searchErrors.retry') }}</button>
      <p v-else role="status">{{ t('common.loading') }}</p>
    </template>
  </div>
</template>

<style scoped>
.kanji-index__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 2.375rem;
  margin-bottom: 1.25rem;
}

.kanji-index__brand {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.kanji-index__title {
  font-size: 1.5rem;
  line-height: 2rem;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: var(--ink);
}

.kanji-index__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.kanji-index__search {
  flex: 1 1 14rem;
  width: auto;
  min-width: 10rem;
}

.kanji-index__box {
  border: 1px solid var(--line);
  border-radius: 1rem;
  background: var(--surface);
}

.kanji-index__box-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 1rem;
}

.kanji-index__empty {
  padding: 0 1rem 2rem;
  text-align: center;
  color: var(--ink-muted);
}

.kanji-index__level {
  position: absolute;
  top: 5px;
  right: 7px;
  font-size: 10px;
  font-weight: 700;
  color: var(--level);
}

.kanji-index__by {
  display: inline-flex;
  flex-wrap: wrap;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
}

.kanji-index__by-option {
  padding: 4px 14px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-muted);
  transition: background-color 0.12s ease, color 0.12s ease;
}

.kanji-index__by-option:hover {
  color: var(--ink);
}

.kanji-index__by-option[aria-pressed='true'],
.kanji-index__by-option[aria-current='page'] {
  background: var(--surface-lift);
  color: var(--ink);
}

.kanji-index__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, calc(96px * var(--scale, 1))), 1fr));
  gap: 6px;
  padding: 0 1rem 1rem;
}

.kanji-index__tile {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  flex: 1;
  padding: 10px 6px 8px;
  border: 1px solid transparent;
  border-radius: 0.65rem;
  background: var(--surface-lift);
  text-align: center;
  transition:
    border-color 0.12s ease,
    background-color 0.12s ease,
    outline-color 0.12s ease;
}

.kanji-index__tile[data-mastery] {
  border-radius: 0.65rem 0.65rem 0 0;
  background: color-mix(in srgb, var(--tone) 20%, var(--surface));
  border-color: color-mix(in srgb, var(--tone) 20%, transparent);
}

.kanji-index__tile[data-mastery='unseen'] {
  background: var(--surface-lift);
  border-color: transparent;
}

.kanji-index__status {
  padding: 5px 4px;
  border-radius: 0 0 0.65rem 0.65rem;
  background: color-mix(in srgb, var(--tone) 24%, var(--surface));
  color: var(--ink);
  font-size: 11px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.kanji-index__status:hover {
  text-decoration: underline;
}

.kanji-index__tile:hover {
  outline: 2px solid var(--level);
  outline-offset: 1px;
}

.kanji-index__tile[data-mastery]:hover {
  outline-color: var(--tone);
}

.kanji-index__tile:focus-visible,
.kanji-index__by-option:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

.kanji-index__kanji {
  font-size: calc(30px * var(--scale, 1));
  line-height: 1.2;
  color: var(--ink);
}

.kanji-index__reading {
  font-size: 11px;
  color: var(--ink-muted);
}

.kanji-index__meaning {
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--ink-faint);
}

@media (max-width: 640px) {
  .kanji-index__by { border-radius: 18px; }
  .kanji-index__by-option { padding: 5px 10px; }
  .kanji-index__grid {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, calc(82px * var(--scale, 1))), 1fr));
    gap: 5px;
    padding: 0 0.65rem 0.65rem;
  }

  .kanji-index__kanji {
    font-size: calc(26px * var(--scale, 1));
  }
}
</style>
