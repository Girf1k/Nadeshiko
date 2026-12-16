/** How a search-bar filter got into a search: picked from the menu's rows, typed, or pasted as `key:value` text. */
export type SearchFilterSource = 'menu' | 'typed' | 'pasted';

export interface SearchFilterUsage {
  /** The keys of the chips searched with, once each (`exact`, `-grammar` …). */
  keys: string[];
  /** For each key, how the reader got it there. */
  sources: Record<string, SearchFilterSource>;
}

/**
 * Hands the search bar's filter usage to the search that follows it, which reports it with `sentence_searched`:
 * properties on an event already sent, rather than an event per chip, to stay inside the PostHog budget. It tells
 * whether the keys are found (menu) or learnt (typed), which is what the bar was redesigned for. Read once: a search
 * reached any other way (a shared link, a media tab) reports none.
 */
export function useSearchFilterUsage() {
  const pending = useState<SearchFilterUsage | null>('search-filter-usage', () => null);

  /** Called by the bar as it navigates. */
  function record(usage: SearchFilterUsage | null) {
    pending.value = usage && usage.keys.length > 0 ? usage : null;
  }

  /** Called by the search as it reports itself; empties what it read. */
  function consume(): Record<string, unknown> {
    const usage = pending.value;
    pending.value = null;
    if (!usage) return {};
    const by = (source: SearchFilterSource) => usage.keys.filter((key) => usage.sources[key] === source);
    return {
      filter_keys: usage.keys,
      filter_keys_menu: by('menu'),
      filter_keys_typed: by('typed'),
      filter_keys_pasted: by('pasted'),
    };
  }

  return { record, consume };
}
