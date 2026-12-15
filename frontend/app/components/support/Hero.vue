<script setup lang="ts">
import { mdiArrowDown } from '@mdi/js';
import { SUPPORT_TIERS } from '~/utils/supportTiers';

/**
 * The Supporters hook: headline on the left, a real i+1 search on a phone on the right.
 * The main button names the lowest price and jumps to the tier cards; the link under it leads to what is included.
 */

const { t } = useI18n();
const { formatUsdWhole } = useFormat();

function trackCta() {
  usePostHog()?.capture('supporters_cta_clicked', { source: 'hero' });
}

const lowestPrice = formatUsdWhole(Math.min(...SUPPORT_TIERS.map((tier) => tier.priceUsd)));

type SakuraPetal = {
  id: number;
  left: number;
  size: number;
  fallDuration: number;
  swayDuration: number;
  delay: number;
  sway: number;
  drift: number;
  spin: number;
  tilt: number;
  opacity: number;
  variant: 0 | 1 | 2;
  color: string;
};

const PETAL_COLORS = ['#ffd6e0', '#ffc4d4', '#ffb3c6', '#ffe4ec', '#f9a8c4'] as const;
const sakuraPetals = ref<SakuraPetal[]>([]);
let clearPetalsTimer: ReturnType<typeof setTimeout> | null = null;

onMounted(() => {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  let maxLifetimeMs = 0;
  sakuraPetals.value = Array.from({ length: 28 }, (_, i) => {
    const dir = Math.random() > 0.45 ? 1 : -1;
    const fallDuration = Number((4.6 + Math.random() * 3.6).toFixed(2));
    const delay = Number((Math.random() * 2.2).toFixed(2));
    maxLifetimeMs = Math.max(maxLifetimeMs, Math.ceil((fallDuration + delay) * 1000) + 250);
    return {
      id: i + 1,
      left: Math.round(Math.random() * 96 + 2),
      size: 8 + Math.round(Math.random() * 9),
      fallDuration,
      swayDuration: Number((2.0 + Math.random() * 1.8).toFixed(2)),
      delay,
      sway: Math.round(dir * (18 + Math.random() * 38)),
      drift: Math.round((Math.random() - 0.3) * 160),
      spin: Math.round(dir * (160 + Math.random() * 240)),
      tilt: Math.round((Math.random() > 0.5 ? 1 : -1) * (120 + Math.random() * 200)),
      opacity: Number((0.48 + Math.random() * 0.32).toFixed(2)),
      variant: Math.floor(Math.random() * 3) as 0 | 1 | 2,
      color: PETAL_COLORS[Math.floor(Math.random() * PETAL_COLORS.length)] ?? '#ffd6e0',
    };
  });

  clearPetalsTimer = setTimeout(() => {
    sakuraPetals.value = [];
    clearPetalsTimer = null;
  }, maxLifetimeMs);
});

onBeforeUnmount(() => {
  if (clearPetalsTimer) clearTimeout(clearPetalsTimer);
});
</script>

<template>
  <div class="relative overflow-hidden">
    <div v-if="sakuraPetals.length > 0" aria-hidden="true" class="pointer-events-none absolute inset-0 overflow-hidden">
      <span
        v-for="petal in sakuraPetals"
        :key="petal.id"
        class="nd-hero-sakura-fall absolute -top-8"
        :style="{
          left: `${petal.left}%`,
          animationDuration: `${petal.fallDuration}s`,
          animationDelay: `${petal.delay}s`,
          '--petal-drift': `${petal.drift}px`,
          '--petal-opacity': String(petal.opacity),
        }"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 20 24"
          class="nd-hero-sakura-sway block"
          :style="{
            width: `${petal.size}px`,
            height: `${Math.round(petal.size * 1.2)}px`,
            animationDuration: `${petal.swayDuration}s`,
            animationDelay: `${petal.delay}s`,
            '--petal-sway': `${petal.sway}px`,
            '--petal-spin': `${petal.spin}deg`,
            '--petal-tilt': `${petal.tilt}deg`,
          }"
        >
          <path
            v-if="petal.variant === 0"
            d="M10 22 C4 18 1 11 4 4.5 C5.6 1.2 8.2 1.5 10 5 C11.8 1.5 14.4 1.2 16 4.5 C19 11 16 18 10 22 Z"
            :fill="petal.color"
          />
          <path
            v-else-if="petal.variant === 1"
            d="M10 23 C5 18 3.5 10 6 4 C7.3 1.2 9.2 1.8 10.5 4.8 C12.2 1.8 14.5 2.4 15.5 6 C17 12 14.5 19 10 23 Z"
            :fill="petal.color"
          />
          <path
            v-else
            d="M9 21 C3.5 16.5 2 9.5 6 4 C8 1.5 11 2 13 5.5 C16.5 9.5 15 17 9 21 Z"
            :fill="petal.color"
          />
        </svg>
      </span>
    </div>

    <section
      class="relative mx-auto grid max-w-5xl items-center gap-14 px-4 pb-24 pt-12 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] md:pt-20"
      data-testid="support-hero"
    >
      <div class="text-center md:text-start">
        <!-- biome-ignore lint/a11y/noHeaderScope: vue-i18n scope, not a table header -->
        <i18n-t keypath="supporters.headline" tag="h1" scope="global" class="hero-in text-[2.5rem] font-bold leading-[1.08] tracking-[-0.035em] text-ink md:text-5xl lg:text-[3.5rem]">
          <template #accent>
            <span class="text-brand">{{ t('supporters.headlineAccent') }}</span>
          </template>
        </i18n-t>
        <p class="hero-in mx-auto mt-6 max-w-lg text-lg leading-relaxed text-ink-muted md:mx-0 md:text-xl" style="--hero-step: 1">
          {{ t('supporters.intro') }}
        </p>
        <div class="hero-in mt-9 flex flex-col items-center gap-3 md:items-start" style="--hero-step: 2">
          <a
            href="#support"
            data-testid="support-hero-price"
            class="inline-flex h-14 items-center rounded-full bg-brand-solid px-9 text-base font-semibold text-on-accent transition-colors hover:bg-brand-hover"
            @click="trackCta"
          >
            {{ t('supporters.hero.from', { price: lowestPrice }) }}
          </a>
          <a
            href="#smart-search"
            data-testid="support-hero-more"
            class="inline-flex items-center gap-1.5 px-2 text-sm font-semibold text-ink-muted transition-colors hover:text-ink"
          >
            {{ t('supporters.hero.more') }} <UiBaseIcon :path="mdiArrowDown" size="16" />
          </a>
        </div>
      </div>

    <div class="hero-in flex flex-col items-center" style="--hero-step: 3">
      <!-- Phone with the real search: bezel, side buttons and island drawn in CSS. -->
      <div class="phone relative w-[16.5rem] md:w-[18rem] lg:w-[19.5rem]">
        <span class="phone-button left-[-3px] top-[22%] h-10" aria-hidden="true" />
        <span class="phone-button left-[-3px] top-[32%] h-14" aria-hidden="true" />
        <span class="phone-button right-[-3px] top-[28%] h-20" aria-hidden="true" />
        <div class="phone-body rounded-[3rem] p-[0.6rem]">
          <div class="relative flex aspect-[1/2] flex-col overflow-hidden rounded-[2.45rem] bg-[#000]">
            <!-- Status bar: time, island, signal and battery -->
            <div
              class="relative flex h-9 shrink-0 items-center justify-between bg-[#ef5552] px-6 text-[11px] font-semibold text-[#fff]"
              aria-hidden="true"
            >
              <span>9:41</span>
              <span class="absolute left-1/2 top-[0.45rem] h-[1.35rem] w-[5.2rem] -translate-x-1/2 rounded-full bg-[#000]" />
              <span class="flex items-center gap-1.5">
                <span class="flex items-end gap-[2px]">
                  <span class="h-[4px] w-[3px] rounded-[1px] bg-[#fff]" />
                  <span class="h-[6px] w-[3px] rounded-[1px] bg-[#fff]" />
                  <span class="h-[8px] w-[3px] rounded-[1px] bg-[#fff]" />
                  <span class="h-[10px] w-[3px] rounded-[1px] bg-[#fff]" />
                </span>
                <span class="relative h-[10px] w-[20px] rounded-[3px] border border-[#fff]/70 p-[1px]">
                  <span class="block h-full w-3/4 rounded-[1px] bg-[#fff]" />
                </span>
              </span>
            </div>
            <img
              src="/assets/supporters/hero-smart.webp"
              :alt="t('support.smartSearch.heroAlt')"
              width="780"
              height="1560"
              class="min-h-0 w-full flex-1 object-cover object-top"
              data-testid="support-hero-shot"
            />
          </div>
        </div>
      </div>
    </div>
    </section>
  </div>
</template>

<style scoped>
.nd-hero-sakura-fall {
  opacity: 0;
  will-change: transform, opacity;
  animation: nd-hero-sakura-drop linear forwards;
}

.nd-hero-sakura-sway {
  will-change: transform;
  animation: nd-hero-sakura-flutter ease-in-out infinite alternate;
}

@keyframes nd-hero-sakura-drop {
  0% {
    opacity: 0;
    transform: translate3d(0, 0, 0);
  }
  10% {
    opacity: var(--petal-opacity);
  }
  78% {
    opacity: var(--petal-opacity);
  }
  100% {
    opacity: 0;
    transform: translate3d(var(--petal-drift), 720px, 0);
  }
}

@keyframes nd-hero-sakura-flutter {
  0% {
    transform: translate3d(calc(var(--petal-sway) * -1), 0, 0) rotateZ(0deg) rotateX(0deg);
  }
  100% {
    transform: translate3d(var(--petal-sway), 0, 0) rotateZ(var(--petal-spin)) rotateX(var(--petal-tilt));
  }
}
.hero-in {
  animation: hero-in 0.8s cubic-bezier(0.22, 1, 0.36, 1) both;
  animation-delay: calc(var(--hero-step, 0) * 120ms);
}
@keyframes hero-in {
  from {
    opacity: 0;
    transform: translateY(1.25rem);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.phone-body {
  background: linear-gradient(145deg, #3a3a3f, #111114 45%, #26262b);
  box-shadow:
    0 0 0 1px rgb(255 255 255 / 0.08) inset,
    0 30px 60px -20px rgb(0 0 0 / 0.45);
}
.phone-button {
  position: absolute;
  width: 3px;
  border-radius: 2px;
  background: #2a2a2e;
}
</style>
