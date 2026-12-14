export interface FollowUp {
  since: number;
  passed: number;
  total: number;
  latestFailed: boolean;
  before: boolean[];
  recent: boolean[];
}

export function rescueState(data?: FollowUp) {
  if (!data) return 'unavailable';
  if (!data.total) return 'waiting';
  const rate = data.passed / data.total;
  if (data.latestFailed || (data.total >= 3 && rate < 0.75)) return 'attention';
  if (data.total >= 5 && rate >= 0.9 && data.recent.slice(-3).every(Boolean)) return 'recovered';
  if (data.total >= 3 && data.before.length && rate > data.before.filter(Boolean).length / data.before.length) {
    return 'improving';
  }
  return 'monitoring';
}
