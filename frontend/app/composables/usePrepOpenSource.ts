import type { PrepOpenSource } from '~/utils/episodePrep';

/** Set by the link a reader clicks, read once by the episode page; a page load with nothing set is 'direct'. */
export const usePrepOpenSource = () => useState<PrepOpenSource | null>('episode-prep-open-source', () => null);
