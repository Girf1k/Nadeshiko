<script setup lang="ts">
import { toKatakana } from '~/utils/ankiWord';
import type { SearchResult } from '~/types/search';
import type { SlimToken } from '~/utils/tokenEnrichment';
import { buildWordSearchPath } from '~/utils/routes';

const props = defineProps<{
  text: string;
  result?: SearchResult;
  tokens?: SlimToken[] | null;
  target?: string;
  singleWord?: boolean;
  plain?: boolean;
  reading?: string | null;
}>();
const localePath = useLocalePath();

function search(query: string, options?: { contains?: boolean }) {
  const path = localePath(buildWordSearchPath(query));
  window.open(options?.contains ? path + '?match=contains' : path, '_blank', 'noopener,noreferrer');
}

function surface(s: string, b: number, r = ''): SlimToken {
  return { s, d: s, b, e: b + s.length, r, p: '' };
}

// Local Anki fields and older clips have no parser metadata. Never send the whole note for analysis.
function splitLocally(text: string): SlimToken[] {
  if (!/[ぁ-ヿ一-鿿]/u.test(text) || typeof Intl.Segmenter !== 'function') return [];
  const segments = new Intl.Segmenter('ja', { granularity: 'word' }).segment(text);
  return Array.from(segments, ({ segment, index }) => surface(segment, index));
}

const words = computed(() => {
  const { text, tokens, singleWord, reading } = props;
  if (singleWord) {
    return [surface(text, 0, reading ? toKatakana(reading) : '')];
  }
  if (!tokens?.length) return splitLocally(text);

  // Keep whitespace and punctuation omitted by the parser without changing the original offsets.
  const result: SlimToken[] = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.b < cursor || token.e > text.length || text.slice(token.b, token.e) !== token.s) {
      return splitLocally(text);
    }
    if (token.b > cursor) result.push(surface(text.slice(cursor, token.b), cursor));
    result.push(token);
    cursor = token.e;
  }
  if (cursor < text.length) result.push(surface(text.slice(cursor), cursor));
  return result;
});

// Parser indices refer to the original tokens, before inserting gaps for display.
const annotatedResult = computed(() => {
  const { result, tokens } = props;
  const comprehension = result?.segment.comprehension;
  if (!result || !comprehension || !tokens?.length || tokens.length === words.value.length) return result;
  const positions = new Map(words.value.map((word, index) => [word.b, index]));
  const displayIndex = (index: number) => positions.get(tokens[index]?.b ?? -1) ?? -1;
  return {
    ...result,
    segment: {
      ...result.segment,
      comprehension: {
        ...comprehension,
        unknownTokens: comprehension.unknownTokens?.map(token => ({ ...token, idx: displayIndex(token.idx) })),
        unknownTokenIndices: comprehension.unknownTokenIndices?.map(displayIndex),
      },
    },
  };
});

const highlight = computed(() => {
  const { target, text } = props;
  const original = props.result?.segment.textJa.highlight;
  if (original?.includes('<em>')) return original;
  if (!target) return;
  const matches = (word: SlimToken) => word.d === target || word.s === target;
  if (!words.value.some(matches)) return text.split(target).join(`<em>${target}</em>`);
  return words.value.map(word => matches(word) ? `<em>${word.s}</em>` : word.s).join('');
});
</script>

<template>
  <template v-if="plain || !words.length">
    <template v-if="target">
      <template v-for="(part, i) in text.split(target)" :key="i"><span v-if="i" class="text-accent-soft underline underline-offset-[3px]">{{ target }}</span>{{ part }}</template>
    </template>
    <template v-else>{{ text }}</template>
  </template>
  <SearchSegmentTokenText v-else :key="text" :tokens="words" :result="annotatedResult"
    :highlight="highlight" :disable-prefetch="!tokens?.length" @token-click="search" />
</template>
