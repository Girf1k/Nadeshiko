<script setup lang="ts">
import {
  mdiCardSearchOutline,
  mdiFileDocumentPlusOutline,
  mdiFormatListBulletedSquare,
  mdiMenuDown,
} from '@mdi/js';
import type { AddQuickAction } from '~/composables/useAddQuickAction';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();
const posthog = usePostHog();
const { quickAction, setQuickAction } = useAddQuickAction();

const draft = ref<AddQuickAction>(quickAction.value);

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) draft.value = quickAction.value;
  },
);

type OptionItem = {
  value: AddQuickAction;
  icon: string;
  labelKey: string;
  descriptionKey: string;
};

const options: OptionItem[] = [
  {
    value: 'menu',
    icon: mdiMenuDown,
    labelKey: 'searchpage.main.quickAction.options.menu.label',
    descriptionKey: 'searchpage.main.quickAction.options.menu.description',
  },
  {
    value: 'anki-last',
    icon: mdiFileDocumentPlusOutline,
    labelKey: 'searchpage.main.quickAction.options.ankiLast.label',
    descriptionKey: 'searchpage.main.quickAction.options.ankiLast.description',
  },
  {
    value: 'anki-search',
    icon: mdiCardSearchOutline,
    labelKey: 'searchpage.main.quickAction.options.ankiSearch.label',
    descriptionKey: 'searchpage.main.quickAction.options.ankiSearch.description',
  },
  {
    value: 'collection-last',
    icon: mdiFormatListBulletedSquare,
    labelKey: 'searchpage.main.quickAction.options.collectionLast.label',
    descriptionKey: 'searchpage.main.quickAction.options.collectionLast.description',
  },
];

const save = () => {
  setQuickAction(draft.value);
  posthog?.capture('add_quick_action_changed', { action: draft.value });
  emit('close');
};
</script>

<template>
  <CommonBaseModal
    data-testid="add-quick-action-modal"
    :open="open"
    labelledby="nd-add-quick-action-title"
    panel-class="w-full max-w-md mx-auto flex flex-col bg-background border border-hairline shadow-sm rounded-xl"
    @close="emit('close')"
  >
    <div class="nd-modal-header">
      <div>
        <h3 id="nd-add-quick-action-title" class="font-bold text-ink">
          {{ t('searchpage.main.quickAction.modalTitle') }}
        </h3>
        <p class="text-xs text-ink-faint mt-0.5">
          {{ t('searchpage.main.quickAction.modalSubtitle') }}
        </p>
      </div>
      <button
        type="button"
        class="inline-flex flex-shrink-0 justify-center items-center size-8 rounded-md text-ink-faint hover:text-ink-muted transition-colors"
        @click="emit('close')"
      >
        <span class="sr-only">{{ t('searchpage.main.quickAction.close') }}</span>
        <svg aria-hidden="true" class="size-3.5" viewBox="0 0 8 8" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M0.258 1.007a.75.75 0 011.06 0L3.612 3.653 6.258 1.007a.75.75 0 111.06 1.06L4.672 4.36l2.647 2.647a.75.75 0 11-1.06 1.06L3.612 5.42l-2.647 2.646a.75.75 0 11-1.06-1.06L2.553 4.36.258 2.067a.75.75 0 010-1.06z"
            fill="currentColor"
          />
        </svg>
      </button>
    </div>

    <fieldset class="p-4 space-y-2 border-0 m-0">
      <legend class="sr-only">{{ t('searchpage.main.quickAction.modalTitle') }}</legend>
      <label
        v-for="option in options"
        :key="option.value"
        :data-testid="`quick-action-option-${option.value}`"
        class="w-full text-left px-3 py-2.5 rounded-lg border transition-colors flex items-center gap-3 cursor-pointer"
        :class="
          draft === option.value
            ? 'border-accent bg-accent/10 text-ink'
            : 'border-hairline bg-transparent text-ink-muted hover:bg-control-hover hover:text-ink'
        "
      >
        <input
          v-model="draft"
          type="radio"
          name="nd-add-quick-action"
          :value="option.value"
          class="sr-only"
        />
        <UiBaseIcon :path="option.icon" w="w-5" h="h-5" size="20" class="shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="text-sm font-semibold text-ink">{{ t(option.labelKey) }}</div>
          <div class="text-xs text-ink-faint">{{ t(option.descriptionKey) }}</div>
        </div>
        <span
          class="size-4 rounded-full border flex items-center justify-center shrink-0"
          :class="draft === option.value ? 'border-accent' : 'border-hairline'"
          aria-hidden="true"
        >
          <span v-if="draft === option.value" class="size-2 rounded-full bg-accent" />
        </span>
      </label>
    </fieldset>

    <div class="flex justify-end items-center gap-x-2 py-3 px-4 border-t dark:border-modal-border">
      <button
        type="button"
        data-testid="quick-action-cancel"
        class="py-2 px-3 text-sm font-medium rounded-lg border border-hairline text-ink-muted hover:bg-control-hover"
        @click="emit('close')"
      >
        {{ t('searchpage.main.quickAction.cancel') }}
      </button>
      <button
        type="button"
        data-testid="quick-action-save"
        class="nd-btn-accent"
        @click="save"
      >
        {{ t('searchpage.main.quickAction.save') }}
      </button>
    </div>
  </CommonBaseModal>
</template>
