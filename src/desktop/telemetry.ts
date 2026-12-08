import fs from 'node:fs';
import path from 'node:path';

export type TelemetryTier =
  | 'local-jarvis'
  | 'research'
  | 'skill'
  | 'connector'
  | 'ollama'
  | 'direct-api'
  | 'agy-cli';

export interface TelemetryEvent {
  ts: string;
  tier: TelemetryTier;
  latencyMs: number;
  ttsMs?: number;
  ttsCached?: boolean;
  queryPreview: string;
}

export interface TelemetrySummary {
  totalQueries: number;
  avgLatencyMs: number;
  localPercent: number;
  ttsCacheHitRate: number;
  slowestTier: string | null;
  byTier: Record<string, { count: number; avgMs: number }>;
  recent: TelemetryEvent[];
}

const DATA_DIR = path.join('C:\\Pan the Assistant', '.pan-data');
const TELEMETRY_PATH = path.join(DATA_DIR, 'telemetry.json');
const LOCAL_TIERS = new Set<TelemetryTier>(['local-jarvis', 'research', 'skill', 'ollama']);

let eventsCache: TelemetryEvent[] | null = null;

function loadEvents(): TelemetryEvent[] {
  if (eventsCache) return eventsCache;
  try {
    if (fs.existsSync(TELEMETRY_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TELEMETRY_PATH, 'utf8'));
      if (Array.isArray(parsed)) {
        eventsCache = parsed.slice(-100);
        return eventsCache;
      }
    }
  } catch {
    // ignore
  }
  eventsCache = [];
  return eventsCache;
}

function saveEvents(list: TelemetryEvent[]): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(TELEMETRY_PATH, JSON.stringify(list.slice(-100), null, 2), 'utf8');
  } catch {
    // ignore
  }
}

export function recordTelemetry(event: Omit<TelemetryEvent, 'ts'>): void {
  const list = loadEvents();
  list.push({
    ...event,
    ts: new Date().toISOString(),
    latencyMs: Math.max(0, Math.round(event.latencyMs)),
    queryPreview: event.queryPreview.slice(0, 60),
  });
  if (list.length > 100) list.splice(0, list.length - 100);
  saveEvents(list);
}

export function recordTtsTelemetry(ttsMs: number, cached: boolean): void {
  const list = loadEvents();
  const last = list[list.length - 1];
  if (last && last.ttsMs === undefined) {
    last.ttsMs = Math.max(0, Math.round(ttsMs));
    last.ttsCached = cached;
    saveEvents(list);
  }
}

export function getTelemetrySummary(): TelemetrySummary {
  const list = loadEvents();
  const totalQueries = list.length;
  if (totalQueries === 0) {
    return {
      totalQueries: 0,
      avgLatencyMs: 0,
      localPercent: 100,
      ttsCacheHitRate: 0,
      slowestTier: null,
      byTier: {},
      recent: [],
    };
  }

  let totalMs = 0;
  let localCount = 0;
  let ttsTotal = 0;
  let ttsHits = 0;
  const agg: Record<string, { count: number; totalMs: number }> = {};

  for (const e of list) {
    totalMs += e.latencyMs;
    if (LOCAL_TIERS.has(e.tier)) localCount++;
    if (e.ttsMs !== undefined) {
      ttsTotal++;
      if (e.ttsCached) ttsHits++;
    }
    if (!agg[e.tier]) agg[e.tier] = { count: 0, totalMs: 0 };
    agg[e.tier].count++;
    agg[e.tier].totalMs += e.latencyMs;
  }

  const byTier: Record<string, { count: number; avgMs: number }> = {};
  let slowestTier: string | null = null;
  let slowestAvg = -1;
  for (const [tier, v] of Object.entries(agg)) {
    const avgMs = Math.round(v.totalMs / v.count);
    byTier[tier] = { count: v.count, avgMs };
    if (avgMs > slowestAvg) {
      slowestAvg = avgMs;
      slowestTier = `${tier} (${avgMs}ms avg)`;
    }
  }

  return {
    totalQueries,
    avgLatencyMs: Math.round(totalMs / totalQueries),
    localPercent: Math.round((localCount / totalQueries) * 100),
    ttsCacheHitRate: ttsTotal > 0 ? Math.round((ttsHits / ttsTotal) * 100) : 0,
    slowestTier,
    byTier,
    recent: list.slice(-8).reverse(),
  };
}
