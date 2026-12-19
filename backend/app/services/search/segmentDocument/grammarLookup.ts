/**
 * Pure highlight-merging helpers and Postgres loaders for segment grammar tags & spans.
 * Lazily imports `@config/database` inside async loaders so `SegmentSubscriber` -> `SegmentIndexer` -> `grammarLookup`
 * never creates a static ESM cycle with `config/schema.ts`.
 */

import type { SlimToken } from '@app/models/Segment';
import { grammarHost, grammarHostWords } from './grammarWords';
import type { GrammarMatch } from '@app/services/grammar/matcher';

export interface GrammarSpan {
  b: number;
  e: number;
}

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Recover character offsets of `<em>...</em>` spans from an Elasticsearch highlight string so grammar spans can be
 * unioned with query highlights without double-wrapping or losing existing marks.
 */
function parseExistingEmSpans(highlight: string): GrammarSpan[] {
  const spans: GrammarSpan[] = [];
  let plainOffset = 0;
  let openStart: number | null = null;
  let i = 0;

  while (i < highlight.length) {
    if (highlight.startsWith('<em>', i)) {
      if (openStart === null) openStart = plainOffset;
      i += 4;
      continue;
    }
    if (highlight.startsWith('</em>', i)) {
      if (openStart !== null && plainOffset > openStart) {
        spans.push({ b: openStart, e: plainOffset });
      }
      openStart = null;
      i += 5;
      continue;
    }
    if (highlight[i] === '&') {
      const semi = highlight.indexOf(';', i + 1);
      if (semi !== -1 && semi - i <= 8) {
        const entity = highlight.slice(i, semi + 1);
        if (
          entity === '&amp;' ||
          entity === '&lt;' ||
          entity === '&gt;' ||
          entity === '&quot;' ||
          entity === '&#39;' ||
          entity === '&#x27;'
        ) {
          plainOffset += 1;
          i = semi + 1;
          continue;
        }
      }
    }
    plainOffset += 1;
    i += 1;
  }

  return spans;
}

/** Merge overlapping or touching character spans into sorted, disjoint `[b, e)` intervals inside `[0, length]`. */
export function mergeSpans(spans: readonly GrammarSpan[], length: number): GrammarSpan[] {
  const valid = spans
    .map((span) => ({
      b: Math.max(0, Math.min(length, span.b)),
      e: Math.max(0, Math.min(length, span.e)),
    }))
    .filter((span) => span.e > span.b)
    .sort((a, b) => a.b - b.b || a.e - b.e);

  const merged: GrammarSpan[] = [];
  for (const span of valid) {
    const last = merged[merged.length - 1];
    if (last && span.b <= last.e) {
      if (span.e > last.e) last.e = span.e;
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

/**
 * Union matched grammar `(b, e)` spans into a segment's Japanese highlight string (`<em>...</em>`), preserving any
 * query-term highlights already produced by Elasticsearch.
 */
export function mergeHighlightSpans(
  content: string,
  existingHighlight: string | null | undefined,
  grammarSpans: readonly GrammarSpan[],
): string | null {
  if (grammarSpans.length === 0) return existingHighlight ?? null;

  const existing = existingHighlight ? parseExistingEmSpans(existingHighlight) : [];
  const merged = mergeSpans([...existing, ...grammarSpans], content.length);
  if (merged.length === 0) return existingHighlight ?? null;

  let out = '';
  let cursor = 0;
  for (const span of merged) {
    if (span.b > cursor) out += escapeHtml(content.slice(cursor, span.b));
    out += `<em>${escapeHtml(content.slice(span.b, span.e))}</em>`;
    cursor = span.e;
  }
  if (cursor < content.length) out += escapeHtml(content.slice(cursor));
  return out;
}

/** Keep the original word markup for Anki. Display ranges may touch or overlap across kinds. */
export function searchMatchSpans(
  text: { content: string; highlight?: string | null; tokens?: readonly SlimToken[] | null },
  matches: readonly GrammarMatch[],
  grammarWords: Readonly<Record<string, string>> = {},
) {
  const words = parseExistingEmSpans((text.highlight ?? '').replace(/<span class="highlight-tail">|<\/span>/g, ''));
  const hasQueryWord = words.length > 0;
  for (const match of matches) {
    const word = grammarWords[match.slug];
    if (!hasQueryWord && word && text.tokens) {
      const host = grammarHost(text.tokens, match);
      if (host && grammarHostWords(host).includes(word)) {
        words.push({ b: host.b, e: host.parts?.[0]?.e ?? host.e });
      }
    }
  }
  return [
    ...mergeSpans(words, text.content.length).map(({ b, e }) => ({ b, e, kind: 'word' as const })),
    ...mergeSpans(matches, text.content.length).map(({ b, e }) => ({ b, e, kind: 'grammar' as const })),
  ];
}

/**
 * Load distinct sorted searchable grammar slugs per segment id for indexing into Elasticsearch's `grammarPoints`
 * keyword field. Returns an empty map when the database is not initialized (e.g. isolated unit tests).
 *
 * Only points that search on their own are indexed: a point that searches as another (〜ている ① → `te-iru`) is
 * resolved to that point before the query is built (`resolveSearchableGrammarSlugs`), so its own matches never filter.
 */
export async function loadSegmentGrammarPoints(segmentIds: readonly number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (segmentIds.length === 0) return out;
  const { AppDataSource } = await import('@config/database');
  if (!AppDataSource.isInitialized) return out;

  const rows: Array<{ segment_id: number; point: string }> = await AppDataSource.query(
    `select distinct m.segment_id, m.point
       from grammar.segment_match m
       join grammar.point p on p.slug = m.point
      where m.segment_id = any($1) and p.search
      order by m.segment_id, m.point`,
    [[...segmentIds]],
  );

  for (const row of rows) {
    const list = out.get(row.segment_id);
    if (list) list.push(row.point);
    else out.set(row.segment_id, [row.point]);
  }
  return out;
}

/**
 * Load character spans `(b, e)` for the active grammar filters on a single page of search results (<=30 segments)
 * keyed by `Segment.publicId` so the sentence renderer can highlight every matched grammar point.
 */
export async function loadSegmentGrammarSpans(
  publicIds: readonly string[],
  slugs: readonly string[],
): Promise<Map<string, GrammarMatch[]>> {
  const out = new Map<string, GrammarMatch[]>();
  if (publicIds.length === 0 || slugs.length === 0) return out;
  const { AppDataSource } = await import('@config/database');
  if (!AppDataSource.isInitialized) return out;

  const rows: Array<{ public_id: string; point: string; b: number; e: number }> = await AppDataSource.query(
    `select s.public_id, m.point, m.b, m.e
       from grammar.segment_match m
       join "Segment" s on s.id = m.segment_id
      where s.public_id = any($1) and m.point = any($2)
      order by s.public_id, m.b, m.e`,
    [[...publicIds], [...slugs]],
  );

  for (const row of rows) {
    const span = { slug: row.point, b: Number(row.b), e: Number(row.e) };
    const list = out.get(row.public_id);
    if (list) list.push(span);
    else out.set(row.public_id, [span]);
  }
  return out;
}

/** Full occurrences, shared by regular indexing and the incremental grammar backfill. */
export async function loadSegmentGrammarMatches(segmentIds: readonly number[]): Promise<Map<number, GrammarMatch[]>> {
  const out = new Map<number, GrammarMatch[]>();
  if (!segmentIds.length) return out;
  const { AppDataSource } = await import('@config/database');
  if (!AppDataSource.isInitialized) return out;
  const rows: Array<{ segment_id: number; point: string; b: number; e: number }> = await AppDataSource.query(
    `select m.segment_id, m.point, m.b, m.e from grammar.segment_match m
       join grammar.point p on p.slug = m.point
      where m.segment_id = any($1) and p.search order by m.segment_id, m.b, m.e`,
    [[...segmentIds]],
  );
  for (const row of rows) {
    const list = out.get(row.segment_id) ?? [];
    list.push({ slug: row.point, b: Number(row.b), e: Number(row.e) });
    out.set(row.segment_id, list);
  }
  return out;
}
