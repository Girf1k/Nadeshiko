export interface RescueQuota {
  unlimited: boolean;
  allowed: boolean;
  remaining: number | null;
  limit: number;
  resetAtUtc: string;
}

type Operation = { action: 'reserve' | 'confirm' | 'release'; id: string };

export async function requestRescueQuota(operation?: Operation) {
  const quota = await $fetch<RescueQuota>('/v1/user/vocabulary/card-health/quota', {
    method: operation ? 'POST' : 'GET',
    body: operation,
    timeout: 6000,
    retry: 1,
    retryDelay: 300,
  });
  const { allowed, unlimited } = quota ?? {};
  if (typeof allowed !== 'boolean' || typeof unlimited !== 'boolean') {
    throw new Error('Invalid Card Health quota response');
  }
  return quota;
}
