<script setup lang="ts">
import { mdiVolumeHigh, mdiTranslate, mdiEyeOff, mdiEye, mdiClose, mdiThumbUpOutline, mdiArrowRight } from '@mdi/js';

import { SEARCH_FAILURE_MESSAGES, type SearchFailure } from '~/utils/searchFailure';
import { usePlayerStore } from '~/stores/player';
import type { AnnotatedSegment, SearchResult, SearchResponse } from '~/types/search';
import type { UserReportTarget } from '@brigadasos/nadeshiko-sdk';
import {
  buildMediaSearchPath,
  buildSentencePath,
  buildWordSearchPath,
  decodeSearchQuery,
  mediaBrowsePath,
  searchScopeQuery,
} from '~/utils/routes';
import { escapeCorpusText, segmentTextHtml } from '~/utils/safeHighlight';
import { episodeLabel } from '~/utils/media';

type Props = {
  searchData: SearchResponse | null;
  isLoading: boolean;
  failure?: SearchFailure | null;
  highlightedPosition?: number | null;
  collectionId?: string | null;
  hideContextButton?: boolean;
  hideActions?: boolean;
  /** Embedded selection lists delegate keyboard shortcuts and playback to their parent. */
  selectedSegmentId?: string;
};

const { scrollBehavior } = useMotionPreference();

const props = defineProps<Props>();
const emit = defineEmits<{
  preview: [result: SearchResult];
  select: [index: number, result: SearchResult];
  'remove-from-collection': [segmentPublicId: string];
}>();

const confirmingRemoveId = ref<string | null>(null);

const confirmRemove = (publicId: string) => {
  confirmingRemoveId.value = publicId;
};

const cancelRemove = () => {
  confirmingRemoveId.value = null;
};

const executeRemove = (publicId: string) => {
  confirmingRemoveId.value = null;
  emit('remove-from-collection', publicId);
};
const picking = computed(() => props.selectedSegmentId != null);
const resultList = computed(() => props.searchData?.results ?? []);

const playerStore = usePlayerStore();
const { isPlaying, currentResult } = storeToRefs(playerStore);
const { mediaName } = useMediaName();
// Only to mark them. A hidden title reaches this list one of two ways -- the
// reader lifted their filters from the notice above it, or opened the title
// directly and chose "Show anyway" -- and in both cases the row is indis-
// tinguishable from the rest, which makes the filters look like they lapsed.
const { isMediaHidden } = useHiddenMedia();
const { shouldBlur } = useContentRating();
const { modeFor } = useTranslationVisibility();
const { languages: translationLanguages } = useTranslationLanguages();

const { isAnyModalOpen } = useModalState();

const containerRef = ref<HTMLElement | null>(null);
const selectedResult = ref<SearchResult | null>(null);
const searchNoteResult = ref<SearchResult | null>(null);
const segmentToEdit = ref<SearchResult | null>(null);

const focusedIndex = ref<number | null>(null);

if (props.highlightedPosition != null) {
  watch(
    resultList,
    (list) => {
      if (props.highlightedPosition == null) return;
      const idx = list.findIndex((r) => r.segment.position === props.highlightedPosition);
      if (idx !== -1) focusedIndex.value = idx;
    },
    { immediate: true },
  );
}

// Cards use the segment's publicId as their DOM id, and the context modal
// renders a second copy of cards already on the page behind it. `getElementById`
// would return whichever comes first in the document — the page's copy — so card
// lookups stay scoped to this container's own cards.
const findCard = (publicId: string): HTMLElement | null =>
  containerRef.value?.querySelector<HTMLElement>(`[id="${CSS.escape(publicId)}"]`) ?? null;

const scrollFocusedIntoView = () => {
  const result = resultList.value[focusedIndex.value ?? -1];
  if (result) {
    findCard(result.segment.publicId)?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  }
};

const handleKeydown = (event: KeyboardEvent) => {
  if (picking.value) return;
  const target = event.target as HTMLElement;
  if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
    return;
  }

  if (event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }

  // Cards rendered inside a modal (e.g. the context modal) keep their
  // shortcuts; cards on the page behind an open modal do not.
  const insideModal = !!containerRef.value?.closest('.nd-modal');
  if (!insideModal && isAnyModalOpen.value) return;

  if (event.code === 'KeyS' && event.shiftKey) {
    event.preventDefault();
    const input = document.getElementById('sentence-search-input');
    if (input) {
      input.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
      input.focus();
    }
    return;
  }

  const len = resultList.value.length;
  if (len === 0) return;

  switch (event.code) {
    case 'ArrowDown':
      event.preventDefault();
      if (focusedIndex.value === null) {
        focusedIndex.value = 0;
      } else if (focusedIndex.value < len - 1) {
        focusedIndex.value++;
      }
      scrollFocusedIntoView();
      break;

    case 'ArrowUp':
      event.preventDefault();
      if (focusedIndex.value === null) {
        focusedIndex.value = 0;
      } else if (focusedIndex.value > 0) {
        focusedIndex.value--;
      }
      scrollFocusedIntoView();
      break;

    case 'Enter':
      if (focusedIndex.value !== null) {
        event.preventDefault();
        playerStore.setPlaylist(resultList.value, focusedIndex.value);
      }
      break;

    case 'KeyA':
      if (focusedIndex.value !== null) {
        event.preventDefault();
        const result = resultList.value[focusedIndex.value];
        if (result) openAnkiModal(result);
      }
      break;

    case 'KeyC':
      if (focusedIndex.value !== null) {
        event.preventDefault();
        const result = resultList.value[focusedIndex.value];
        if (result) openModal(result);
      }
      break;
  }
};

// Sync focused index when player changes track (via Arrow Left/Right)
watch(currentResult, (result) => {
  if (result) {
    const idx = resultList.value.findIndex((r) => r.segment.publicId === result.segment.publicId);
    if (idx !== -1) {
      focusedIndex.value = idx;
    }
  }
});

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
});
const reportTarget = ref<{
  target: UserReportTarget;
  segment: SearchResult;
  mediaName?: string;
} | null>(null);
const showQuickActionModal = ref(false);

const revealedContent = defineModel<Set<string>>('revealedContent', { default: () => new Set<string>() });
function toggleContent(id: string) {
  const next = new Set(revealedContent.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  revealedContent.value = next;
}

const revealedTranslations = reactive(new Set<string>());

const isTranslationRevealed = (publicId: string, lang: string) => revealedTranslations.has(`${publicId}-${lang}`);

const toggleTranslationReveal = (publicId: string, lang: string) => {
  const key = `${publicId}-${lang}`;
  if (revealedTranslations.has(key)) {
    revealedTranslations.delete(key);
  } else {
    revealedTranslations.add(key);
  }
};

type OrderedSegmentLang = 'textEn' | 'textEs';

const segmentLanguageLabel: Record<OrderedSegmentLang, 'EN' | 'ES'> = {
  textEn: 'EN',
  textEs: 'ES',
};

// The account setting decides the normal display order. Search visibility still
// decides which of those rows are rendered on this surface.
const orderedSegmentLangs = computed<OrderedSegmentLang[]>(() => {
  return translationLanguages.value.map((language) => (language === 'EN' ? 'textEn' : 'textEs'));
});

const segmentLangRows = computed(() =>
  orderedSegmentLangs.value
    .map((lang) => {
      const mode = modeFor(segmentLanguageLabel[lang]);
      return {
        lang,
        mode,
        isSpoiler: mode === 'spoiler',
      };
    })
    .filter((row) => row.mode !== 'hidden'),
);

const { revertActiveConcatenation, concatenatedResult, isConcatenated, isConcatenating, loadNextSegment } =
  useSegmentConcatenation();

const openModal = (content: SearchResult) => {
  selectedResult.value = content;
};

const openAnkiModal = (result: SearchResult) => {
  searchNoteResult.value = result;
};

const openEditModal = (result: SearchResult) => {
  // Revert before seeding the editor: expanded neighboring text/tokens must not be saved as this segment.
  if (isConcatenated(result)) revertActiveConcatenation();

  segmentToEdit.value = result;
};

const openReportModal = (result: SearchResult, type: 'SEGMENT' | 'MEDIA' = 'SEGMENT') => {
  reportTarget.value = {
    target:
      type === 'SEGMENT'
        ? {
            type: 'SEGMENT',
            mediaPublicId: result.media.publicId,
            segmentPublicId: result.segment.publicId,
          }
        : { type: 'MEDIA', mediaPublicId: result.media.publicId },
    segment: result,
    mediaName: mediaName(result.media),
  };
};

const onEditSuccess = (updated: SearchResult) => {
  const list = resultList.value;
  const idx = list.findIndex((r) => r.segment.publicId === updated.segment.publicId);
  if (idx === -1) return;

  const item = list[idx];
  if (!item) return;

  // No collapse needed here: `openEditModal` already did it, so the card this
  // lands on is plain and `updated.segment` describes the one sentence.
  item.segment = { ...updated.segment };
};

// An expanded card that a new search scrolls off the list can no longer be
// reverted from the UI, so its concatenated audio blob would never be released.
// Appends (infinite scroll) keep the card, and with it the expansion.
watch(resultList, (list) => {
  const expanded = concatenatedResult.value;
  if (expanded && !list.includes(expanded)) revertActiveConcatenation();
  // The player holds the list it was handed on the click; an appended page has to reach it, or
  // playing on past the first page stops dead at its end.
  if (!picking.value) playerStore.syncPlaylist(list);
});

const localePath = useLocalePath();
const router = useRouter();
const route = useRoute();

/**
 * A word picked out of a sentence, searched for. Keeps the scope the reader is
 * already in -- see `searchScopeQuery`; typing the same word in the box has
 * always kept it, and the two have to agree.
 */
const handleTokenSearch = (query: string, options?: { contains?: boolean }) => {
  router.push({
    path: localePath(buildWordSearchPath(query)),
    query: { ...searchScopeQuery(route.query), ...(options?.contains ? { match: 'contains' } : {}) },
  });
};

/**
 * The search the card was found by, when there is one. Only `/search/:query`
 * has the param -- the same card on `/sentence/:id` or inside a collection has
 * no query behind it, so those keep linking to the plain media browse.
 */
const currentSearchQuery = computed(() => (route.params.query ? decodeSearchQuery(String(route.params.query)) : null));

// Carries the query along, the way the sidebar's media filter always has:
// narrowing to a title from a result list is a narrower search, not a new one.
//
// With no query behind the card there is nothing to narrow, so the link is a
// plain browse and belongs on the title's own `/media/<slug>` URL rather than on
// the filter form that now 301s to it.
const mediaFilterLink = (media: SearchResult['media'], episodeNumber?: number) =>
  localePath(
    currentSearchQuery.value
      ? buildMediaSearchPath(media.publicId, episodeNumber, currentSearchQuery.value)
      : mediaBrowsePath(media, episodeNumber),
  );
const sentenceLink = (segmentPublicId: string) => localePath(buildSentencePath(segmentPublicId));

const ytPlayer = useYoutubeSegmentPlayer();
const playingVideoId = ytPlayer.activeSegmentId;

const isYoutubeSegment = (result: SearchResult) =>
  result.media.category === 'YOUTUBE' && !!result.segment.externalVideoId;

// Pre-warm the single YouTube player as soon as any YouTube segment is on
// screen, so the first tap-to-play can run inside the user-gesture window
// (required for iOS autoplay with sound).
watch(
  resultList,
  (list) => {
    if (!import.meta.client) return;
    const firstYoutube = list?.find(isYoutubeSegment);
    if (firstYoutube) ytPlayer.preload(firstYoutube.segment.externalVideoId ?? undefined);
  },
  { immediate: true },
);

const zoomedImageUrl = ref<string | null>(null);

const onImageClick = (result: SearchResult) => {
  if (picking.value) return;
  const { segment } = result;
  if (shouldBlur(segment.contentRating) && !revealedContent.value.has(segment.publicId)) return;
  zoomedImageUrl.value = segment.urls.imageUrl;
};

/** In the picker, expanding a sentence means the reader wants that one: select it too. */
const onConcat = (index: number, result: SearchResult, direction: Parameters<typeof loadNextSegment>[1]) => {
  if (picking.value && !props.isLoading && !isConcatenating.value) emit('select', index, result);
  void loadNextSegment(result, direction, props.isLoading);
};

const onCardClick = (event: MouseEvent, index: number, result: SearchResult) => {
  if (!picking.value) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('a, button, [role="button"], input, summary, .token-tooltip')) return;
  if (window.getSelection()?.toString()) return;
  emit('select', index, result);
};

watch(playingVideoId, (id) => {
  if (!id || !import.meta.client) return;
  nextTick(() => {
    findCard(id)?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
  });
});
</script>
<template>
  <div ref="containerRef" v-if="(searchData?.results?.length ?? 0) > 0 && searchData">

    <SearchModalContext v-if="!hideContextButton" :sentence="selectedResult" @close="selectedResult = null" />

    <CommonBaseModal
      data-testid="image-zoom-overlay"
      :open="!!zoomedImageUrl"
      z-index-class="z-100"
      overlay-class="items-center justify-center bg-fixed-black/80"
      panel-class="flex items-center justify-center max-w-[90%] max-h-[90%]"
      :label="$t('searchpage.main.labels.zoomedImage')"
      @close="zoomedImageUrl = null"
    >
      <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: Escape and the backdrop close it too -->
      <img
        v-if="zoomedImageUrl"
        data-testid="zoomed-image"
        :src="zoomedImageUrl"
        alt=""
        class="max-w-full max-h-full object-contain cursor-zoom-out"
        @click="zoomedImageUrl = null"
      />
    </CommonBaseModal>

    <SearchModalAnkiNotes :sentence="searchNoteResult"
      :onClick="(result: SearchResult, id: number) => ankiStore().addSentenceToAnki(result, id)"
      @close="searchNoteResult = null" />

    <SearchModalAddQuickAction :open="showQuickActionModal" @close="showQuickActionModal = false" />

    <SearchModalSegmentEdit :segment="segmentToEdit" @update:success="onEditSuccess"
      @close="segmentToEdit = null" />

    <SearchModalReport
      :target="reportTarget?.target ?? null"
      :segment="reportTarget?.segment ?? null"
      :mediaName="reportTarget?.mediaName"
      @close="reportTarget = null"
    />

    <div class="flex flex-col" :class="picking ? 'segment-picker gap-2' : 'gap-4'">
    <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: card click is a pointer shortcut; the #choice button is the keyboard path -->
    <div v-for="(result, index) in resultList" :key="result.segment.publicId"
      :id="result.segment.publicId"
      data-testid="segment-card"
      :data-focused="focusedIndex === index ? 'true' : 'false'"
      class="items-stretch b-2 min-[650px]:rounded-lg group transition-colors flex relative yomitan-ignore"
      :data-selected="picking ? selectedSegmentId === result.segment.publicId : undefined"
      @click="onCardClick($event, index, result)"
      :class="picking ? 'segment-choice nd-row-hover cursor-pointer rounded-lg flex-col min-[650px]:flex-row min-[650px]:gap-3 min-[650px]:p-2' : ['flex-col min-[650px]:flex-row', {
        'nd-row-active': currentResult && result.segment.publicId === currentResult.segment.publicId,
        'nd-row-highlight': highlightedPosition != null && result.segment.position === highlightedPosition
          && !(currentResult && result.segment.publicId === currentResult.segment.publicId),
        'nd-row-focus': focusedIndex === index
          && !(currentResult && result.segment.publicId === currentResult.segment.publicId),
        'nd-row-hover': focusedIndex !== index
          && !(currentResult && result.segment.publicId === currentResult.segment.publicId),
      }]">
      <!-- In the picker (card-health "Replace example") the screenshot is a small thumbnail from 650px so several candidates
           fit; below that the card stacks like on /search. -->
      <div class="segment-visual shrink-0 flex justify-center relative overflow-hidden"
        :class="picking ? 'w-auto aspect-video min-[650px]:w-36 min-[650px]:self-start' : 'w-auto min-[650px]:w-2/5 min-[900px]:w-[25rem] aspect-video min-[650px]:aspect-auto min-[650px]:h-[var(--segment-card-height)] min-w-[200px]'">
        <!-- YouTube: the host is always present so the IFrame API can mount its
             iframe synchronously inside the tap (required for iOS autoplay).
             Empty Vue-managed wrapper; the API mounts its iframe into a JS-created
             child (so Vue never diffs/removes the player). The screenshot sits on
             top until this segment is actually playing. -->
        <div
          v-if="result.segment.externalVideoId"
          :id="ytPlayer.hostId(result.segment.publicId)"
          data-testid="segment-youtube-host"
          class="absolute inset-0"
        />
        <!-- biome-ignore lint/a11y/useKeyWithClickEvents: preserve pointer-only screenshot zoom -->
        <img
          v-if="!(playingVideoId === result.segment.publicId && result.segment.externalVideoId)"
          loading="lazy" data-testid="segment-image" :src="result.segment.urls.imageUrl"
          :alt="mediaName(result.media) ? $t('mediaMetadata.screenshot', { media: mediaName(result.media) }) : $t('mediaMetadata.screenshotFallback')"
          @click="onImageClick(result)"
          class="absolute inset-0 z-10 w-full h-full object-cover object-center filter transition-transform duration-200 ease-out text-transparent"
          :class="shouldBlur(result.segment.contentRating) && !revealedContent.has(result.segment.publicId) ? 'blur-[20px] scale-110' : 'hover:brightness-75 cursor-pointer'"
          @error="($event.target as HTMLImageElement).classList.remove('text-transparent')"
          :key="result.segment.urls.imageUrl" />
        <button type="button"
          v-if="shouldBlur(result.segment.contentRating) && playingVideoId !== result.segment.publicId"
          @click="toggleContent(result.segment.publicId)"
          class="absolute top-2 right-2 px-2 py-1 rounded-md bg-fixed-black/50 hover:bg-fixed-black/70 text-fixed-white transition-colors z-10 flex items-center gap-1.5 text-xs">
          <UiBaseIcon
            :path="revealedContent.has(result.segment.publicId) ? mdiEye : mdiEyeOff"
            w="w-3.5" h="h-3.5" size="14" />
          <span :class="{ 'sr-only': picking }">{{ revealedContent.has(result.segment.publicId) ? $t('segment.contentRatingHide') : $t('segment.contentRatingShow') }}</span>
        </button>
      </div>

      <div v-if="collectionId" class="absolute top-2 right-2 z-10">
        <button type="button"
          v-if="confirmingRemoveId !== result.segment.publicId"
          data-testid="remove-from-collection"
          @click.stop="confirmRemove(result.segment.publicId)"
          class="opacity-0 group-hover:opacity-100 transition-opacity p-2 aspect-square flex items-center justify-center rounded-md bg-surface hover:bg-button-accent-main text-white/70 hover:text-on-accent"
          :title="$t('accountSettings.collections.removeFromCollection')"
        >
          <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" size="20" />
        </button>
        <div v-else class="flex items-center gap-2 bg-surface rounded-md px-3 py-2">
          <span class="text-sm text-ink">{{ $t('accountSettings.collections.confirmRemove') }}</span>
          <button type="button"
            data-testid="remove-from-collection-confirm"
            @click.stop="executeRemove(result.segment.publicId)"
            class="px-3 py-1.5 rounded text-sm bg-button-accent-main hover:bg-button-accent-hover text-on-accent font-medium"
          >{{ $t('accountSettings.collections.yes') }}</button>
          <button type="button"
            @click.stop="cancelRemove()"
            class="px-3 py-1.5 rounded text-sm bg-neutral-600 hover:bg-neutral-500 text-white font-medium"
          >{{ $t('accountSettings.collections.no') }}</button>
        </div>
      </div>

      <div class="segment-body w-full min-w-0 rounded-e-lg text-ink flex flex-col"
        :class="picking ? 'justify-center px-3 py-2 min-[650px]:p-0 min-[650px]:pe-8' : ['py-3 px-4', segmentLangRows.length > 0 ? 'sm:py-2' : 'sm:pt-5 sm:pb-3']"
      >
        <div class="segment-details flex flex-col">
          <div class="segment-line flex items-center justify-between py-1">
            <!-- Audio button (plays the inline YouTube embed for YouTube segments) -->
            <button type="button" data-testid="audio-play-button" :aria-label="$t('segment.playAudio')" :disabled="picking && shouldBlur(result.segment.contentRating) && !revealedContent.has(result.segment.publicId)"
              @click="picking ? emit('preview', result) : playerStore.setPlaylist(resultList, index)"
              class="py-2 px-2 mr-0.5 inline-flex items-center gap-x-2 text-sm font-semibold rounded-lg border border-hairline bg-gray-100 text-ink-muted hover:bg-gray-200 disabled:opacity-50 disabled:pointer-events-none dark:bg-button-primary-main dark:hover:bg-button-primary-hover hover:text-ink">
              <UiBaseIcon v-if="!((isPlaying && currentResult && currentResult.segment.publicId === result.segment.publicId) || playingVideoId === result.segment.publicId)" w="w-5" h="h-5" size="24"
                class="" :path="mdiVolumeHigh" />
              <span v-else
                class="animate-spin inline-block size-5 border-[3px] border-current border-t-transparent text-ink rounded-full"
                role="status" :aria-label="$t('segment.loading')"></span>
            </button>

            <div class="flex min-w-0 flex-1 relative items-start justify-start my-auto gap-2">
              <h3 lang="ja" data-testid="segment-japanese-text" :class="picking ? 'text-lg' : 'text-xl xxl:text-lg'" class="nd-sentence-ja ml-2 leading-snug">
                <slot name="japanese" :result="result" :index="index">
                  <SearchSegmentTokenText
                    v-if="result.segment.textJa.tokens"
                    :tokens="result.segment.textJa.tokens"
                    :playing="(isPlaying && currentResult?.segment.publicId === result.segment.publicId) || playingVideoId === result.segment.publicId"
                    :highlight="result.segment.textJa.highlight"
                    :result="result"
                    class="leading-snug"
                    @token-click="handleTokenSearch"
                  />
                  <span v-else class="leading-snug" v-html="segmentTextHtml(result.segment.textJa)"></span>
                </slot>
                <CommonYomitanStop />
              </h3>
              <span v-if="result.segment.contentRating?.toUpperCase() === 'QUESTIONABLE'"
                class="relative inline-flex group/nsfw items-center justify-center rounded-lg border border-orange-700/50 bg-orange-100 px-2.5 py-1.5 font-semibold leading-none text-orange-800 dark:bg-orange-900/40 dark:text-orange-300 whitespace-nowrap shrink-0 self-center yomitan-ignore">
                <span class="text-xs">{{ $t('segment.nsfwTag') }}</span>
                <span
                  class="pointer-events-none absolute left-1/2 bottom-full mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-surface border border-hairline px-3 py-1.5 text-sm font-medium text-ink shadow-lg opacity-0 invisible transition-opacity duration-150 z-20 group-hover/nsfw:opacity-100 group-hover/nsfw:visible"
                  role="tooltip">
                  {{ $t('segment.contentRatingDescription.SENSITIVE') }}
                  <span class="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-neutral-800"></span>
                </span>
              </span>
              <span v-else-if="result.segment.contentRating?.toUpperCase() === 'EXPLICIT'"
                class="relative inline-flex group/nsfw items-center justify-center rounded-lg border border-red-700/50 bg-red-100 px-2.5 py-1.5 font-semibold leading-none text-red-800 dark:bg-red-900/40 dark:text-red-300 whitespace-nowrap shrink-0 self-center yomitan-ignore">
                <span class="text-xs">{{ $t('segment.nsfwTag') }}</span>
                <span
                  class="pointer-events-none absolute left-1/2 bottom-full mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-surface border border-hairline px-3 py-1.5 text-sm font-medium text-ink shadow-lg opacity-0 invisible transition-opacity duration-150 z-20 group-hover/nsfw:opacity-100 group-hover/nsfw:visible"
                  role="tooltip">
                  {{ $t('segment.contentRatingDescription.SENSITIVE') }}
                  <span class="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-neutral-800"></span>
                </span>
              </span>
            </div>
          </div>
          <div v-if="segmentLangRows.length > 0" class="segment-translations mt-1 flex-1 flex items-center" :class="picking ? 'pb-0.5' : 'pb-2'">
            <ul class="m-0 w-full list-none text-ink-muted space-y-1.5">
              <li :data-testid="`translation-row-${segmentLanguageLabel[row.lang]}`"
                class="flex items-center gap-2 transition-opacity duration-200"
                :class="picking ? 'text-sm' : 'text-base xxl:text-lg xxm:text-2xl'"
                v-for="row in segmentLangRows"
                :key="row.lang">
                <span
                  :data-testid="`translation-badge-${segmentLanguageLabel[row.lang]}`"
                  class="inline-flex w-9 items-center justify-center py-1.5 text-xs font-semibold leading-none transition-colors duration-200"
                  :class="row.isSpoiler ? 'text-ink-faint opacity-70' : 'text-ink-faint'">
                  {{ segmentLanguageLabel[row.lang] }}
                </span>
                <div data-testid="translation-text" class="segment-translation min-w-0 flex-1">
                  <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: spoiler reveal; screen readers already read the text -->
                  <span class="group/translation"
                    :class="row.isSpoiler && !isTranslationRevealed(result.segment.publicId, row.lang) ? 'cursor-pointer' : ''"
                    @click="row.isSpoiler && toggleTranslationReveal(result.segment.publicId, row.lang)">
                  <span data-testid="translation-content" class="inline rounded-sm px-1 py-1 leading-snug transition-colors duration-200"
                    :class="row.isSpoiler && !isTranslationRevealed(result.segment.publicId, row.lang)
                      ? 'nd-translation-spoiler bg-neutral-700/85 text-transparent [@media(hover:hover)]:group-hover/translation:bg-transparent [@media(hover:hover)]:group-hover/translation:text-gray-400'
                      : 'bg-transparent text-ink-muted'"
                    v-html="row.isSpoiler
                      ? escapeCorpusText(result.segment[row.lang].content)
                      : segmentTextHtml(result.segment[row.lang])
                    "></span>
                  <div v-if="result.segment[row.lang].isMachineTranslated" class="relative inline-flex group/mt-tooltip align-middle ml-2"
                    :class="row.isSpoiler && !isTranslationRevealed(result.segment.publicId, row.lang)
                      ? 'opacity-40 transition-opacity duration-200 [@media(hover:hover)]:group-hover/translation:opacity-100'
                      : 'opacity-100'">
                    <UiBaseIcon display="inline-block" vertical-align="top" :path="mdiTranslate" fill="#DDDF" w="w-4"
                      h="h-4" size="19" />
                    <span
                      class="pointer-events-none absolute left-1/2 bottom-full mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-surface border border-hairline px-3 py-1.5 text-sm font-medium text-ink shadow-lg opacity-0 invisible transition-opacity duration-150 z-20 group-hover/mt-tooltip:opacity-100 group-hover/mt-tooltip:visible"
                      role="tooltip">
                      {{ $t('searchpage.main.labels.mtTooltip') }}
                      <span class="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-neutral-800"></span>
                    </span>
                  </div>
                  </span>
                </div>
              </li>
            </ul>
          </div>

          <!-- Picker: media info and the actions share one row, actions at the end. -->
          <div class="segment-extras" :class="{ 'flex flex-wrap items-center gap-x-3': picking }">
            <div v-if="!hideActions || picking" class="segment-tools" :class="picking ? 'order-last ms-auto flex flex-wrap items-center' : 'pt-2 pb-2'">
              <SearchSegmentActionsContainer v-if="!hideActions" :content="result" :picking="picking" :hide-context-button="hideContextButton" :is-expanding="isConcatenating" :is-expanded="isConcatenated(result)" @open-context-modal="openModal"
                @open-anki-modal="openAnkiModal(result)" @open-quick-action-modal="showQuickActionModal = true" @open-edit-modal="openEditModal" @open-report-modal="openReportModal" @concat-sentence="(s, dir) => onConcat(index, s, dir)" @revert-concat="() => revertActiveConcatenation()" />
              <slot v-if="picking" name="choice" :result="result" :index="index" />
            </div>

            <div v-if="picking && $slots.reasons" class="flex flex-wrap items-center gap-1 empty:hidden">
              <slot name="reasons" :result="result" :index="index" />
            </div>
            <div class="justify-left" :class="{ 'min-w-[9rem] flex-1': picking }">
              <p data-testid="segment-media-info" class="segment-media-info text-ink-faint font-medium mt-0 mb-0"
                :class="picking ? 'truncate text-xs' : 'text-sm xxl:text-base xxm:text-2xl'">
                <NuxtLink
                  data-testid="segment-media-name"
                  :to="mediaFilterLink(result.media)"
                  class="select-text hover:text-ink hover:underline transition-colors cursor-pointer"
                  lang="ja">
                  {{ mediaName(result.media) }}
                </NuxtLink>
                <span
                  v-if="isMediaHidden(result.media.publicId)"
                  data-testid="segment-hidden-badge"
                  :title="$t('searchpage.main.labels.hiddenMediaBadgeTitle')"
                  class="ml-2 inline-flex items-center gap-1 align-middle rounded px-1.5 py-0.5 bg-white/5 text-ink-faint text-xs font-medium">
                  <UiBaseIcon :path="mdiEyeOff" size="12" />
                  {{ $t('searchpage.main.labels.hiddenMediaBadge') }}
                </span>
                <!-- A YouTube video is named by its title (cut to one line here; the
                     full title is the tooltip), plus a link out to the source video
                     at the segment's timestamp. -->
                <template v-if="result.media.category === 'YOUTUBE'">
                  &bull;
                  <NuxtLink
                    data-testid="segment-episode-link"
                    :title="episodeLabel($t, result.media, result.segment.episode, result.segment.episodeTitle)"
                    :to="mediaFilterLink(result.media, result.segment.episode)"
                    lang="ja"
                    class="inline-block max-w-[min(28rem,55vw)] truncate align-bottom select-text hover:text-ink hover:underline transition-colors cursor-pointer">
                    {{ episodeLabel($t, result.media, result.segment.episode, result.segment.episodeTitle) }}
                  </NuxtLink>
                  <span v-if="result.segment.externalVideoId"> &bull; </span>
                  <a
                    v-if="result.segment.externalVideoId"
                    data-testid="segment-youtube-link"
                    :href="youtubeWatchUrl(result.segment.externalVideoId, result.segment.startTimeMs)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="select-text hover:text-ink hover:underline transition-colors cursor-pointer">
                    YouTube
                  </a>
                </template>
                <template v-else>
                  &bull;
                  <NuxtLink
                    v-if="result.media.airingFormat === 'MOVIE'"
                    :to="mediaFilterLink(result.media)"
                    class="select-text hover:text-ink hover:underline transition-colors cursor-pointer">
                    {{ $t('searchpage.main.labels.movie') }}
                  </NuxtLink>
                  <NuxtLink
                    v-else
                    data-testid="segment-episode-link"
                    :title="episodeLabel($t, result.media, result.segment.episode, result.segment.episodeTitle)"
                    :to="mediaFilterLink(result.media, result.segment.episode)"
                    class="select-text hover:text-ink hover:underline transition-colors cursor-pointer">
                    {{ episodeLabel($t, result.media, result.segment.episode, result.segment.episodeTitle) }}
                  </NuxtLink>
                </template>
                &bull;
                <NuxtLink
                  data-testid="segment-time-link"
                  :to="sentenceLink(result.segment.publicId)"
                  class="select-text hover:text-ink hover:underline transition-colors cursor-pointer">
                  {{ formatMs(result.segment.startTimeMs) }}
                </NuxtLink>
                <slot name="media-extra" :result="result" :index="index" />
              </p>
            </div>
          </div>
          <slot v-if="picking && selectedSegmentId === result.segment.publicId" name="selected" :result="result" :index="index" />
        </div>
      </div>
    </div>
    </div>

    <div v-if="isLoading" class="text-center">
      <div
        class="animate-spin inline-block size-6 my-5 border-[3px] border-current border-t-transparent text-ink rounded-full"
        role="status" :aria-label="$t('segment.loading')">
        <span class="sr-only">{{ $t('segment.loading') }}</span>
      </div>
    </div>
  </div>
  <div v-else-if="!failure && ((isLoading && (searchData?.results?.length ?? 0) === 0) || !searchData)" class="w-full">
    <div v-for="i in 10" :key="i"
      class="hover:bg-neutral-800/20 mb-11 animate-pulse items-stretch b-2 rounded-lg group flex flex-col min-[650px]:flex-row py-2">
      <div class="shrink-0 w-auto min-[650px]:w-2/5 min-[900px]:w-[26em]">
        <div class="aspect-video min-[650px]:aspect-auto min-[650px]:h-[var(--segment-card-height)] w-full max-w-2xl min-[650px]:max-w-none mx-auto bg-surface-lift"></div>
      </div>

      <div class="w-full py-3 sm:py-2 px-4 rounded-e-md flex flex-col justify-between">
        <div class="flex items-center space-x-2 py-1">
          <div class="h-6 bg-surface-lift rounded-full w-5/6"></div>
        </div>

        <div class="mt-4 space-y-4">
          <div class="h-4 bg-surface-lift rounded-full w-3/4"></div>
          <div class="h-4 bg-surface-lift rounded-full w-3/4"></div>
        </div>

        <div class="flex space-x-2 mt-4">
          <div class="w-24 h-8 bg-surface-lift rounded-md"></div>
          <div class="w-24 h-8 bg-surface-lift rounded-md"></div>
          <div class="w-24 h-8 bg-surface-lift rounded-md"></div>
          <div class="w-24 h-8 bg-surface-lift rounded-md"></div>
        </div>

        <div class="mt-4">
          <div class="h-4 bg-surface-lift rounded-full w-2/4"></div>
        </div>
      </div>
    </div>
  </div>
  <div v-else-if="failure || (!isLoading && (searchData?.results?.length ?? 0) === 0)">
    <section class="w-full py-10" :role="failure ? 'alert' : undefined" :data-testid="failure ? 'search-failure-notice' : undefined">
      <div class="container flex items-center px-4 mx-auto">
        <div class="w-full align-top items-center">
          <div class="flex flex-col items-center max-w-lg mx-auto text-center">
            <img class="mb-6"
              src="/assets/no-results.gif" :alt="$t('searchContainer.noResultsImageAlt')" />
            <!-- An empty search is not a 404; keep one honest heading rather than duplicate no-results labels. -->
            <h1 class="text-balance text-2xl font-semibold text-ink md:text-3xl">{{ $t(failure ? SEARCH_FAILURE_MESSAGES[failure.kind].title : 'searchpage.main.labels.noresults') }}</h1>
            <p class="mt-4 text-pretty text-ink-muted">
              <i18n-t v-if="!failure || failure.kind === 'not-found'" keypath="segment.noResultsMessage" tag="span">
                <template #link>
                  <a href="https://www.immersionkit.com" target="_blank" rel="noopener noreferrer" class="text-brand hover:text-brand-hover underline underline-offset-4">immersionkit.com</a>
                </template>
              </i18n-t>
              <span v-else>{{ $t(SEARCH_FAILURE_MESSAGES[failure.kind].message) }}</span>
            </p>
            <slot name="empty-actions" />
            <!-- An empty search is the one moment the corpus visibly falls
                 short, so it is the honest place to say what a reader can do
                 about it. Given its own card rather than a third grey paragraph:
                 stacked under two lines of the same muted text it read as more
                 apology, when it is the only thing on this page offering a way
                 forward. Deliberately still below the retry advice -- the reader
                 came here for a sentence, and the ask should not outrank the
                 answer. -->
            <!-- The whole card is the link, not just the brand word. At a dead end
                 the reader should have one obvious thing to press, and a four-word
                 target inside a paragraph is a small one. -->
            <NuxtLink
              :to="localePath('/requests')"
              data-testid="no-results-requests"
              class="mt-6 flex w-full [[data-testid=word-watch-card]+&]:mt-3 items-center gap-3.5 rounded-xl bg-surface px-5 py-4 text-left transition-colors hover:bg-surface-hover"
            >
              <!-- Requests replaced the Patreon chat as the place to ask for a title (task 49), so the dead end now
                   leads there: anyone can file or vote, no membership needed. -->
              <UiBaseIcon
                :path="mdiThumbUpOutline"
                :size="26"
                w="w-[26px]"
                h="h-[26px]"
                class="shrink-0 text-brand"
                aria-hidden="true"
              />
              <p class="text-sm leading-relaxed text-ink-muted">
                <i18n-t keypath="segment.noResultsSupport" tag="span">
                  <!-- The card is already a link; a nested one would be invalid and split the target. -->
                  <template #link>
                    <span class="text-brand underline underline-offset-4">{{ $t('segment.noResultsSupportLink') }}</span>
                  </template>
                </i18n-t>
              </p>
              <UiBaseIcon
                :path="mdiArrowRight"
                :size="16"
                w="w-4"
                h="h-4"
                class="ms-auto shrink-0 text-ink-faint"
                aria-hidden="true"
              />
            </NuxtLink>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
<style>
.image-container {
  position: relative;
}
</style>

<style scoped>
/* The picker (card-health "Replace example") renders a compact /search card: thumbnail, sentence, translation, one row of actions. */
.segment-picker { min-width: 0; max-width: 100%; overflow-x: hidden; }
.segment-choice {
  outline: 1px solid transparent;
  outline-offset: -1px;
  transition: background-color 0.15s ease, outline-color 0.15s ease;
}
.segment-choice .segment-visual { border-radius: 0.5rem 0.5rem 0 0; }
@media (min-width: 650px) {
  .segment-choice .segment-visual { border-radius: 0.375rem; }
}
/* With a mouse, a candidate's Context and More appear on the chosen card, on hover or on keyboard focus only, so the
   list reads as sentences rather than rows of buttons. Touch screens always show them. */
@media (hover: hover) and (pointer: fine) {
  .segment-choice .segment-tools :deep(:is([data-testid="open-context"], [data-testid="more-dropdown"])) { transition: opacity 0.15s ease; }
  .segment-choice:not([data-selected="true"]):not(:hover):not(:focus-within) .segment-tools :deep(:is([data-testid="open-context"], [data-testid="more-dropdown"])) { opacity: 0; }
}
/* Picker actions are a step smaller than on /search so the row stays one line under the sentence. */
.segment-choice .segment-tools :deep(button) { height: 2rem; padding-block: 0; }
/* Chosen: a quiet neutral lift and a hairline ring over the card edge (an outline, so the image cannot cover it).
   Not `nd-row-active`: on /search that tint means "playing". */
.segment-choice[data-selected="true"],
.segment-choice[data-selected="true"]:hover {
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  outline-color: color-mix(in srgb, var(--ink) 14%, transparent);
}
</style>
