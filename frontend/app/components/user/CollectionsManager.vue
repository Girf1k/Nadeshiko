<script setup lang="ts">
import { mdiPlus, mdiDotsVertical, mdiPencilOutline, mdiDeleteOutline, mdiEyeOutline, mdiEyeOffOutline } from '@mdi/js';
import type { Collection } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';

const { t } = useI18n();
const { formatNumber, formatDate } = useFormat();

const sdk = useNadeshikoSdk();
const posthog = usePostHog();

// Distinguishes "you have no collections" from "we could not load them"; without
// it a failed fetch renders the same empty-state copy as a brand-new account.
const loadFailed = ref(false);

const { data: initialData, refresh: refreshCollections } = await useAsyncData(
  'settings-account-collections',
  async () => {
    const data = await sdk.listCollections({ take: 100 }).catch((error: unknown) => {
      handleApiError('collections:list-failed', error, { toastKey: false });
      loadFailed.value = true;
      return null;
    });
    return data?.collections ?? ([] as Collection[]);
  },
  {
    // Server-rendered, via `useNadeshikoSdk`: this is the reader's own data, and the
    // call now carries their session rather than the service key. It used to be
    // `server: false` for exactly that reason. The `/user/**` route guard runs
    // before setup, so this only ever executes for someone signed in.
    default: () => [] as Collection[],
  },
);

const retryLoad = async () => {
  loadFailed.value = false;
  await refreshCollections();
};

const collections = ref<Collection[]>(initialData.value);

// Still watched, for `refreshCollections()` after a create/rename/delete -- the
// SSR pass now seeds `collections` directly, but a refresh still replaces
// `initialData` underneath it.
watch(initialData, (data) => {
  collections.value = data ?? [];
});

const renameTarget = ref<Collection | null>(null);
const renameValue = ref('');
const isRenaming = ref(false);
const renameInput = ref<HTMLInputElement | null>(null);

const openRename = (collection: Collection) => {
  renameTarget.value = collection;
  renameValue.value = collection.name;
  // BaseModal focuses `[data-autofocus]` on open; only the pre-selection of the
  // current name is left to do here.
  nextTick(() => renameInput.value?.select());
};

const submitRename = async () => {
  if (!renameTarget.value || isRenaming.value || !renameValue.value.trim()) return;

  isRenaming.value = true;
  try {
    await sdk.updateCollection({
      collectionPublicId: renameTarget.value.publicId,
      name: renameValue.value.trim(),
    });

    const target = renameTarget.value;
    if (!target) return;
    const idx = collections.value.findIndex((c) => c.publicId === target.publicId);
    const item = collections.value[idx];
    if (item) item.name = renameValue.value.trim();

    useToastSuccess(t('accountSettings.collections.renamed'));
    renameTarget.value = null;
  } catch (error) {
    handleApiError('collections:rename-failed', error, { toastKey: 'accountSettings.collections.renameError' });
  } finally {
    isRenaming.value = false;
  }
};

const showCreateModal = ref(false);
const createName = ref('');
const isCreating = ref(false);

const openCreate = () => {
  createName.value = '';
  showCreateModal.value = true;
};

const submitCreate = async () => {
  if (isCreating.value || !createName.value.trim()) return;

  isCreating.value = true;
  try {
    const data = await sdk.createCollection({ name: createName.value.trim() });
    collections.value.unshift(data);

    posthog?.capture('collection_created');
    useToastSuccess(t('accountSettings.collections.createSuccess'));
    showCreateModal.value = false;
  } catch (error) {
    handleApiError('collections:create-failed', error, { toastKey: 'accountSettings.collections.createError' });
  } finally {
    isCreating.value = false;
  }
};

// Collections get Japanese names, so Enter here may be confirming an IME
// conversion rather than submitting -- see #399. Renaming is the one that
// really bites: `renameValue` still holds the old name at that point, so the
// confirming press would rename the collection to what it was already called
// and close the modal over the reader's typing.
const renameEnterSubmit = useEnterSubmit(submitRename);
const createEnterSubmit = useEnterSubmit(submitCreate);

const visibilityTarget = ref<Collection | null>(null);
const isTogglingVisibility = ref(false);

const openToggleVisibility = (collection: Collection) => {
  visibilityTarget.value = collection;
};

const submitToggleVisibility = async () => {
  if (!visibilityTarget.value || isTogglingVisibility.value) return;

  isTogglingVisibility.value = true;
  const newVisibility = visibilityTarget.value.visibility === 'PUBLIC' ? 'PRIVATE' : 'PUBLIC';
  try {
    await sdk.updateCollection({
      collectionPublicId: visibilityTarget.value.publicId,
      visibility: newVisibility,
    });

    const idx = collections.value.findIndex((c) => c.publicId === visibilityTarget.value?.publicId);
    const item = collections.value[idx];
    if (item) item.visibility = newVisibility;

    posthog?.capture('collection_visibility_changed', { new_visibility: newVisibility });
    useToastSuccess(t('accountSettings.collections.visibilityChanged'));
    visibilityTarget.value = null;
  } catch (error) {
    handleApiError('collections:visibility-update-failed', error, {
      toastKey: 'accountSettings.collections.visibilityError',
    });
  } finally {
    isTogglingVisibility.value = false;
  }
};

const deleteTarget = ref<Collection | null>(null);
const isDeleting = ref(false);

const openDelete = (collection: Collection) => {
  deleteTarget.value = collection;
};

const submitDelete = async () => {
  if (!deleteTarget.value || isDeleting.value) return;

  isDeleting.value = true;
  try {
    await sdk.deleteCollection(deleteTarget.value.publicId);

    collections.value = collections.value.filter((c) => c.publicId !== deleteTarget.value?.publicId);

    posthog?.capture('collection_deleted');
    useToastSuccess(t('accountSettings.collections.deleted'));
    deleteTarget.value = null;
  } catch (error) {
    handleApiError('collections:delete-failed', error, { toastKey: 'accountSettings.collections.deleteError' });
  } finally {
    isDeleting.value = false;
  }
};
</script>

<template>
  <section class="nd-settings-section">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 class="sr-only">{{ t('accountSettings.collections.title') }}</h2>
      <p v-if="collections.length > 0" class="text-sm text-ink-muted tabular-nums">
        {{ t('accountSettings.collections.count', { count: formatNumber(collections.length) }) }}
      </p>
      <span v-else />
      <button
        type="button"
        class="nd-btn-accent transition-colors"
        data-testid="create-collection-button"
        @click="openCreate"
      >
        <UiBaseIcon :path="mdiPlus" size="16" />
        {{ t('accountSettings.collections.createButton') }}
      </button>
    </div>

    <div class="nd-settings-group">
      <div class="nd-settings-item !py-0">
        <table v-if="collections.length > 0" class="nd-settings-table compact-settings-table collections-table" :aria-label="t('accountSettings.collections.title')">
          <thead>
            <tr>
              <th scope="col">{{ t('accountSettings.collections.table.name') }}</th>
              <th scope="col" class="w-[17%]">{{ t('accountSettings.collections.table.segments') }}</th>
              <th scope="col" class="w-[18%]">{{ t('accountSettings.collections.table.visibility') }}</th>
              <th scope="col" class="w-[19%] wide-column">{{ t('accountSettings.collections.table.created') }}</th>
              <th scope="col" class="w-[19%]">{{ t('accountSettings.collections.table.updated') }}</th>
              <th class="w-10" scope="col"><span class="sr-only">{{ t('accountSettings.account.manageMediaTableActions') }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="collection in collections"
              :key="collection.publicId"
              data-testid="collection-row"
            >
              <td class="min-w-0">
                <NuxtLink
                  :to="`/collection/${collection.publicId}`"
                  class="font-medium truncate block text-ink hover:text-brand transition-colors"
                >
                  {{ collection.name }}
                </NuxtLink>
              </td>
              <td class="tabular-nums">
                {{ formatNumber(collection.segmentCount ?? 0) }}<span class="compact-label ms-1"> {{ t('accountSettings.collections.table.segments').toLowerCase() }}</span>
              </td>
              <td class="visibility">
                <span
                  class="inline-block text-xs px-2 py-0.5 rounded-full"
                  :class="collection.visibility === 'PUBLIC'
                    ? 'bg-emerald-500/10 text-ink'
                    : 'bg-lift text-ink-muted'"
                >
                  {{ t(`accountSettings.collections.visibility.${collection.visibility}`) }}
                </span>
              </td>
              <td class="wide-column">
                {{ formatDate(collection.createdAt) }}
              </td>
              <td class="date-column">
                {{ formatDate(collection.updatedAt) }}
              </td>
              <td class="row-actions">
                <SearchDropdownContainer
                  :dropdown-id="`nd-collection-actions-${collection.publicId}`"
                  teleport
                  teleport-align="end"
                  dropdown-container-class="z-60 min-w-[10rem]"
                >
                  <SearchDropdownMainButton
                    :show-chevron="false"
                    test-id="collection-menu-toggle"
                    :aria-label="`${t('accountSettings.account.manageMediaTableActions')} · ${collection.name}`"
                    dropdown-button-class="nd-btn !size-9 !p-0"
                  >
                    <UiBaseIcon :path="mdiDotsVertical" size="18" />
                  </SearchDropdownMainButton>
                  <template #content>
                    <SearchDropdownItem
                      data-testid="collection-rename-action"
                      :text="t('accountSettings.collections.rename')"
                      :icon-path="mdiPencilOutline"
                      @click="openRename(collection)"
                    />
                    <SearchDropdownItem
                      data-testid="collection-visibility-action"
                      :text="collection.visibility === 'PUBLIC'
                        ? t('accountSettings.collections.makePrivate')
                        : t('accountSettings.collections.makePublic')"
                      :icon-path="collection.visibility === 'PUBLIC' ? mdiEyeOffOutline : mdiEyeOutline"
                      @click="openToggleVisibility(collection)"
                    />
                    <SearchDropdownItem
                      v-if="collection.type !== 'ANKI_EXPORT'"
                      data-testid="collection-delete-action"
                      danger
                      :text="t('accountSettings.collections.delete')"
                      :icon-path="mdiDeleteOutline"
                      @click="openDelete(collection)"
                    />
                  </template>
                </SearchDropdownContainer>
              </td>
            </tr>
          </tbody>
        </table>

        <div v-else-if="loadFailed" role="alert" class="flex flex-wrap items-center justify-between gap-2 py-4 text-sm" data-testid="collections-load-error">
          <p class="text-red-400">{{ t('accountSettings.collections.loadError') }}</p>
          <button
            type="button"
            class="nd-btn"
            @click="retryLoad"
          >
            {{ t('searchContainer.retryButton') }}
          </button>
        </div>

        <p v-else class="py-8 text-center text-ink-muted text-sm">{{ t('accountSettings.collections.noCollections') }}</p>
      </div>
    </div>

    <CommonBaseModal
      :open="!!renameTarget"
      labelledby="nd-collection-rename-title"
      panel-class="w-full max-w-md mx-4 rounded-xl bg-background border border-hairline shadow-xl"
      @close="renameTarget = null"
    >
      <div class="px-5 pt-5">
        <h3 id="nd-collection-rename-title" class="font-semibold text-ink">{{ t('accountSettings.collections.renameTitle') }}</h3>
      </div>
      <div class="p-5">
        <input
          id="nd-rename-input"
          ref="renameInput"
          v-model="renameValue"
          :aria-label="t('accountSettings.collections.nameLabel')"
          data-autofocus
          type="text"
          maxlength="100"
          class="nd-input"
          v-on="renameEnterSubmit"
        />
      </div>
      <div class="flex flex-wrap justify-end gap-2 px-5 pb-5">
        <button
          type="button"
          class="nd-btn"
          @click="renameTarget = null"
        >
          {{ t('accountSettings.collections.renameCancel') }}
        </button>
        <button
          type="button"
          data-testid="collection-rename-submit"
          :disabled="isRenaming || !renameValue.trim()"
          class="nd-btn-accent"
          @click="submitRename"
        >
          <span
            v-if="isRenaming"
            class="nd-spinner"
          />
          {{ t('accountSettings.collections.renameConfirm') }}
        </button>
      </div>
    </CommonBaseModal>

    <CommonBaseModal
      :open="showCreateModal"
      labelledby="nd-collection-create-title"
      panel-class="w-full max-w-md mx-4 rounded-xl bg-background border border-hairline shadow-xl"
      @close="showCreateModal = false"
    >
      <div class="px-5 pt-5">
        <h3 id="nd-collection-create-title" class="font-semibold text-ink">{{ t('accountSettings.collections.createTitle') }}</h3>
      </div>
      <div class="p-5">
        <label class="block text-sm text-ink-muted mb-1.5" for="nd-create-collection-input">{{ t('accountSettings.collections.nameLabel') }}</label>
        <input
          id="nd-create-collection-input"
          v-model="createName"
          data-autofocus
          type="text"
          maxlength="100"
          :placeholder="t('accountSettings.collections.namePlaceholder')"
          class="nd-input"
          v-on="createEnterSubmit"
        />
      </div>
      <div class="flex flex-wrap justify-end gap-2 px-5 pb-5">
        <button
          type="button"
          class="nd-btn"
          @click="showCreateModal = false"
        >
          {{ t('accountSettings.collections.renameCancel') }}
        </button>
        <button
          type="button"
          data-testid="collection-create-submit"
          :disabled="isCreating || !createName.trim()"
          class="nd-btn-accent"
          @click="submitCreate"
        >
          <span
            v-if="isCreating"
            class="nd-spinner"
          />
          {{ t('accountSettings.collections.createConfirm') }}
        </button>
      </div>
    </CommonBaseModal>

    <CommonBaseModal
      :open="!!visibilityTarget"
      labelledby="nd-collection-visibility-title"
      panel-class="w-full max-w-md mx-4 rounded-xl bg-background border border-hairline shadow-xl"
      @close="visibilityTarget = null"
    >
      <div class="px-5 pt-5">
        <h3 id="nd-collection-visibility-title" class="font-semibold text-ink">{{ t('accountSettings.collections.visibilityTitle') }}</h3>
      </div>
      <div class="p-5">
        <p v-if="visibilityTarget" class="text-sm text-ink-muted">
          {{ visibilityTarget.visibility === 'PUBLIC'
            ? t('accountSettings.collections.makePrivateMessage', { name: visibilityTarget.name })
            : t('accountSettings.collections.makePublicMessage', { name: visibilityTarget.name }) }}
        </p>
      </div>
      <div class="flex flex-wrap justify-end gap-2 px-5 pb-5">
        <button
          type="button"
          class="nd-btn"
          @click="visibilityTarget = null"
        >
          {{ t('accountSettings.collections.renameCancel') }}
        </button>
        <button
          type="button"
          :disabled="isTogglingVisibility"
          data-testid="collection-visibility-submit"
          class="nd-btn-accent"
          @click="submitToggleVisibility"
        >
          <span
            v-if="isTogglingVisibility"
            class="nd-spinner"
          />
          {{ t('accountSettings.collections.visibilityConfirm') }}
        </button>
      </div>
    </CommonBaseModal>

    <CommonBaseModal
      :open="!!deleteTarget"
      labelledby="nd-collection-delete-title"
      panel-class="w-full max-w-md mx-4 rounded-xl bg-background border border-hairline shadow-xl"
      @close="deleteTarget = null"
    >
      <div class="px-5 pt-5">
        <h3 id="nd-collection-delete-title" class="font-semibold text-ink">{{ t('accountSettings.collections.deleteTitle') }}</h3>
      </div>
      <div class="p-5">
        <p v-if="deleteTarget" class="text-sm text-ink-muted">
          {{ t('accountSettings.collections.deleteMessage', { name: deleteTarget.name }) }}
        </p>
      </div>
      <div class="flex flex-wrap justify-end gap-2 px-5 pb-5">
        <button
          type="button"
          class="nd-btn"
          @click="deleteTarget = null"
        >
          {{ t('accountSettings.collections.deleteCancel') }}
        </button>
        <button
          type="button"
          data-testid="collection-delete-submit"
          :disabled="isDeleting"
          class="nd-btn-accent"
          @click="submitDelete"
        >
          <span
            v-if="isDeleting"
            class="nd-spinner"
          />
          {{ t('accountSettings.collections.deleteConfirm') }}
        </button>
      </div>
    </CommonBaseModal>
  </section>
</template>
