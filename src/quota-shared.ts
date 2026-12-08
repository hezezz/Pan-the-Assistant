export type QuotaMode = 'sample' | 'live';
export type QuotaStatus = 'ok' | 'stale' | 'unavailable';
export type QuotaPose = 'calm' | 'sad' | 'crying' | 'happy' | 'waiting';

export type SampleScenarioId =
  | 'healthy'
  | 'boundary_21'
  | 'low'
  | 'tiny'
  | 'exhausted'
  | 'refill'
  | 'count_only'
  | 'unavailable';

export interface QuotaBucket {
  id: string;
  modelGroup: string;
  window: string;
  unit: 'percent' | 'count';
  remainingPercent: number | null;
  remainingCount: number | null;
  limitCount: number | null;
  resetAt: string | null;
  lastRefreshedAt: string;
}

export interface QuotaSnapshot {
  mode: QuotaMode;
  scenario?: SampleScenarioId;
  status: QuotaStatus;
  statusReason?: string;
  buckets: QuotaBucket[];
  selectedBucketId: string | null;
  refreshedAt: string | null;
  cliVersion?: string;
}

export interface SampleScenarioMeta {
  id: SampleScenarioId;
  label: string;
  description: string;
}

export const SAMPLE_SCENARIOS: readonly SampleScenarioMeta[] = [
  { id: 'healthy', label: 'Healthy (68%)', description: 'Comfortable balance across windows' },
  { id: 'boundary_21', label: 'Just Calm (21%)', description: 'Just above the 20% sad threshold' },
  { id: 'low', label: 'Low Quota (20%)', description: 'At 20% — triggers Sad pose' },
  { id: 'tiny', label: 'Tiny (<1%)', description: '0.4% left — shows <1%, not exhausted' },
  { id: 'exhausted', label: 'Exhausted (0%)', description: 'Zero remaining — triggers Crying sequence' },
  { id: 'refill', label: 'Confirmed Refill', description: 'New reset window + higher quota — Happy hop' },
  { id: 'count_only', label: 'Count-only (14 left)', description: 'Positive count-only bucket — Calm pose' },
  { id: 'unavailable', label: 'Unavailable', description: 'No usable reading — Waiting pose' },
] as const;

export function buildSampleSnapshot(
  scenario: SampleScenarioId,
  nowMs: number = Date.now(),
  preferredBucketId?: string | null,
): QuotaSnapshot {
  const nowIso = new Date(nowMs).toISOString();
  const inMinutes = (m: number) => new Date(nowMs + m * 60_000).toISOString();

  if (scenario === 'unavailable') {
    return {
      mode: 'sample',
      scenario,
      status: 'unavailable',
      statusReason: 'Sample scenario: no usable quota reading.',
      buckets: [],
      selectedBucketId: null,
      refreshedAt: nowIso,
    };
  }

  let primary: QuotaBucket;
  if (scenario === 'healthy') {
    primary = {
      id: 'gemini-pro-5h',
      modelGroup: 'Gemini Pro',
      window: '5-hour window',
      unit: 'percent',
      remainingPercent: 68,
      remainingCount: null,
      limitCount: null,
      resetAt: inMinutes(135),
      lastRefreshedAt: nowIso,
    };
  } else if (scenario === 'boundary_21') {
    primary = {
      id: 'gemini-pro-5h',
      modelGroup: 'Gemini Pro',
      window: '5-hour window',
      unit: 'percent',
      remainingPercent: 21,
      remainingCount: null,
      limitCount: null,
      resetAt: inMinutes(54),
      lastRefreshedAt: nowIso,
    };
  } else if (scenario === 'low') {
    primary = {
      id: 'gemini-pro-5h',
      modelGroup: 'Gemini Pro',
      window: '5-hour window',
      unit: 'percent',
      remainingPercent: 20,
      remainingCount: null,
      limitCount: null,
      resetAt: inMinutes(42),
      lastRefreshedAt: nowIso,
    };
  } else if (scenario === 'tiny') {
    primary = {
      id: 'gemini-pro-5h',
      modelGroup: 'Gemini Pro',
      window: '5-hour window',
      unit: 'percent',
      remainingPercent: 0.4,
      remainingCount: null,
      limitCount: null,
      resetAt: inMinutes(18),
      lastRefreshedAt: nowIso,
    };
  } else if (scenario === 'exhausted') {
    primary = {
      id: 'gemini-pro-5h',
      modelGroup: 'Gemini Pro',
      window: '5-hour window',
      unit: 'percent',
      remainingPercent: 0,
      remainingCount: null,
      limitCount: null,
      resetAt: inMinutes(29),
      lastRefreshedAt: nowIso,
    };
  } else if (scenario === 'refill') {
    primary = {
      id: 'gemini-pro-5h',
      modelGroup: 'Gemini Pro',
      window: '5-hour window',
      unit: 'percent',
      remainingPercent: 100,
      remainingCount: null,
      limitCount: null,
      resetAt: inMinutes(300),
      lastRefreshedAt: nowIso,
    };
  } else {
    primary = {
      id: 'image-gen-daily',
      modelGroup: 'Image Generation',
      window: 'Daily limit',
      unit: 'count',
      remainingPercent: null,
      remainingCount: 14,
      limitCount: 20,
      resetAt: inMinutes(410),
      lastRefreshedAt: nowIso,
    };
  }

  const secondary: QuotaBucket = {
    id: 'gemini-flash-5h',
    modelGroup: 'Gemini Flash',
    window: '5-hour window',
    unit: 'percent',
    remainingPercent: scenario === 'exhausted' ? 12 : 86,
    remainingCount: null,
    limitCount: null,
    resetAt: inMinutes(scenario === 'refill' ? 300 : 112),
    lastRefreshedAt: nowIso,
  };

  const countBucket: QuotaBucket = {
    id: 'image-gen-daily',
    modelGroup: 'Image Generation',
    window: 'Daily limit',
    unit: 'count',
    remainingPercent: null,
    remainingCount: 14,
    limitCount: 20,
    resetAt: inMinutes(410),
    lastRefreshedAt: nowIso,
  };

  const buckets =
    scenario === 'count_only'
      ? [primary, secondary]
      : [primary, secondary, countBucket];

  const selectedBucketId =
    preferredBucketId && buckets.some((b) => b.id === preferredBucketId)
      ? preferredBucketId
      : buckets[0].id;

  return {
    mode: 'sample',
    scenario,
    status: 'ok',
    buckets,
    selectedBucketId,
    refreshedAt: nowIso,
  };
}

export function formatRemaining(bucket: QuotaBucket | null | undefined): string {
  if (!bucket) return '—';
  if (bucket.unit === 'count') {
    if (bucket.remainingCount === null || !Number.isFinite(bucket.remainingCount)) {
      return 'Unavailable';
    }
    const rem = Math.max(0, Math.floor(bucket.remainingCount));
    return bucket.limitCount !== null && Number.isFinite(bucket.limitCount)
      ? `${rem} / ${Math.floor(bucket.limitCount)}`
      : `${rem} left`;
  }
  if (bucket.remainingPercent === null || !Number.isFinite(bucket.remainingPercent)) {
    return 'Unavailable';
  }
  if (bucket.remainingPercent <= 0) return '0%';
  if (bucket.remainingPercent < 1) return '<1%';
  return `${Math.round(bucket.remainingPercent)}%`;
}

export function formatRemainingSpoken(bucket: QuotaBucket | null | undefined): string {
  if (!bucket) return 'unavailable';
  if (bucket.unit === 'count') {
    if (bucket.remainingCount === null) return 'unavailable';
    const rem = Math.max(0, Math.floor(bucket.remainingCount));
    return bucket.limitCount !== null
      ? `${rem} of ${Math.floor(bucket.limitCount)} remaining`
      : `${rem} remaining`;
  }
  if (bucket.remainingPercent === null) return 'unavailable';
  if (bucket.remainingPercent <= 0) return '0 percent left';
  if (bucket.remainingPercent < 1) return 'less than 1 percent left';
  return `${Math.round(bucket.remainingPercent)} percent left`;
}

export function formatCountdown(resetAt: string | null, nowMs: number = Date.now()): string {
  if (!resetAt) return 'Reset time unavailable';
  const targetMs = Date.parse(resetAt);
  if (Number.isNaN(targetMs)) return 'Reset time unavailable';
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'Awaiting refresh';

  const totalSec = Math.ceil(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m`;
  return `${secs}s`;
}

export function formatCountdownSpoken(resetAt: string | null, nowMs: number = Date.now()): string {
  if (!resetAt) return 'the reset time is unavailable';
  const targetMs = Date.parse(resetAt);
  if (Number.isNaN(targetMs)) return 'the reset time is unavailable';
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'it is awaiting a refresh';

  const totalMin = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0 && mins > 0) {
    return `it resets in ${hours} ${hours === 1 ? 'hour' : 'hours'} and ${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }
  if (hours > 0) {
    return `it resets in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `it resets in ${totalMin} ${totalMin === 1 ? 'minute' : 'minutes'}`;
}

export function isBucketExhausted(bucket: QuotaBucket | null | undefined): boolean {
  if (!bucket) return false;
  if (bucket.unit === 'count') {
    return bucket.remainingCount !== null && bucket.remainingCount <= 0;
  }
  return bucket.remainingPercent !== null && bucket.remainingPercent <= 0;
}

export function getQuotaNumericBalance(bucket: QuotaBucket | null | undefined): number | null {
  if (!bucket) return null;
  if (bucket.unit === 'count') return bucket.remainingCount;
  return bucket.remainingPercent;
}

export interface PoseTransition {
  pose: QuotaPose;
  triggerOneShot: 'happy' | 'crying' | null;
  label: string;
}

export function evaluateQuotaPose(
  snapshot: QuotaSnapshot,
  prevBucket: QuotaBucket | null,
  prevStatus: QuotaStatus | null,
): PoseTransition {
  if (snapshot.status === 'unavailable' || snapshot.status === 'stale') {
    return {
      pose: 'waiting',
      triggerOneShot: null,
      label: snapshot.status === 'stale' ? 'Stale data' : 'Quota unavailable',
    };
  }

  const bucket =
    snapshot.buckets.find((b) => b.id === snapshot.selectedBucketId) ??
    snapshot.buckets[0] ??
    null;

  if (!bucket) {
    return { pose: 'waiting', triggerOneShot: null, label: 'Quota unavailable' };
  }

  const sameBucket = prevBucket !== null && prevBucket.id === bucket.id && prevStatus === 'ok';
  const prevBalance = getQuotaNumericBalance(prevBucket);
  const curBalance = getQuotaNumericBalance(bucket);

  const isRefill =
    sameBucket &&
    prevBalance !== null &&
    curBalance !== null &&
    curBalance > prevBalance &&
    bucket.resetAt !== null &&
    prevBucket.resetAt !== null &&
    Date.parse(bucket.resetAt) > Date.parse(prevBucket.resetAt);

  if (isRefill) {
    return {
      pose: 'happy',
      triggerOneShot: 'happy',
      label: 'Quota refilled!',
    };
  }

  if (isBucketExhausted(bucket)) {
    const wasAlreadyExhausted = sameBucket && isBucketExhausted(prevBucket);
    return {
      pose: wasAlreadyExhausted ? 'sad' : 'crying',
      triggerOneShot: wasAlreadyExhausted ? null : 'crying',
      label: 'Quota exhausted',
    };
  }

  if (bucket.unit === 'count') {
    if (bucket.remainingCount !== null && bucket.remainingCount > 0) {
      return { pose: 'calm', triggerOneShot: null, label: 'Quota healthy' };
    }
    return { pose: 'waiting', triggerOneShot: null, label: 'Quota unavailable' };
  }

  if (bucket.remainingPercent === null) {
    return { pose: 'waiting', triggerOneShot: null, label: 'Quota unavailable' };
  }

  if (bucket.remainingPercent <= 20) {
    return { pose: 'sad', triggerOneShot: null, label: 'Quota running low' };
  }

  return { pose: 'calm', triggerOneShot: null, label: 'Quota healthy' };
}
