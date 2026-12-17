import {
  mdiBookCheckOutline,
  mdiBookOpenVariantOutline,
  mdiFolderMultipleOutline,
  mdiHeartPulse,
  mdiIdeogramCjkVariant,
  mdiSync,
  mdiChartBar,
  mdiChartBoxOutline,
  mdiInformationOutline,
  mdiMovieOpenOutline,
  mdiNewspaperVariantOutline,
  mdiSchoolOutline,
  mdiThumbUpOutline,
  mdiTranslate,
} from '@mdi/js';

export interface NavMenuItem {
  /** `navbar.buttons.<key>` names it, `navbar.descriptions.<key>` describes it. */
  key: string;
  icon: string;
  /** Localize internal routes only. */
  to: string;
  testId: string;
  /** Marked with a dot while an open poll waits for the reader's vote. */
  pollDot?: boolean;
  beta?: boolean;
  /** Opens the login modal in place for signed-out readers instead of navigating away. */
  requiresAuth?: boolean;
}

interface NavSection {
  title?: string;
  items: NavMenuItem[];
}

export type NavMenuGroup = {
  /** `navbar.menu.<key>`. */
  key: string;
  to?: string;
} & ({ items: NavMenuItem[]; sections?: never } | { sections: NavSection[]; items?: never });

export function menuSections(group: NavMenuGroup): NavSection[] {
  return group.sections ?? [{ items: group.items }];
}

/** Shared by the desktop dropdowns and the phone drawer. */
const explore: NavMenuGroup = {
  key: 'explore',
  sections: [
    {
      title: 'content',
      items: [
        { key: 'media', icon: mdiMovieOpenOutline, to: '/media', testId: 'nav-catalog' },
        { key: 'stats', icon: mdiChartBar, to: '/stats', testId: 'nav-stats' },
      ],
    },
    {
      title: 'resources',
      items: [
        { key: 'kanji', icon: mdiTranslate, to: '/kanji', testId: 'nav-kanji' },
        { key: 'learn', icon: mdiSchoolOutline, to: '/learn', testId: 'nav-learn' },
      ],
    },
  ],
};

const community: NavMenuGroup = {
  key: 'community',
  sections: [
    {
      title: 'community',
      items: [
        { key: 'requests', icon: mdiThumbUpOutline, to: '/requests', testId: 'nav-requests' },
        { key: 'polls', icon: mdiChartBoxOutline, to: '/polls', testId: 'nav-polls', pollDot: true },
      ],
    },
    {
      title: 'project',
      items: [
        { key: 'blog', icon: mdiNewspaperVariantOutline, to: '/blog', testId: 'nav-blog' },
        { key: 'about', icon: mdiInformationOutline, to: '/about', testId: 'nav-about' },
      ],
    },
  ],
};

const tools: NavMenuGroup = {
  key: 'tools',
  sections: [
    {
      title: 'library',
      items: [
        {
          key: 'myVocabulary',
          beta: true,
          icon: mdiBookCheckOutline,
          to: '/tools/vocabulary',
          testId: 'nav-tools-vocabulary',
          requiresAuth: true,
        },
        { key: 'myKanji', icon: mdiIdeogramCjkVariant, to: '/kanji?view=progress', testId: 'nav-tools-kanji' },
        {
          key: 'dictionaries',
          icon: mdiBookOpenVariantOutline,
          to: '/tools/dictionaries',
          testId: 'nav-dictionaries',
          requiresAuth: true,
        },
        {
          key: 'collections',
          icon: mdiFolderMultipleOutline,
          to: '/tools/collections',
          testId: 'nav-collections',
          requiresAuth: true,
        },
      ],
    },
    {
      title: 'anki',
      items: [
        { key: 'anki', icon: mdiSync, to: '/tools/anki', testId: 'nav-anki', requiresAuth: true },
        {
          key: 'cardHealth',
          beta: true,
          icon: mdiHeartPulse,
          to: '/tools/card-health',
          testId: 'nav-tools-health',
          requiresAuth: true,
        },
      ],
    },
  ],
};

export function navMenu(_signedIn = false) {
  return [explore, tools, community];
}

export const NAV_MENU = navMenu();
