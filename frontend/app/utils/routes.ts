import { type LengthRange, parseLengthValue } from '~/utils/searchPopover';
import { SUPPORTED_LOCALES } from '~/utils/i18n';

// Derive prefixes from `SUPPORTED_LOCALES` so adding a locale updates every route parser.
const LOCALE_PREFIXES = SUPPORTED_LOCALES.map((locale) => `/${locale}`);

export function splitLocalePrefix(path: string): { localePrefix: string; localizedPath: string } {
  const localePrefix = LOCALE_PREFIXES.find((prefix) => path === prefix || path.startsWith(`${prefix}/`)) ?? '';
  const localizedPath = localePrefix ? path.slice(localePrefix.length) || '/' : path;
  return { localePrefix, localizedPath };
}

export function withLocalePrefix(localePrefix: string, path: string): string {
  if (!localePrefix) return path;
  return path === '/' ? localePrefix : `${localePrefix}${path}`;
}

export function buildWordSearchPath(word: string): string {
  return `/search/${encodeURIComponent(word)}`;
}

/** A kanji's own page (`/kanji/食`). */
export function buildKanjiPath(character: string): string {
  return `/kanji/${encodeURIComponent(character)}`;
}

export type KanjiIndexGrouping = 'jlpt' | 'grade' | 'kanken' | 'strokes';
export const KANJI_INDEX_GROUPINGS: KanjiIndexGrouping[] = ['jlpt', 'grade', 'kanken', 'strokes'];

/** Each grouping's first group, the one its tab opens. */
export const KANJI_INDEX_FIRST_GROUP: Record<KanjiIndexGrouping, string> = {
  jlpt: 'n5',
  grade: 'g1',
  kanken: 'k10',
  strokes: 's1',
};

/** A kanji index group (`/kanji/grade/g3`); JLPT N5 is the bare `/kanji`, so it has one address. */
export function buildKanjiIndexPath(by: KanjiIndexGrouping, group = KANJI_INDEX_FIRST_GROUP[by]): string {
  return by === 'jlpt' && group === 'n5' ? '/kanji' : `/kanji/${by}/${group}`;
}

/** A JLPT vocabulary level (`/vocabulary/n4`); N5 is the bare `/vocabulary`. */
export function buildVocabularyPath(level: string): string {
  return level === 'n5' ? '/vocabulary' : `/vocabulary/${level}`;
}

/**
 * Re-run a recent search with query and title scope only; episode, sort and cursor describe a previous
 * position, not the remembered search.
 */
export function buildScopedSearchPath(word: string, mediaPublicId?: string | null): string {
  const path = buildWordSearchPath(word);
  return mediaPublicId ? `${path}?media=${encodeURIComponent(mediaPublicId)}` : path;
}

/**
 * Fold only U+201C/U+201D to Lucene's straight-double-quote phrase delimiter. Other quote-like punctuation
 * remains literal; folding it would invent exact-match intent. Corpus punctuation problems belong in the
 * analyzer. Anki furigana goes too (see `stripAnkiFurigana`).
 */
export function normalizeSearchQuery(raw: string): string {
  return stripAnkiFurigana(raw.replace(/[\u201C\u201D]/g, '"'));
}

const FURIGANA_READING = /\[[\p{Script=Hiragana}\p{Script=Katakana}\u30FC\u30FB]+\]/gu;

/**
 * Anki's furigana markup, pasted from a card: `\u51B4[\u3055]\u3048\u308B` \u2192 `\u51B4\u3048\u308B`, ` \u76F8[\u3042\u3044] \u69CC[\u3065\u3061]` \u2192 `\u76F8\u69CC`. Only when a kanji
 * carries a kana reading in brackets; then the space Anki puts before each kanji run goes too, but not one next to
 * Latin text (`\u75DB[\u3044\u305F]\u3044 one piece`).
 */
export function stripAnkiFurigana(raw: string): string {
  if (!/[\p{Script=Han}\u3005\u3006\u30F6]\[[\p{Script=Hiragana}\p{Script=Katakana}\u30FC\u30FB]+\]/u.test(raw))
    return raw;
  return raw
    .replace(FURIGANA_READING, '')
    .replace(/(?<=[^\p{ASCII}])\s+(?=[^\p{ASCII}])/gu, '')
    .trim();
}

/**
 * Decode the raw router param once. Malformed UTF-8 escapes fall back to raw text rather than throwing during
 * page setup; server middleware is the first validation layer.
 */
export function decodeSearchQuery(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Match the backend OpenAPI `SearchQuery.search` limit; longer queries can only produce API 400s. */
export const SEARCH_QUERY_MAX_LENGTH = 500;

/**
 * `isJunkSearchQuery` rejects malformed encoding, decoded paths and terms exceeding the API limit. HTTP
 * redirects collapse crawler-generated URL families before an SSR render.
 */
/** Carry query and hash verbatim; rebuilding `route.query` would introduce another encoding pass. */
export function queryAndHash(fullPath: string): string {
  const cut = fullPath.search(/[?#]/);
  return cut === -1 ? '' : fullPath.slice(cut);
}

/** Bound pathological decoding work while accommodating the observed 68-layer escaped URL family. */
const MAX_SEARCH_DECODE_ROUNDS = 80;

/**
 * Return decoded text only after at least two successful changing decodes. Redirecting over-escaped URLs
 * collapses existing crawler families before canonical/hreflang links can regenerate them. Literal `%41` also
 * becomes `A`: an accepted false positive; incomplete escapes stop decoding.
 */
export function overEscapedSearchQuery(raw: string): string | null {
  let value = raw;
  let rounds = 0;

  while (rounds < MAX_SEARCH_DECODE_ROUNDS) {
    let next: string;
    try {
      next = decodeURIComponent(value);
    } catch {
      break;
    }
    if (next === value) break;
    value = next;
    rounds += 1;
  }

  return rounds >= 2 ? value : null;
}

export function isJunkSearchQuery(raw: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return true;
  }
  return decoded.includes('/') || decoded.length > SEARCH_QUERY_MAX_LENGTH;
}

/**
 * Build search canonicals from the raw query with one decode/encode pass. Router path serialization can add
 * an escaping layer, causing recursive URL families. Other routes only need trailing-slash normalization.
 */
export function canonicalPath(path: string, queryParam: string | ReadonlyArray<string | null> | undefined): string {
  const raw = getStringQueryValue(queryParam);
  const { localePrefix, localizedPath } = splitLocalePrefix(path);
  if (raw === null || !localizedPath.startsWith('/search/')) {
    return stripTrailingSlash(path);
  }
  return withLocalePrefix(localePrefix, buildWordSearchPath(decodeSearchQuery(raw)));
}

/** Unify slashed and unslashed canonicals while preserving the root slash. */
function stripTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * Retain the search term when applying title/episode filters; callers browsing without a query use `/search`
 * instead.
 */
export function buildMediaSearchPath(
  mediaPublicId: string,
  episode?: number | string | null,
  searchQuery?: string | null,
): string {
  const params = new URLSearchParams({ media: mediaPublicId });
  if (episode !== undefined && episode !== null && `${episode}` !== '') {
    params.set('episode', `${episode}`);
  }
  const base = searchQuery ? buildWordSearchPath(searchQuery) : '/search';
  return `${base}?${params.toString()}`;
}

/** A title's overview and episode list, by slug. */
export function episodeListPath(slug: string): string {
  return `/media/${encodeURIComponent(slug)}`;
}

/** One episode's vocabulary page (`/media/<slug>/episodes/<n>`). */
export function mediaEpisodePrepPath(slug: string, episode: number): string {
  return `/media/${encodeURIComponent(slug)}/episodes/${episode}`;
}

/** A title's sentences browse URL (`/media/<slug>/sentences`, optionally scoped to one episode). */
export function buildMediaSentencesPath(slug: string, episode?: number | string | null): string {
  const base = `/media/${encodeURIComponent(slug)}/sentences`;
  if (episode === undefined || episode === null || `${episode}` === '') return base;
  return `${base}?episode=${encodeURIComponent(`${episode}`)}`;
}

/**
 * Canonical title overview URL (`/media/<slug>`). When an episode is passed, points to that episode's sentences
 * (`/media/<slug>/sentences?episode=N`).
 */
export function buildMediaPath(slug: string, episode?: number | string | null): string {
  if (episode !== undefined && episode !== null && `${episode}` !== '') {
    return buildMediaSentencesPath(slug, episode);
  }
  return `/media/${encodeURIComponent(slug)}`;
}

/**
 * Prefer slug-based title URLs, falling back to the legacy public-id filter when older payloads lack a slug.
 */
export function mediaBrowsePath(
  media: { publicId: string; slug?: string | null },
  episode?: number | string | null,
): string {
  return media.slug ? buildMediaPath(media.slug, episode) : buildMediaSearchPath(media.publicId, episode);
}

/** Prefer slug-based sentences browse URLs (`/media/<slug>/sentences`), falling back to `/search?media=`. */
export function mediaSentencesPath(
  media: { publicId: string; slug?: string | null },
  episode?: number | string | null,
): string {
  return media.slug ? buildMediaSentencesPath(media.slug, episode) : buildMediaSearchPath(media.publicId, episode);
}

/** `/media/<slug>` overview link, or null when a title has no slug. */
export function mediaEpisodesPath(media: { slug?: string | null; episodeCount?: number | null }): string | null {
  return media.slug && (media.episodeCount ?? 0) > 1 ? episodeListPath(media.slug) : null;
}

export function buildSentencePath(segmentPublicId: string): string {
  return `/sentence/${segmentPublicId}`;
}

/**
 * Scope keys include legacy `mediaId`/`episodeId` spellings that may still exist on client-side URLs before
 * server normalization.
 */
export const SEARCH_SCOPE_PARAMS = ['media', 'mediaId', 'episode', 'episodeId', 'category', 'sort'] as const;

/**
 * Carry the current search scope into a new query through an allowlist; display toggles and unrelated one-off
 * parameters must not follow it.
 */
export function searchScopeQuery<T>(query: Record<string, T> | undefined | null): Record<string, T> {
  if (!query) return {};
  const scope: Record<string, T> = {};
  for (const key of SEARCH_SCOPE_PARAMS) {
    const value = query[key];
    if (value !== undefined && value !== null && value !== '') {
      scope[key] = value;
    }
  }
  return scope;
}

/** Read the first route-query value, treating absent, null and empty values as no filter. */
export function getStringQueryValue(
  value: string | null | undefined | ReadonlyArray<string | null | undefined>,
): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  if (first === undefined || first === null || first === '') {
    return null;
  }
  return String(first);
}

/** Shared filter syntax only; callers own category validation, defaults, and accepted keys. */
export function readSearchRouteFilters(query: Record<string, Parameters<typeof getStringQueryValue>[0]>) {
  const episode = getStringQueryValue(query.episode ?? query.episodeId);
  const seed = getStringQueryValue(query.seed);
  const parsedEpisode = episode === null ? Number.NaN : Number(episode);
  const parsedSeed = seed === null ? Number.NaN : Number(seed);
  return {
    category: getStringQueryValue(query.category),
    mediaPublicId: getStringQueryValue(query.media ?? query.mediaId),
    // Episodes keep decimals; only seeds are restricted to non-negative integers.
    episode: Number.isNaN(parsedEpisode) ? null : parsedEpisode,
    sort: getStringQueryValue(query.sort),
    randomSeed: Number.isInteger(parsedSeed) && parsedSeed >= 0 ? parsedSeed : null,
    segmentPublicId: getStringQueryValue(query.uuid),
    matchMode: readMatchMode(query.match),
    grammar: parseGrammarParam(query.grammar),
    grammarExclude: parseGrammarParam(query.grammarExclude),
    grammarWords: parseGrammarWordsParam(query.grammarWord, parseGrammarParam(query.grammar)),
    length: parseLengthParam(query.len),
  };
}

/** Optional per-point word, carried as repeated ?grammarWord=slug:word entries. */
export function parseGrammarWordsParam(
  value: Parameters<typeof getStringQueryValue>[0],
  slugs: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of Array.isArray(value) ? value : [value]) {
    if (!raw) continue;
    const colon = raw.indexOf(':');
    const slug = raw.slice(0, colon);
    const word = raw
      .slice(colon + 1)
      .normalize('NFKC')
      .trim();
    if (colon > 0 && slugs.includes(slug) && word && word.length <= 100 && !/\s/u.test(word)) out[slug] = word;
  }
  return out;
}

export function serializeGrammarWords(words: Record<string, string>): string[] | null {
  const entries = Object.entries(words)
    .filter(([, word]) => word.trim())
    .map(([slug, word]) => `${slug}:${word.trim()}`);
  return entries.length ? entries : null;
}

/** Maximum number of grammar points combined with AND semantics in one search. */
export const MAX_GRAMMAR_FILTERS = 5;

const GRAMMAR_SLUG_RE = /^[a-z0-9-]+$/;

/** Parse `?grammar=slug1,slug2` (or repeated `?grammar=`) into unique valid slugs, capped at `MAX_GRAMMAR_FILTERS`. */
export function parseGrammarParam(value: Parameters<typeof getStringQueryValue>[0]): string[] {
  if (!value) return [];
  const rawList = Array.isArray(value) ? value : [value];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const entry of rawList) {
    if (!entry) continue;
    for (const piece of String(entry).split(',')) {
      const slug = piece.trim().toLowerCase();
      if (!slug || !GRAMMAR_SLUG_RE.test(slug) || seen.has(slug)) continue;
      seen.add(slug);
      out.push(slug);
      if (out.length >= MAX_GRAMMAR_FILTERS) return out;
    }
  }
  return out;
}

/**
 * `?len=5-20` (also `5-`, `-14`): the sentence-length range a search is narrowed to, typed in the bar as `len:`.
 * Null when absent or unreadable, so a hand-edited URL widens back to every length rather than failing.
 */
export function parseLengthParam(value: Parameters<typeof getStringQueryValue>[0]): LengthRange | null {
  const raw = getStringQueryValue(value);
  return raw ? parseLengthValue(raw) : null;
}

/** Serialize active grammar slugs for the URL query string, or `null` when none are selected. */
export function serializeGrammarParam(slugs: readonly string[]): string | null {
  const normalized = parseGrammarParam(slugs.join(','));
  return normalized.length > 0 ? normalized.join(',') : null;
}

/** `?match=contains` finds the query inside longer words (`糊` in `血糊`); anything else is the normal word search. */
export function readMatchMode(value: Parameters<typeof getStringQueryValue>[0]): 'CONTAINS' | null {
  return getStringQueryValue(value) === 'contains' ? 'CONTAINS' : null;
}
