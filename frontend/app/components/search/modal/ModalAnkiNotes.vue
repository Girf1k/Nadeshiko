<script setup lang="ts">
import { mdiPlus } from '@mdi/js';
import { useI18n } from 'vue-i18n';
import type { SearchResult } from '~/types/search';
const { t } = useI18n();

type Props = {
  sentence: SearchResult | null;
  onClick: (result: SearchResult, id: number) => void;
};
const props = defineProps<Props>();
const emit = defineEmits<{ close: [] }>();

const inputVal = ref('');
const notes = ref<Array<{ noteId: number; value: string }>>([]);

const store = ankiStore();

const isLoading = ref(false);
const hasKeyField = computed(() => !!store.activeProfile?.key?.trim());

watch(
  () => props.sentence,
  async () => {
    const regex = /<em>(.*?)<\/em>/;
    const match = props.sentence?.segment.textJa.highlight?.match(regex);
    const matchedTerm = match?.[1];

    if (matchedTerm) {
      inputVal.value = matchedTerm;
    }

    await getNotesFromQuery();
  },
);

watch(hasKeyField, (hasKeyField) => {
  if (hasKeyField) {
    void getNotesFromQuery();
  } else {
    // Bumped as well as cleared: a lookup already on its way back would
    // otherwise refill the list the moment after it was emptied.
    latestLookup += 1;
    notes.value = [];
  }
});

/** Every keystroke starts a lookup; only the latest may populate a list whose selection writes to that Anki
 * note.
 */
let latestLookup = 0;

const getNotesFromQuery = async () => {
  if (!hasKeyField.value) return;
  const lookup = ++latestLookup;

  const currentKey = store.activeProfile?.key ?? '';

  const currentDeck = store.activeProfile?.deck ? `"deck:${store.activeProfile.deck}"` : '';

  const query = `${currentDeck} ${currentKey}:*${inputVal.value}*`;
  const found = await store.getNotesWithCurrentKey(query);
  if (lookup !== latestLookup) return;
  notes.value = found;
};

const handleInput = (event: Event) => {
  const target = event.target as HTMLInputElement | null;
  inputVal.value = target?.value ?? '';
  void getNotesFromQuery();
};

const handleSelectNote = (noteId: number) => {
  if (!props.sentence || !hasKeyField.value) {
    return;
  }
  props.onClick(props.sentence, noteId);
  emit('close');
};
</script>

<template>
  <CommonBaseModal
    data-testid="anki-notes-modal"
    :open="!!sentence"
    labelledby="nd-anki-notes-modal-title"
    overlay-class="items-center justify-center bg-fixed-scrim/40"
    panel-class="max-h-[calc(100%-3.5rem)] flex flex-col bg-background border border-hairline shadow-sm rounded-xl lg:max-w-3xl m-3 sm:mx-auto"
    @close="emit('close')">
        <div class="nd-modal-header">
          <h3 id="nd-anki-notes-modal-title" class="font-bold text-ink">
            {{ $t('anki.modal.title') }}
          </h3>
          <button type="button"
            class="inline-flex flex-shrink-0 justify-center items-center size-8 rounded-md text-ink-faint hover:text-ink-muted transition-colors text-sm"
            @click="emit('close')">
            <span class="sr-only">{{ $t('modalAnkiNotes.closeSrOnly') }}</span>
            <svg aria-hidden="true" class="size-3.5" width="8" height="8" viewBox="0 0 8 8" fill="none"
              xmlns="http://www.w3.org/2000/svg">
              <path
                d="M0.258206 1.00652C0.351976 0.912791 0.479126 0.860131 0.611706 0.860131C0.744296 0.860131 0.871447 0.912791 0.965207 1.00652L3.61171 3.65302L6.25822 1.00652C6.30432 0.958771 6.35952 0.920671 6.42052 0.894471C6.48152 0.868271 6.54712 0.854471 6.61352 0.853901C6.67992 0.853321 6.74572 0.865971 6.80722 0.891111C6.86862 0.916251 6.92442 0.953381 6.97142 1.00032C7.01832 1.04727 7.05552 1.1031 7.08062 1.16454C7.10572 1.22599 7.11842 1.29183 7.11782 1.35822C7.11722 1.42461 7.10342 1.49022 7.07722 1.55122C7.05102 1.61222 7.01292 1.6674 6.96522 1.71352L4.31871 4.36002L6.96522 7.00648C7.05632 7.10078 7.10672 7.22708 7.10552 7.35818C7.10442 7.48928 7.05182 7.61468 6.95912 7.70738C6.86642 7.80018 6.74102 7.85268 6.60992 7.85388C6.47882 7.85498 6.35252 7.80458 6.25822 7.71348L3.61171 5.06702L0.965207 7.71348C0.870907 7.80458 0.744606 7.85498 0.613506 7.85388C0.482406 7.85268 0.357007 7.80018 0.264297 7.70738C0.171597 7.61468 0.119017 7.48928 0.117877 7.35818C0.116737 7.22708 0.167126 7.10078 0.258206 7.00648L2.90471 4.36002L0.258206 1.71352C0.164476 1.61976 0.111816 1.4926 0.111816 1.36002C0.111816 1.22744 0.164476 1.10028 0.258206 1.00652Z"
                fill="currentColor" />
            </svg>
          </button>
        </div>
        <div class="overflow-y-auto">
          <div class="flex flex-row mx-auto">
            <div class="sm:mx-4 mx-auto flex flex-col">
              <div class="p-6 space-y-6 flex flex-col">
                <p class="text-base leading-relaxed text-ink-muted">
                  {{ $t('anki.modal.description') }}
                  <br />
                </p>
                <div class="mt-4">
                  <div class="flex justify-between items-center">
                    <div class="w-full space-y-3">
                      <UiCallout
                        v-if="isLoading"
                        variant="info"
                        :title="$t('accountSettings.anki.loading')"
                        role="alert">
                        <template #icon>
                          <div role="status" class="inline-flex items-center justify-center">
                            <svg aria-hidden="true"
                              class="inline size-5 text-white/30 animate-spin fill-white"
                              viewBox="0 0 100 101" fill="none" xmlns="http://www.w3.org/2000/svg">
                              <path
                                d="M100 50.5908C100 78.2051 77.6142 100.591 50 100.591C22.3858 100.591 0 78.2051 0 50.5908C0 22.9766 22.3858 0.59082 50 0.59082C77.6142 0.59082 100 22.9766 100 50.5908ZM9.08144 50.5908C9.08144 73.1895 27.4013 91.5094 50 91.5094C72.5987 91.5094 90.9186 73.1895 90.9186 50.5908C90.9186 27.9921 72.5987 9.67226 50 9.67226C27.4013 9.67226 9.08144 27.9921 9.08144 50.5908Z"
                                fill="currentColor" />
                              <path
                                d="M93.9676 39.0409C96.393 38.4038 97.8624 35.9116 97.0079 33.5539C95.2932 28.8227 92.871 24.3692 89.8167 20.348C85.8452 15.1192 80.8826 10.7238 75.2124 7.41289C69.5422 4.10194 63.2754 1.94025 56.7698 1.05124C51.7666 0.367541 46.6976 0.446843 41.7345 1.27873C39.2613 1.69328 37.813 4.19778 38.4501 6.62326C39.0873 9.04874 41.5694 10.4717 44.0505 10.1071C47.8511 9.54855 51.7191 9.52689 55.5402 10.0491C60.8642 10.7766 65.9928 12.5457 70.6331 15.2552C75.2735 17.9648 79.3347 21.5619 82.5849 25.841C84.9175 28.9121 86.7997 32.2913 88.1811 35.8758C89.083 38.2158 91.5421 39.6781 93.9676 39.0409Z"
                                fill="currentFill" />
                            </svg>
                            <span class="sr-only">{{ $t('accountSettings.anki.loading') }}</span>
                          </div>
                        </template>
                        <p>{{ $t('accountSettings.anki.loadingMessage') }}</p>
                      </UiCallout>

                      <UiCallout
                        v-if="!hasKeyField"
                        variant="danger"
                        :title="$t('anki.modal.validationError')"
                        role="alert">
                        <p>{{ $t('anki.modal.errorMessage') }}</p>
                        <ol class="mt-1.5 pl-5 list-disc">
                          <li>
                            {{ $t('anki.modal.errorTip') }}
                          </li>
                        </ol>
                      </UiCallout>
                    </div>
                  </div>
                </div>
                <input :value="inputVal" @input="handleInput"
                  lang="ja"
                  autocomplete="off"
                  class="nd-input text-xl disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="!hasKeyField"
                  :placeholder="$t('modalAnkiNotes.searchPlaceholder')" />

                <div class="mt-6">
                  <div class="border rounded-lg h-96 overflow-hidden dark:border-modal-border">
                    <table class="w-full divide-y bg-graypalid/20 divide-hairline">
                      <thead>
                        <tr class=" bg-input-background divide-hairline">
                          <th scope="col" class="py-3 text-center text-xs font-medium text-ink uppercase">
                            {{ $t('anki.modal.idColumn') }}
                          </th>
                          <th scope="col" class="py-3 text-center text-xs font-medium text-ink uppercase">
                            {{ store.activeProfile?.key || $t('anki.modal.keyColumn') }}
                          </th>
                          <th scope="col" class="py-3 text-center text-xs font-medium text-ink uppercase">
                          </th>
                        </tr>
                      </thead>

                      <tbody class="divide-y divide-hairline">
                        <tr v-for="note in notes" class="divide-gray-200 text-center dark:divide-white/20">
                          <td
                            class="w-2/12 py-4 whitespace-nowrap text-base text-center px-2 font-medium text-ink">
                            {{ note.noteId }}
                          </td>
                          <td lang="ja"
                            class="w-2/12 py-4 whitespace-nowrap text-base text-center px-2 font-medium text-ink">
                            {{ note.value }}
                          </td>
                          <td class="w-1/12">
                            <UiButtonPrimaryAction :disabled="!hasKeyField" @click="handleSelectNote(note.noteId)">
                              <UiBaseIcon :path="mdiPlus" />
                            </UiButtonPrimaryAction>
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    <section v-if="notes.length === 0" class="rounded-xl mx-auto">
                      <div class="flex items-center text-center h-96 dark:border-gray-700 bg-sgrayhover">
                        <div class="flex flex-col w-full max-w-sm px-4 mx-auto">
                          <div class="p-3 mx-auto bg-blue-100 rounded-full dark:bg-card-background">
                            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5"
                              stroke="currentColor" class="size-6">
                              <path stroke-linecap="round" stroke-linejoin="round"
                                d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                            </svg>
                          </div>
                          <h1 class="mt-3 text-lg text-ink">{{ $t('anki.modal.noCardsFound') }}</h1>
                          <p class="mt-2 text-ink-muted">
                            {{ $t('anki.modal.noCardsMessage') }}
                          </p>
                        </div>
                      </div>
                    </section>
                  </div>
                </div>

              </div>
            </div>
          </div>
        </div>
        <div class="flex justify-end items-center gap-x-2 py-3 px-4 border-t dark:border-modal-border">
          <button type="button"
            class="h-14 lg:h-12 py-3 px-4 inline-flex justify-center items-center gap-2 rounded-md border font-medium bg-sgray text-ink shadow-sm align-middle hover:bg-surface-hover transition-colors text-sm dark:border-modal-border hover:text-ink"
            @click="emit('close')">
            {{ t("batchSearch.close") }}
          </button>
        </div>
  </CommonBaseModal>
</template>
