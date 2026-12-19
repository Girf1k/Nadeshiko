import { useVocabulary } from '~/composables/useVocabulary';
import { userStore } from '~/stores/auth';

export interface AdminPreviewTier {
  id: string;
  displayName: string;
  monthlyQuotaLimit: number;
  monthlyRequestBoosts: number;
  features: string[];
  isPatron: boolean;
}

interface TierPreviewResponse {
  activeTierId: string | null;
  tiers: AdminPreviewTier[];
}

/**
 * Browser-scoped admin tier simulation (`GET/POST /v1/admin/tier-preview`).
 * Lets an admin browse as Free (no Plus) or any configured tier without modifying their account or losing `/admin`.
 */
export function useAdminTierPreview() {
  const store = userStore();
  const requestFetch = useRequestFetch();
  const vocabulary = useVocabulary();
  const activeTierId = useState<string | null>('admin-tier-preview-id', () => null);
  const tiers = useState<AdminPreviewTier[]>('admin-tier-preview-tiers', () => []);
  const loaded = useState<boolean>('admin-tier-preview-loaded', () => false);
  const pending = useState<boolean>('admin-tier-preview-pending', () => false);

  const activeTier = computed<AdminPreviewTier | null>(() => {
    if (!activeTierId.value) return null;
    return (
      tiers.value.find((tier) => tier.id === activeTierId.value) ?? {
        id: activeTierId.value,
        displayName: activeTierId.value,
        monthlyQuotaLimit: 0,
        monthlyRequestBoosts: 0,
        features: [],
        isPatron: false,
      }
    );
  });

  async function load(force = false): Promise<void> {
    if (!store.isAdmin) {
      activeTierId.value = null;
      return;
    }
    if (loaded.value && !force) return;
    try {
      const res = await requestFetch<TierPreviewResponse>('/v1/admin/tier-preview');
      activeTierId.value = res.activeTierId;
      tiers.value = res.tiers;
      loaded.value = true;
    } catch {
      // Non-fatal: layout banners should never interrupt navigation.
    }
  }

  async function setTier(tierId: string | null, options: { reload?: boolean } = {}): Promise<boolean> {
    if (!store.isAdmin || pending.value) return false;
    pending.value = true;
    try {
      const res = await $fetch<{ activeTierId: string | null }>('/v1/admin/tier-preview', {
        method: 'POST',
        body: { tierId },
      });
      activeTierId.value = res.activeTierId;
      await vocabulary.loadOverview(true);
      if (options.reload && import.meta.client) {
        window.location.reload();
      } else {
        await refreshNuxtData();
      }
      return true;
    } finally {
      pending.value = false;
    }
  }

  return {
    activeTierId,
    activeTier,
    tiers,
    loaded,
    pending,
    load,
    setTier,
  };
}
