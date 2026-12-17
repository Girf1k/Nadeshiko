import type { ShallowRef } from 'vue';
import type { HealthSession } from '~/utils/liveLeeches';

let clientSession: ShallowRef<HealthSession | null> | null = null;

/**
 * The last Card Health scan, kept for the life of the tab rather than of the Tools layout, so coming back
 * from search or the home page rescans only the notes Anki changed instead of the whole collection.
 * Its key carries the account and Anki profile, so another reader never reuses it. Never shared on the
 * server, where module state would outlive the request.
 */
export function useCardHealthSession(): ShallowRef<HealthSession | null> {
  if (import.meta.server) return shallowRef(null);
  clientSession ??= shallowRef(null);
  return clientSession;
}
