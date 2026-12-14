import { clearHealthCache } from './cardHealthCache';
import { clearAccountUndos } from './leechUndoStore';
import type { ResetMarker } from './cardHealthSync';

export async function clearLocalHealth(account: string, reset: ResetMarker, previous: number) {
  const prefix = '[' + JSON.stringify(account) + ',';
  const owns = (key: string, namespace: string) => key.startsWith(namespace + prefix);
  const marker = 'nd:health:reset:' + account;
  const browserEpoch = Number(localStorage.getItem(marker)) || 0;
  if (reset.history > browserEpoch) {
    const legacy = new Map<number, Set<number>>();
    const historyKeys = Object.keys(localStorage).filter((key) => owns(key, 'nd:health:rescues:'));
    for (const key of historyKeys) {
      try {
        const dates = JSON.parse(localStorage.getItem(key) ?? '{}');
        for (const [id, date] of Object.entries(dates)) {
          if (typeof date !== 'number') continue;
          const values = legacy.get(+id) ?? new Set<number>();
          values.add(date);
          legacy.set(+id, values);
        }
      } catch {
        /* Remove invalid local data too. */
      }
    }
    await clearAccountUndos(account, legacy);
    for (const key of historyKeys) localStorage.removeItem(key);
  }
  if (reset.analysis > browserEpoch) await clearHealthCache(account);
  if (reset.all > browserEpoch) {
    for (const key of Object.keys(localStorage)) {
      if (owns(key, 'nd:health:1:') || owns(key, 'nd:health:lapses:')) localStorage.removeItem(key);
    }
    localStorage.removeItem('nd:leech-rescue-autoplay:' + account);
  }
  for (const key of Object.keys(sessionStorage)) {
    if (
      (reset.analysis > previous && owns(key, 'nd:leeches:1:')) ||
      (reset.all > previous && (owns(key, 'nd:health:1:') || owns(key, 'nd:health:lapses:')))
    )
      sessionStorage.removeItem(key);
  }
  if (reset.epoch > browserEpoch) localStorage.setItem(marker, String(reset.epoch));
}
