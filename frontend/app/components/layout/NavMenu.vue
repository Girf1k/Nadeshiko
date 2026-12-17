<script setup lang="ts">
import { menuSections, NAV_MENU, type NavMenuGroup } from '~/utils/navMenu';

/** The header's dropdowns on wide screens: each entry an icon, a name and one line about it. */
withDefaults(defineProps<{ groups?: NavMenuGroup[] }>(), { groups: () => NAV_MENU });
const { t } = useI18n();
const localePath = useLocalePath();
const { hasPendingPoll } = useOpenPolls();
const account = userStore();
const { openLoginModal } = useLoginModal();

function groupHasDot(group: NavMenuGroup) {
  return hasPendingPoll.value && menuSections(group).some(section => section.items.some(item => item.pollDot));
}
</script>

<template>
  <template v-for="group in groups" :key="group.key">
    <NuxtLink v-if="group.to" :to="localePath(group.to)" :data-testid="`nav-${group.key}`" :prefetch="false"
      class="text-sm font-semibold text-white transition-colors hover:text-white/80">
      {{ t(`navbar.menu.${group.key}`) }}
    </NuxtLink>
    <SearchDropdownContainer v-else
      :dropdown-id="`nd-nav-${group.key}`"
      open-on-hover
      :dropdown-container-class="group.sections?.length === 2
        ? 'absolute top-full left-0 z-50 mt-3 grid w-[40rem] grid-cols-2 p-1.5 whitespace-normal'
        : 'absolute top-full left-0 z-50 mt-3 w-80 p-1.5'"
    >
      <template #default>
        <SearchDropdownMainButton
          :dropdown-id="`nd-nav-${group.key}`"
          :test-id="`nav-menu-${group.key}`"
          dropdown-button-class="relative inline-flex items-center gap-1 text-sm font-semibold text-white transition-all duration-200 hover:text-opacity-80"
        >
          {{ t(`navbar.menu.${group.key}`) }}
          <ClientOnly>
            <span v-if="groupHasDot(group)" class="absolute -right-2 top-0 size-1.5 rounded-full bg-white" />
          </ClientOnly>
        </SearchDropdownMainButton>
      </template>
      <template #content>
        <div v-for="section in menuSections(group)" :key="section.title ?? group.key" :class="{ contents: !section.title }">
          <h3 v-if="section.title" class="nd-menu-header uppercase tracking-wide">{{ t(`navbar.menu.${section.title}`) }}</h3>
          <template v-for="item in section.items" :key="item.key">
            <button
              v-if="item.requiresAuth && !account.isLoggedIn"
              type="button"
              :data-testid="item.testId"
              class="flex w-full cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 text-start transition hover:bg-surface-hover"
              @click="openLoginModal('mining')"
            >
              <UiBaseIcon :path="item.icon" w="w-5" h="h-5" size="20" class="mt-0.5 shrink-0 text-ink-muted" />
              <span class="min-w-0">
                <span class="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  {{ t(`navbar.buttons.${item.key}`) }}
                  <span v-if="item.beta" class="nd-beta">Beta</span>
                </span>
                <span class="block text-xs text-ink-muted">{{ t(`navbar.descriptions.${item.key}`) }}</span>
              </span>
            </button>
            <NuxtLink
              v-else
              :to="localePath(item.to)"
              :data-testid="item.testId"
              class="flex items-start gap-3 rounded-lg px-3 py-2.5 transition hover:bg-surface-hover"
            >
              <UiBaseIcon :path="item.icon" w="w-5" h="h-5" size="20" class="mt-0.5 shrink-0 text-ink-muted" />
              <span class="min-w-0">
                <span class="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  {{ t(`navbar.buttons.${item.key}`) }}
                  <span v-if="item.beta" class="nd-beta">Beta</span>
                  <ClientOnly>
                    <span v-if="item.pollDot && hasPendingPoll" class="size-1.5 rounded-full bg-brand" />
                  </ClientOnly>
                </span>
                <span class="block text-xs text-ink-muted">{{ t(`navbar.descriptions.${item.key}`) }}</span>
              </span>
            </NuxtLink>
          </template>
        </div>
      </template>
    </SearchDropdownContainer>
  </template>
</template>
