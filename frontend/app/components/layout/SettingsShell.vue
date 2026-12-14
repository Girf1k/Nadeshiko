<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';
import { useDragScroll } from '~/composables/useDragScroll';

interface SectionLink {
  name: string;
  route: string;
  icon: string;
  badge?: number;
  trailingChevron?: boolean;
}

const props = defineProps<{
  title: string;
  label: string;
  activeTabRoute: string;
  groups: { title: string; tabs: SectionLink[] }[];
  wrapMobile?: boolean;
}>();
const emit = defineEmits<{ select: [] }>();
const localePath = useLocalePath();
const visibleTabs = computed(() => props.groups.flatMap(group => group.tabs));
const mobileTabsRef = ref<HTMLElement | null>(null);
useDragScroll(mobileTabsRef);

function scrollActiveTabIntoView() {
  if (props.wrapMobile) return;
  nextTick(() => {
    const container = mobileTabsRef.value;
    if (!container) return;
    // Use the marker rather than styling so restyling cannot break active-tab scrolling.
    const activeBtn = container.querySelector<HTMLElement>('[data-active-tab]');
    if (activeBtn) {
      activeBtn.scrollIntoView({ inline: 'center', block: 'nearest' });
    }
  });
}

onMounted(scrollActiveTabIntoView);
watch(() => props.activeTabRoute, scrollActiveTabIntoView);
</script>

<template>
  <div class="settings-shell mx-auto -mt-3 -mb-20 min-h-[calc(100vh-4rem)] text-ink md:flex">
    <aside class="settings-nav md:shrink-0 md:border-e md:border-line-subtle">
      <div class="px-3 pt-3 md:sticky md:top-0 md:max-h-dvh md:overflow-y-auto md:pt-7 md:pb-10">
        <p class="hidden px-2.5 pb-5 text-xl font-semibold tracking-tight md:block">{{ title }}</p>
        <slot name="search" />
        <nav :aria-label="label" class="hidden space-y-6 md:block">
          <div v-for="group in groups" :key="group.title" class="space-y-0.5">
            <p v-if="group.title" class="px-2.5 pb-1.5 text-[13px] font-medium text-ink-muted">{{ group.title }}</p>
            <NuxtLink v-for="tab in group.tabs" :key="tab.route" :to="localePath(tab.route)"
              class="nd-settings-nav-item" :class="{ active: activeTabRoute === tab.route }"
              :aria-current="activeTabRoute === tab.route ? 'page' : undefined" @click="emit('select')">
              <UiBaseIcon :path="tab.icon" size="18" class="nav-icon shrink-0" />
              <span class="min-w-0 whitespace-normal break-words leading-5">{{ tab.name }}</span>
              <span v-if="tab.badge && tab.badge > 0" class="nav-count ms-auto">{{ tab.badge }}</span>
              <UiBaseIcon v-if="tab.trailingChevron" :path="mdiChevronRight" size="16" class="ms-auto shrink-0 text-ink-faint" />
            </NuxtLink>
          </div>
        </nav>
        <nav ref="mobileTabsRef" :aria-label="label"
          class="mobile-settings-tabs -mx-3 flex select-none gap-1 px-3 py-2 md:hidden"
          :class="wrapMobile ? 'flex-wrap justify-center' : 'overflow-x-auto'">
          <NuxtLink v-for="tab in visibleTabs" :key="tab.route" :to="localePath(tab.route)"
            :data-active-tab="activeTabRoute === tab.route ? '' : undefined"
            :aria-current="activeTabRoute === tab.route ? 'page' : undefined"
            class="mobile-settings-tab inline-flex items-center gap-1.5 shrink-0 rounded-lg py-2 text-sm"
            :class="[wrapMobile ? 'px-2' : 'px-3', activeTabRoute === tab.route ? 'active font-medium text-ink' : 'text-ink-muted']"
            @click="emit('select')">{{ tab.name }}
            <span v-if="tab.badge && tab.badge > 0" class="nav-count ms-auto">{{ tab.badge }}</span>
          </NuxtLink>
        </nav>
      </div>
    </aside>

    <div class="min-w-0 flex-1 px-4 pb-20 pt-3 md:px-8 md:pt-7 xl:px-10">
      <div class="nd-settings-content mx-auto max-w-[78rem]">
        <slot />
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-shell {
  max-width: var(--page-max-width);
}
@media (min-width: 768px) {
  .settings-nav {
    width: clamp(14rem, 19vw, 20rem);
  }
}
.settings-nav .nd-settings-nav-item {
  min-height: 2.25rem;
  font-size: 0.9375rem;
  color: color-mix(in srgb, var(--ink) 65%, var(--ink-muted));
}
.settings-nav .nav-icon {
  color: var(--ink-muted);
}
.settings-nav .active {
  background: var(--surface-lift);
  color: var(--ink);
  font-weight: 600;
}
.settings-nav .active .nav-icon {
  color: var(--ink);
}
.nav-count {
  flex-shrink: 0;
  min-width: 1.375rem;
  padding-inline: 0.375rem;
  border-radius: 1rem;
  background: var(--lift-strong);
  color: var(--ink);
  text-align: center;
  font-size: 0.75rem;
  line-height: 1.375rem;
  font-variant-numeric: tabular-nums;
}
.settings-nav a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>
