import { splitLocalePrefix } from '~/utils/routes';

// Only allow known destinations. Old links and post-login navigation use the same mapping.
const destinations = new Map([
  ['/mining', '/tools/vocabulary'],
  ['/mining/vocabulary', '/tools/vocabulary'],
  ['/mining/leeches', '/tools/card-health'],
  ['/mining/dictionaries', '/tools/dictionaries'],
  ['/mining/anki', '/tools/anki'],
  ['/mining/preferences', '/user/mining-preferences'],
]);

export function miningSettingsPath(path: string) {
  const { localizedPath } = splitLocalePrefix(path);
  return destinations.get(localizedPath.replace(/\/+$/, '')) ?? '/tools/vocabulary';
}
