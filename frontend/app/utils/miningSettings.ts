import { splitLocalePrefix } from '~/utils/routes';

// Only allow known destinations. Old links and post-login navigation use the same mapping.
const destinations = new Map([
  ['/mining', '/studio/vocabulary'],
  ['/mining/vocabulary', '/studio/vocabulary'],
  ['/mining/leeches', '/studio/card-health'],
  ['/mining/dictionaries', '/user/dictionaries'],
  ['/mining/anki', '/studio/anki'],
  ['/mining/preferences', '/user/mining-preferences'],
]);

export function miningSettingsPath(path: string) {
  const { localizedPath } = splitLocalePrefix(path);
  return destinations.get(localizedPath.replace(/\/+$/, '')) ?? '/studio/vocabulary';
}
