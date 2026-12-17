<script setup lang="ts">
import { DISCORD_INVITE_URL } from '#shared/utils/socialLinks';
import { menuSections, navMenu, type NavMenuGroup } from '~/utils/navMenu';
import {
  mdiAccountCircleOutline,
  mdiAccountGroupOutline,
  mdiChevronLeft,
  mdiChevronRight,
  mdiCodeTags,
  mdiCompassOutline,
  mdiHeartOutline,
  mdiMagnify,
  mdiCogOutline,
  mdiViewDashboardOutline,
  mdiLogin,
  mdiLogout,
  mdiMessageTextOutline,
  mdiShieldCrownOutline,
  mdiToolboxOutline,
  mdiWeatherNight,
  mdiWhiteBalanceSunny,
} from '@mdi/js';

const store = userStore();
const isAuth = computed(() => store.isLoggedIn);
const groups = computed(() => navMenu(isAuth.value));
const isAdmin = computed(() => store.isAdmin);
const localePath = useLocalePath();
const { attribute: themeAttribute, setPreference: setThemePreference } = useThemePreference();

const isLightTheme = computed(() => {
  if (themeAttribute.value === 'light') return true;
  if (themeAttribute.value === 'system' && import.meta.client) {
    return window.matchMedia('(prefers-color-scheme: light)').matches;
  }
  return false;
});

function toggleTheme() {
  const next = isLightTheme.value ? 'dark' : 'light';
  setThemePreference(next);
  void store.saveThemePreference(next);
}

const { openLoginModal: showLoginModal } = useLoginModal();
const { openFeedback } = useFeedbackWidget();
const isNavSidebarOpen = ref(false);
const activeNavGroupKey = ref<string | null>(null);
const activeNavGroup = computed(() => groups.value.find((group) => group.key === activeNavGroupKey.value) ?? null);

const closeNavSidebar = () => {
  isNavSidebarOpen.value = false;
  activeNavGroupKey.value = null;
};

function groupHasPollDot(group: NavMenuGroup) {
  return hasPendingPoll.value && menuSections(group).some((section) => section.items.some((item) => item.pollDot));
}

const navGroupIcons: Record<string, string> = {
  explore: mdiCompassOutline,
  tools: mdiToolboxOutline,
  community: mdiAccountGroupOutline,
};

// The drawer only closes itself on a route change, and this opens a panel
// rather than navigating. Left alone it would stay open behind the panel.
function openFeedbackPanel() {
  closeNavSidebar();
  openFeedback();
}

function openLoginModal() {
  closeNavSidebar();
  showLoginModal('header');
}

async function logout() {
  closeNavSidebar();
  await store.logout();
}

const sidebarSearch = ref('');
async function submitSidebarSearch() {
  const term = sidebarSearch.value?.trim();
  if (!term) return;
  closeNavSidebar();
  await navigateTo(localePath(`/search/${encodeURIComponent(term)}`));
}

// Enter submits, except when it is confirming an IME conversion -- see #399.
const sidebarEnterSubmit = useEnterSubmit(submitSidebarSearch);

// Links inside the drawer navigate away; close it so it isn't left open behind
// the new page.
const route = useRoute();
watch(() => route.fullPath, closeNavSidebar);

// The dot on Community/Polls: fetched once per visit, again when signing in or out changes who can vote.
const { hasPendingPoll, loadOpenPolls } = useOpenPolls();
onMounted(() => void loadOpenPolls());
watch(isAuth, () => void loadOpenPolls(true));
</script>
<template>
    <header
        class="nd-site-header relative flex flex-wrap xl:justify-start xl:flex-nowrap w-[100vw] bg-white py-3 xl:py-2 dark:bg-header-background yomitan-ignore">
        <nav class="nd-page px-4 xl:px-0 xl:flex xl:items-center xl:justify-between text-xs">
            <div class="flex items-center justify-between">
                <div class="flex mr-7">
                    <NuxtLink :to="localePath('/')"
                        class="text-lg inline-flex items-center text-center align-middle font-semibold text-white">
                        <img src="/logo-38d6e06a.webp" class="h-8 mr-3 rounded-semi" :alt="$t('common.logoAlt')" />
                        <span>Nadeshiko</span>
                    </NuxtLink>
                </div>

                <div class="xl:hidden flex items-center gap-2">
                    <ClientOnly>
                        <NotificationsNotificationBell v-if="isAuth" variant="mobile" />
                    </ClientOnly>
                    <button type="button"
                        class="relative size-9 flex justify-center items-center rounded-lg bg-white/10 text-white hover:bg-white/20 focus:outline-none focus:bg-white/20"
                        data-testid="hamburger-menu"
                        aria-haspopup="dialog" :aria-expanded="isNavSidebarOpen" aria-controls="nd-nav-sidebar"
                        :aria-label="$t('common.toggleNavigation')" @click="isNavSidebarOpen = !isNavSidebarOpen">
                        <svg aria-hidden="true" class="shrink-0 size-5" xmlns="http://www.w3.org/2000/svg"
                            width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="4" x2="20" y1="6" y2="6" />
                            <line x1="4" x2="20" y1="12" y2="12" />
                            <line x1="4" x2="20" y1="18" y2="18" />
                        </svg>
                        <ClientOnly>
                            <span v-if="hasPendingPoll" class="absolute right-1.5 top-1.5 size-2 rounded-full bg-white" />
                        </ClientOnly>
                    </button>
                </div>
            </div>

            <div class="hidden xl:flex xl:flex-1 xl:items-center xl:ps-5">
                <div class="gap-6 flex xl:flex-row xl:items-center xl:mr-auto whitespace-nowrap">
                    <LayoutNavMenu :groups="groups" />
                    <NuxtLink to="/docs/api/index.html" external data-testid="nav-api"
                        class="text-sm font-semibold text-white transition-colors hover:text-white/80">
                        {{ $t("navbar.buttons.api") }}
                    </NuxtLink>
                    <NuxtLink :to="localePath('/plus')" data-testid="nav-plus"
                        class="text-sm font-semibold text-white transition-colors hover:text-white/80">
                        {{ $t("navbar.buttons.supporters") }}
                    </NuxtLink>
                </div>
                <div class="gap-2 flex flex-row">
                    <!-- One row of same-size icon buttons, so the spacing between them is even. -->
                    <div class="flex items-center gap-1">
                    <!-- biome-ignore lint/a11y/useAnchorContent: aria-label names the link; Biome 2.6 misses it in Vue templates -->
                    <a :href="DISCORD_INVITE_URL"
                        class="hidden xl:inline-flex size-9 items-center justify-center rounded-lg text-white transition-colors hover:bg-white/10 focus:outline-none focus-visible:bg-white/10"
                        target="_blank" aria-label="Discord">
                        <svg aria-hidden="true" class="w-5 h-5 fill-white" xmlns="http://www.w3.org/2000/svg"
                            xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 -25 260 260" version="1.1">
                            <g>
                                <path
                                    d="M216.856339,16.5966031 C200.285002,8.84328665 182.566144,3.2084988 164.041564,0 C161.766523,4.11318106 159.108624,9.64549908 157.276099,14.0464379 C137.583995,11.0849896 118.072967,11.0849896 98.7430163,14.0464379 C96.9108417,9.64549908 94.1925838,4.11318106 91.8971895,0 C73.3526068,3.2084988 55.6133949,8.86399117 39.0420583,16.6376612 C5.61752293,67.146514 -3.4433191,116.400813 1.08711069,164.955721 C23.2560196,181.510915 44.7403634,191.567697 65.8621325,198.148576 C71.0772151,190.971126 75.7283628,183.341335 79.7352139,175.300261 C72.104019,172.400575 64.7949724,168.822202 57.8887866,164.667963 C59.7209612,163.310589 61.5131304,161.891452 63.2445898,160.431257 C105.36741,180.133187 151.134928,180.133187 192.754523,160.431257 C194.506336,161.891452 196.298154,163.310589 198.110326,164.667963 C191.183787,168.842556 183.854737,172.420929 176.223542,175.320965 C180.230393,183.341335 184.861538,190.991831 190.096624,198.16893 C211.238746,191.588051 232.743023,181.531619 254.911949,164.955721 C260.227747,108.668201 245.831087,59.8662432 216.856339,16.5966031 Z M85.4738752,135.09489 C72.8290281,135.09489 62.4592217,123.290155 62.4592217,108.914901 C62.4592217,94.5396472 72.607595,82.7145587 85.4738752,82.7145587 C98.3405064,82.7145587 108.709962,94.5189427 108.488529,108.914901 C108.508531,123.290155 98.3405064,135.09489 85.4738752,135.09489 Z M170.525237,135.09489 C157.88039,135.09489 147.510584,123.290155 147.510584,108.914901 C147.510584,94.5396472 157.658606,82.7145587 170.525237,82.7145587 C183.391518,82.7145587 193.761324,94.5189427 193.539891,108.914901 C193.539891,123.290155 183.391518,135.09489 170.525237,135.09489 Z"
                                    fill-rule="nonzero"></path>
                            </g>
                        </svg>
                    </a>
                    <!-- biome-ignore lint/a11y/useAnchorContent: aria-label names the link; Biome 2.6 misses it in Vue templates -->
                    <a href="https://github.com/Natsume-197/Nadeshiko"
                        class="hidden xl:inline-flex size-9 items-center justify-center rounded-lg text-white transition-colors hover:bg-white/10 focus:outline-none focus-visible:bg-white/10"
                        target="_blank" aria-label="Github">
                        <svg aria-hidden="true" class="w-5 h-5 fill-white" viewBox="0 0 24 24" fill="none"
                            xmlns="http://www.w3.org/2000/svg">
                            <path
                                d="M12.026 2C7.13295 1.99937 2.96183 5.54799 2.17842 10.3779C1.395 15.2079 4.23061 19.893 8.87302 21.439C9.37302 21.529 9.55202 21.222 9.55202 20.958C9.55202 20.721 9.54402 20.093 9.54102 19.258C6.76602 19.858 6.18002 17.92 6.18002 17.92C5.99733 17.317 5.60459 16.7993 5.07302 16.461C4.17302 15.842 5.14202 15.856 5.14202 15.856C5.78269 15.9438 6.34657 16.3235 6.66902 16.884C6.94195 17.3803 7.40177 17.747 7.94632 17.9026C8.49087 18.0583 9.07503 17.99 9.56902 17.713C9.61544 17.207 9.84055 16.7341 10.204 16.379C7.99002 16.128 5.66202 15.272 5.66202 11.449C5.64973 10.4602 6.01691 9.5043 6.68802 8.778C6.38437 7.91731 6.42013 6.97325 6.78802 6.138C6.78802 6.138 7.62502 5.869 9.53002 7.159C11.1639 6.71101 12.8882 6.71101 14.522 7.159C16.428 5.868 17.264 6.138 17.264 6.138C17.6336 6.97286 17.6694 7.91757 17.364 8.778C18.0376 9.50423 18.4045 10.4626 18.388 11.453C18.388 15.286 16.058 16.128 13.836 16.375C14.3153 16.8651 14.5612 17.5373 14.511 18.221C14.511 19.555 14.499 20.631 14.499 20.958C14.499 21.225 14.677 21.535 15.186 21.437C19.8265 19.8884 22.6591 15.203 21.874 10.3743C21.089 5.54565 16.9181 1.99888 12.026 2Z">
                            </path>
                        </svg>
                    </a>
                    <ClientOnly>
                        <NotificationsNotificationBell v-if="isAuth" />
                    </ClientOnly>
                    </div>
                    <CommonLanguageSelector />
                    <SearchDropdownContainer data-testid="profile-dropdown" dropdownId="nd-dropdown-profile"
                        dropdownContainerClass="absolute top-full right-0 z-50 min-w-60 mt-1">
                        <template #default>
                            <SearchDropdownMainButton
                                dropdownButtonClass="py-2 px-4 inline-flex w-full items-center gap-x-2 text-xs sm:text-xs font-semibold rounded-lg border hover:bg-black/5 hover:border-white/70 transition-all disabled:opacity-50 disabled:pointer-events-none text-white"
                                dropdownId="nd-dropdown-profile">
                                <UiBaseIcon :path="mdiAccountCircleOutline" />
                                {{ $t("navbar.buttons.profile") }}
                            </SearchDropdownMainButton>
                        </template>
                        <template #content>
                            <SearchDropdownContent :header="$t('navbar.buttons.profile')">
                                <ClientOnly>
                                    <NuxtLink v-if="isAuth" :to="localePath('/user/settings')" data-testid="nav-settings" :prefetch="false">
                                        <SearchDropdownItem :text="$t('navbar.buttons.settings')" :icon-path="mdiCogOutline" />
                                    </NuxtLink>
                                    <NuxtLink v-if="isAdmin" :to="localePath('/admin')" data-testid="nav-admin" :prefetch="false">
                                        <SearchDropdownItem :text="$t('navbar.buttons.admin')" :icon-path="mdiShieldCrownOutline" />
                                    </NuxtLink>
                                    <SearchDropdownItem v-if="!isAuth || isAuth == null" data-testid="nav-login" :icon-path="mdiLogin" @click="openLoginModal" :text="$t('navbar.buttons.login')" />
                                    <SearchDropdownItem
                                        data-testid="nav-theme-toggle"
                                        :icon-path="isLightTheme ? mdiWeatherNight : mdiWhiteBalanceSunny"
                                        :text="$t(isLightTheme ? 'navbar.buttons.darkMode' : 'navbar.buttons.lightMode')"
                                        @click="toggleTheme"
                                    />
                                    <div v-if="isAuth" class="nd-menu-divider" />
                                    <SearchDropdownItem v-if="isAuth" data-testid="nav-logout" :icon-path="mdiLogout" @click="logout" :text="$t('navbar.buttons.logout')" />
                                    <template #fallback>
                                        <SearchDropdownItem :icon-path="mdiLogin" @click="openLoginModal" :text="$t('navbar.buttons.login')" />
                                    </template>
                                </ClientOnly>
                            </SearchDropdownContent>
                        </template>
                    </SearchDropdownContainer>
                </div>
            </div>
        </nav>
    </header>

    <CommonBaseModal
        id="nd-nav-sidebar"
        data-testid="nav-menu"
        :open="isNavSidebarOpen"
        transition="nd-drawer"
        z-index-class="z-80"
        overlay-class="xl:hidden"
        panel-class="h-full max-w-xs w-full bg-surface border-s border-hairline"
        :label="$t('common.navigationMenu')"
        @close="closeNavSidebar"
    >

        <div class="flex justify-between items-center py-3 px-4 border-b border-hairline">
            <NuxtLink :to="localePath('/')" class="inline-flex items-center font-semibold text-gray-800 dark:text-white">
                <img src="/logo-38d6e06a.webp" class="h-7 mr-2.5 rounded-semi" :alt="$t('common.logoAlt')" />
                Nadeshiko
            </NuxtLink>
            <button type="button"
                class="size-8 inline-flex justify-center items-center rounded-full border border-transparent bg-gray-100 text-gray-800 hover:bg-gray-200 focus:outline-none focus:bg-gray-200 dark:bg-neutral-700 dark:hover:bg-neutral-600 dark:text-neutral-400 dark:focus:bg-neutral-600"
                :aria-label="$t('common.close')" @click="closeNavSidebar">
                <svg aria-hidden="true" class="shrink-0 size-4" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 6 6 18" />
                    <path d="m6 6 12 12" />
                </svg>
            </button>
        </div>

        <!-- The menu is taller than a phone screen (more so signed in, with admin), and the page behind is scroll
             locked: the drawer scrolls itself, without passing the scroll on to the page. -->
        <div class="flex flex-col h-[calc(100%-57px)] overflow-y-auto overscroll-contain" data-testid="nav-menu-body">
            <template v-if="activeNavGroup">
                <div class="flex items-center border-b border-hairline px-3 py-2.5">
                    <button
                        type="button"
                        data-testid="nav-category-back"
                        class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-semibold text-ink hover:bg-gray-100 dark:hover:bg-neutral-700 cursor-pointer"
                        @click="activeNavGroupKey = null"
                    >
                        <UiBaseIcon :path="mdiChevronLeft" :size="20" />
                        {{ $t(`navbar.menu.${activeNavGroup.key}`) }}
                    </button>
                </div>

                <div class="flex flex-col py-2">
                    <div v-for="section in menuSections(activeNavGroup)" :key="section.title ?? activeNavGroup.key" :class="{ contents: !section.title }">
                        <h3 v-if="section.title && section.title !== activeNavGroup.key" class="px-5 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">
                            {{ $t(`navbar.menu.${section.title}`) }}
                        </h3>
                        <template v-for="item in section.items" :key="item.key">
                            <button v-if="item.requiresAuth && !isAuth" type="button"
                                class="nd-sidebar-link flex w-full cursor-pointer items-start gap-3 px-5 py-2.5 text-start text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700"
                                @click="closeNavSidebar(); showLoginModal('mining')">
                                <UiBaseIcon :path="item.icon" :size="18" class="mt-0.5 shrink-0" />
                                <span class="min-w-0">
                                    <span class="flex items-center gap-1.5">
                                        {{ $t(`navbar.buttons.${item.key}`) }}
                                        <span v-if="item.beta" class="nd-beta">Beta</span>
                                    </span>
                                    <span class="block text-xs font-normal text-ink-muted">{{ $t(`navbar.descriptions.${item.key}`) }}</span>
                                </span>
                            </button>
                            <NuxtLink v-else
                                :to="localePath(item.to)"
                                class="nd-sidebar-link flex items-start gap-3 px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                                <UiBaseIcon :path="item.icon" :size="18" class="mt-0.5 shrink-0" />
                                <span class="min-w-0">
                                    <span class="flex items-center gap-1.5">
                                        {{ $t(`navbar.buttons.${item.key}`) }}
                                        <span v-if="item.beta" class="nd-beta">Beta</span>
                                        <ClientOnly>
                                            <span v-if="item.pollDot && hasPendingPoll" class="size-1.5 rounded-full bg-brand" />
                                        </ClientOnly>
                                    </span>
                                    <span class="block text-xs font-normal text-ink-muted">{{ $t(`navbar.descriptions.${item.key}`) }}</span>
                                </span>
                            </NuxtLink>
                        </template>
                    </div>
                </div>
            </template>

            <template v-else>
                <div class="px-4 py-3 border-b border-hairline">
                    <div class="relative">
                        <input v-model="sidebarSearch" v-on="sidebarEnterSubmit"
                            class="nd-input pl-9"
                            :placeholder="$t('common.searchAnything')" />
                        <UiBaseIcon :path="mdiMagnify" :size="16"
                            class="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 pointer-events-none" />
                    </div>
                </div>

                <div class="flex flex-col py-2">
                    <template v-for="group in groups" :key="group.key">
                        <NuxtLink v-if="group.to" :to="localePath(group.to)" :data-testid="`nav-${group.key}-mobile`" :prefetch="false"
                            class="nd-sidebar-link flex items-center gap-3 px-5 py-3 text-sm font-medium text-ink">
                            <UiBaseIcon :path="mdiViewDashboardOutline" size="18" />{{ $t(`navbar.menu.${group.key}`) }}
                        </NuxtLink>
                        <button
                            v-else
                            type="button"
                            :data-testid="`nav-category-${group.key}`"
                            class="nd-sidebar-link flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-3 text-start text-sm font-semibold text-gray-800 hover:bg-gray-100 dark:text-neutral-200 dark:hover:bg-neutral-700"
                            @click="activeNavGroupKey = group.key"
                        >
                            <span class="flex items-center gap-3">
                                <UiBaseIcon v-if="navGroupIcons[group.key]" :path="navGroupIcons[group.key]!" :size="18" class="shrink-0 text-ink-muted" />
                                {{ $t(`navbar.menu.${group.key}`) }}
                                <ClientOnly>
                                    <span v-if="groupHasPollDot(group)" class="size-1.5 rounded-full bg-brand" />
                                </ClientOnly>
                            </span>
                            <UiBaseIcon :path="mdiChevronRight" :size="18" class="shrink-0 text-ink-faint" />
                        </button>
                    </template>
                    <div class="nd-menu-divider my-2" />
                    <NuxtLink to="/docs/api/index.html" external data-testid="nav-api-mobile"
                        class="nd-sidebar-link flex items-center gap-3 px-5 py-3 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                        <UiBaseIcon :path="mdiCodeTags" :size="18" class="shrink-0 text-ink-muted" />
                        {{ $t("navbar.buttons.api") }}
                    </NuxtLink>
                    <NuxtLink :to="localePath('/plus')" data-testid="nav-plus-mobile"
                        class="nd-sidebar-link flex items-center gap-3 px-5 py-3 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                        <UiBaseIcon :path="mdiHeartOutline" :size="18" class="shrink-0 text-ink-muted" />
                        {{ $t("navbar.buttons.supporters") }}
                    </NuxtLink>
                </div>

                <div class="border-t border-hairline py-2">
                    <ClientOnly>
                        <template v-if="isAuth">
                            <NuxtLink :to="localePath('/user/settings')"
                                class="nd-sidebar-link flex items-center gap-3 px-5 py-3 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                                <UiBaseIcon :path="mdiCogOutline" :size="18" class="shrink-0 text-ink-muted" />
                                {{ $t('navbar.buttons.settings') }}
                            </NuxtLink>
                            <NuxtLink v-if="isAdmin" :to="localePath('/admin')" data-testid="nav-admin-mobile"
                                class="nd-sidebar-link flex items-center gap-3 px-5 py-3 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                                <UiBaseIcon :path="mdiShieldCrownOutline" :size="18" class="shrink-0 text-ink-muted" />
                                {{ $t('navbar.buttons.admin') }}
                            </NuxtLink>
                        </template>
                        <!-- The floating button is hidden below `sm`, so on a phone this
                             is the way into the feedback panel. -->
                        <button type="button" data-testid="feedback-nav-link" aria-haspopup="dialog"
                            @click="openFeedbackPanel"
                            class="nd-sidebar-link flex items-center gap-3 px-5 py-3 w-full text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                            <UiBaseIcon :path="mdiMessageTextOutline" :size="18" class="shrink-0 text-ink-muted" />
                            {{ $t("feedback.open") }}
                        </button>
                        <button type="button" v-if="!isAuth" @click="openLoginModal"
                            class="nd-sidebar-link flex items-center gap-3 px-5 py-3 w-full text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                            <UiBaseIcon :path="mdiLogin" :size="18" class="shrink-0 text-ink-muted" />
                            {{ $t('navbar.buttons.login') }}
                        </button>
                        <button type="button" @click="toggleTheme"
                            class="nd-sidebar-link flex items-center gap-3 px-5 py-3 w-full text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                            <UiBaseIcon :path="isLightTheme ? mdiWeatherNight : mdiWhiteBalanceSunny" :size="18" class="shrink-0 text-ink-muted" />
                            {{ $t(isLightTheme ? 'navbar.buttons.darkMode' : 'navbar.buttons.lightMode') }}
                        </button>
                        <button type="button" v-if="isAuth" @click="logout"
                            class="nd-sidebar-link flex items-center gap-3 px-5 py-3 w-full text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700">
                            <UiBaseIcon :path="mdiLogout" :size="18" class="shrink-0 text-ink-muted" />
                            {{ $t('navbar.buttons.logout') }}
                        </button>
                        <template #fallback>
                            <button type="button"
                                class="nd-sidebar-link flex items-center gap-3 px-5 py-3 w-full text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-700"
                            >
                                <UiBaseIcon :path="mdiLogin" :size="18" />
                                {{ $t('navbar.buttons.login') }}
                            </button>
                        </template>
                    </ClientOnly>
                </div>
            </template>

            <div class="mt-auto border-t border-hairline py-3 px-5">
                <div class="flex items-center justify-between">
                    <div class="flex items-center gap-3">
                        <!-- biome-ignore lint/a11y/useAnchorContent: aria-label names the link; Biome 2.6 misses it in Vue templates -->
                        <a :href="DISCORD_INVITE_URL"
                            class="flex items-center justify-center size-9 rounded-lg text-gray-500 hover:bg-gray-100 dark:text-neutral-400 dark:hover:bg-neutral-700"
                            target="_blank" aria-label="Discord">
                            <svg aria-hidden="true" class="w-5 h-5 fill-current" xmlns="http://www.w3.org/2000/svg"
                                xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 -25 260 260" version="1.1">
                                <g>
                                    <path
                                        d="M216.856339,16.5966031 C200.285002,8.84328665 182.566144,3.2084988 164.041564,0 C161.766523,4.11318106 159.108624,9.64549908 157.276099,14.0464379 C137.583995,11.0849896 118.072967,11.0849896 98.7430163,14.0464379 C96.9108417,9.64549908 94.1925838,4.11318106 91.8971895,0 C73.3526068,3.2084988 55.6133949,8.86399117 39.0420583,16.6376612 C5.61752293,67.146514 -3.4433191,116.400813 1.08711069,164.955721 C23.2560196,181.510915 44.7403634,191.567697 65.8621325,198.148576 C71.0772151,190.971126 75.7283628,183.341335 79.7352139,175.300261 C72.104019,172.400575 64.7949724,168.822202 57.8887866,164.667963 C59.7209612,163.310589 61.5131304,161.891452 63.2445898,160.431257 C105.36741,180.133187 151.134928,180.133187 192.754523,160.431257 C194.506336,161.891452 196.298154,163.310589 198.110326,164.667963 C191.183787,168.842556 183.854737,172.420929 176.223542,175.320965 C180.230393,183.341335 184.861538,190.991831 190.096624,198.16893 C211.238746,191.588051 232.743023,181.531619 254.911949,164.955721 C260.227747,108.668201 245.831087,59.8662432 216.856339,16.5966031 Z M85.4738752,135.09489 C72.8290281,135.09489 62.4592217,123.290155 62.4592217,108.914901 C62.4592217,94.5396472 72.607595,82.7145587 85.4738752,82.7145587 C98.3405064,82.7145587 108.709962,94.5189427 108.488529,108.914901 C108.508531,123.290155 98.3405064,135.09489 85.4738752,135.09489 Z M170.525237,135.09489 C157.88039,135.09489 147.510584,123.290155 147.510584,108.914901 C147.510584,94.5396472 157.658606,82.7145587 170.525237,82.7145587 C183.391518,82.7145587 193.761324,94.5189427 193.539891,108.914901 C193.539891,123.290155 183.391518,135.09489 170.525237,135.09489 Z"
                                        fill-rule="nonzero"></path>
                                </g>
                            </svg>
                        </a>
                        <!-- biome-ignore lint/a11y/useAnchorContent: aria-label names the link; Biome 2.6 misses it in Vue templates -->
                        <a href="https://github.com/Natsume-197/Nadeshiko"
                            class="flex items-center justify-center size-9 rounded-lg text-gray-500 hover:bg-gray-100 dark:text-neutral-400 dark:hover:bg-neutral-700"
                            target="_blank" aria-label="Github">
                            <svg aria-hidden="true" class="w-5 h-5 fill-current" viewBox="0 0 24 24" fill="none"
                                xmlns="http://www.w3.org/2000/svg">
                                <path
                                    d="M12.026 2C7.13295 1.99937 2.96183 5.54799 2.17842 10.3779C1.395 15.2079 4.23061 19.893 8.87302 21.439C9.37302 21.529 9.55202 21.222 9.55202 20.958C9.55202 20.721 9.54402 20.093 9.54102 19.258C6.76602 19.858 6.18002 17.92 6.18002 17.92C5.99733 17.317 5.60459 16.7993 5.07302 16.461C4.17302 15.842 5.14202 15.856 5.14202 15.856C5.78269 15.9438 6.34657 16.3235 6.66902 16.884C6.94195 17.3803 7.40177 17.747 7.94632 17.9026C8.49087 18.0583 9.07503 17.99 9.56902 17.713C9.61544 17.207 9.84055 16.7341 10.204 16.379C7.99002 16.128 5.66202 15.272 5.66202 11.449C5.64973 10.4602 6.01691 9.5043 6.68802 8.778C6.38437 7.91731 6.42013 6.97325 6.78802 6.138C6.78802 6.138 7.62502 5.869 9.53002 7.159C11.1639 6.71101 12.8882 6.71101 14.522 7.159C16.428 5.868 17.264 6.138 17.264 6.138C17.6336 6.97286 17.6694 7.91757 17.364 8.778C18.0376 9.50423 18.4045 10.4626 18.388 11.453C18.388 15.286 16.058 16.128 13.836 16.375C14.3153 16.8651 14.5612 17.5373 14.511 18.221C14.511 19.555 14.499 20.631 14.499 20.958C14.499 21.225 14.677 21.535 15.186 21.437C19.8265 19.8884 22.6591 15.203 21.874 10.3743C21.089 5.54565 16.9181 1.99888 12.026 2Z">
                                </path>
                            </svg>
                        </a>
                    </div>
                    <CommonLanguageSelector test-id="language-selector-mobile" drop-up />
                </div>
            </div>
        </div>
    </CommonBaseModal>
</template>
