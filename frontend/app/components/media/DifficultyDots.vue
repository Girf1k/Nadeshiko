<script setup lang="ts">
// An episode's or title's difficulty as one to three filled dots, with its name beside them when asked.

const props = defineProps<{ level: 'easy' | 'medium' | 'hard'; showLabel?: boolean }>();
const filled = computed(() => ({ easy: 1, medium: 2, hard: 3 })[props.level]);
</script>

<template>
  <span class="inline-flex items-center gap-2">
    <span
      class="inline-flex gap-[3px]"
      role="img"
      :aria-label="$t(`mediaEpisodes.difficulty.${level}`)"
      :title="$t(`mediaEpisodes.difficulty.${level}`)"
    >
      <span v-for="index in 3" :key="index" class="size-[7px] rounded-full" :class="index <= filled ? 'bg-ink' : 'bg-hairline'" />
    </span>
    <span v-if="showLabel">{{ $t(`mediaEpisodes.difficulty.${level}`) }}</span>
  </span>
</template>
