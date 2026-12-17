<script setup lang="ts">
import type { AnkiTemplate } from '~/utils/ankiCardPreview';
import AnkiCardFace from './AnkiCardFace.vue';
import AnkiPreviewLayout from './AnkiPreviewLayout.vue';

const props = defineProps<{
  card: AnkiTemplate;
  css: string;
  values: Map<string, string>;
  ordinal: number;
  images?: ReadonlyMap<string, string>;
}>();
const back = defineModel<boolean>('back', { required: true });
</script>

<template>
  <AnkiPreviewLayout v-model:back="back" :label="card.name">
    <!-- Extra toolbar controls from the caller, such as the card's sounds. -->
    <template #templates><slot name="tools" /></template>
    <template #default="{ night, expanded }">
      <AnkiCardFace v-bind="props" :back="back" :night="night" :class="expanded ? 'flex-1' : 'h-[clamp(18rem,50dvh,34rem)]'" />
    </template>
  </AnkiPreviewLayout>
</template>
