import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { QuotaBucket, QuotaSnapshot } from './quota-shared.js';

export * from './quota-shared.js';

const execFileAsync = promisify(execFile);

function resolveAgyBinary(): string {
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const candidate = path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'agy';
}

function formatWindowLabel(rawWindow: string, rawName?: string): string {
  const w = rawWindow.toLowerCase().trim();
  if (w === '5h') return '5-hour window';
  if (w === 'weekly') return 'Weekly window';
  if (w === 'daily') return 'Daily window';
  if (rawWindow) return rawWindow;
  return rawName || 'Current window';
}

function normalizeResetTime(resetRaw: unknown): string | null {
  if (typeof resetRaw === 'string') {
    const ms = Date.parse(resetRaw);
    // Treat Unix epoch 0 (1970-01-01T00:00:00Z) as unset / inactive window
    if (!Number.isNaN(ms) && ms > 86_400_000) {
      return new Date(ms).toISOString();
    }
  } else if (typeof resetRaw === 'number' && Number.isFinite(resetRaw) && resetRaw > 0) {
    const ms = resetRaw > 1e12 ? resetRaw : resetRaw * 1000;
    if (ms > 86_400_000) return new Date(ms).toISOString();
  }
  return null;
}

function parseBucketRow(
  row: Record<string, unknown>,
  fallbackGroup: string,
  index: number,
  nowIso: string,
): QuotaBucket | null {
  const modelGroup = String(
    row.modelGroup ?? row.model_group ?? row.model ?? fallbackGroup ?? `Model ${index + 1}`,
  ).trim();
  const windowRaw = String(
    row.window ?? row.quotaWindow ?? row.quota_window ?? row.period ?? '',
  ).trim();
  const nameRaw = typeof row.name === 'string' ? row.name.trim() : undefined;
  const window = formatWindowLabel(windowRaw, nameRaw);
  const id = String(
    row.id ??
      row.bucketId ??
      row.bucket_id ??
      `${modelGroup}-${window}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  );

  const pctRaw = row.remainingPercent ?? row.remaining_percent ?? row.remainingPercentage ?? row.percentRemaining;
  const fracRaw = row.remainingFraction ?? row.remaining_fraction ?? row.fractionRemaining;
  const countRaw = row.remainingCount ?? row.remaining_count ?? row.remaining;
  const limitRaw = row.limitCount ?? row.limit_count ?? row.limit ?? row.total;
  const resetRaw = row.resetAt ?? row.reset_at ?? row.resetTime ?? row.reset_time ?? null;

  let remainingPercent: number | null = null;
  if (typeof pctRaw === 'number' && Number.isFinite(pctRaw)) {
    remainingPercent = Math.max(0, Math.min(100, pctRaw));
  } else if (typeof fracRaw === 'number' && Number.isFinite(fracRaw)) {
    remainingPercent = Math.max(0, Math.min(100, fracRaw * 100));
  }
  const remainingCount =
    typeof countRaw === 'number' && Number.isFinite(countRaw) ? Math.max(0, countRaw) : null;
  const limitCount =
    typeof limitRaw === 'number' && Number.isFinite(limitRaw) ? Math.max(0, limitRaw) : null;

  if (remainingPercent === null && remainingCount === null) return null;

  return {
    id,
    modelGroup,
    window,
    unit: remainingPercent !== null ? 'percent' : 'count',
    remainingPercent,
    remainingCount,
    limitCount,
    resetAt: normalizeResetTime(resetRaw),
    lastRefreshedAt: nowIso,
  };
}

/**
 * Parses sanitized or live JSON from `agy usage --json` (CLI >= 1.5.22).
 * Supports Antigravity CLI's `command.data.groups[].buckets[]` shape as well as flat arrays.
 */
export function parseAgyUsageJson(raw: string, nowIso: string = new Date().toISOString()): QuotaBucket[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') return null;

  const root = parsed as Record<string, unknown>;
  const buckets: QuotaBucket[] = [];

  // 1. Official `agy usage --json` nested shape: command.data.groups[].buckets[]
  const cmd = root.command as Record<string, unknown> | undefined;
  const data = (cmd?.data ?? root.data ?? root) as Record<string, unknown> | undefined;
  const groups = Array.isArray(data?.groups) ? data.groups : null;

  if (groups) {
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      if (!grp || typeof grp !== 'object') continue;
      const grpObj = grp as Record<string, unknown>;
      const groupName = String(grpObj.name ?? `Group ${g + 1}`).trim();
      const grpBuckets = Array.isArray(grpObj.buckets) ? grpObj.buckets : [];
      for (let i = 0; i < grpBuckets.length; i++) {
        const item = grpBuckets[i];
        if (!item || typeof item !== 'object') continue;
        const parsedBucket = parseBucketRow(item as Record<string, unknown>, groupName, i, nowIso);
        if (parsedBucket) buckets.push(parsedBucket);
      }
    }
    return buckets.length > 0 ? buckets : null;
  }

  // 2. Flat array shapes
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(root.buckets)
      ? root.buckets
      : Array.isArray(root.quotas)
        ? root.quotas
        : Array.isArray(root.models)
          ? root.models
          : Array.isArray(root.usage)
            ? root.usage
            : null;

  if (!list || list.length === 0) return null;

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const fallbackGroup = String(row.name ?? `Model ${i + 1}`);
    const parsedBucket = parseBucketRow(row, fallbackGroup, i, nowIso);
    if (parsedBucket) buckets.push(parsedBucket);
  }

  return buckets.length > 0 ? buckets : null;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export class QuotaService {
  private lastLiveSnapshot: QuotaSnapshot | null = null;
  private inFlightLive: Promise<QuotaSnapshot> | null = null;

  async fetchLive(preferredBucketId?: string | null, signal?: AbortSignal): Promise<QuotaSnapshot> {
    if (this.inFlightLive) {
      return this.inFlightLive;
    }

    const run = this.executeLiveFetch(preferredBucketId, signal).finally(() => {
      this.inFlightLive = null;
    });
    this.inFlightLive = run;
    return run;
  }

  private async executeLiveFetch(preferredBucketId?: string | null, signal?: AbortSignal): Promise<QuotaSnapshot> {
    const nowIso = new Date().toISOString();
    const agyBin = resolveAgyBinary();
    let cliVersion: string | undefined;

    try {
      const ver = await execFileAsync(agyBin, ['--version'], {
        timeout: 4000,
        signal,
        windowsHide: true,
      });
      const match = String(ver.stdout || ver.stderr).match(/\d+\.\d+\.\d+/);
      if (match) cliVersion = match[0];
    } catch {
      return this.buildLiveError(
        'Antigravity CLI (`agy`) was not found or could not be executed.',
        cliVersion,
        preferredBucketId,
      );
    }

    if (cliVersion && compareSemver(cliVersion, '1.5.22') < 0) {
      return this.buildLiveError(
        `Antigravity CLI ${cliVersion} detected. Live quota requires CLI 1.5.22 or later.`,
        cliVersion,
        preferredBucketId,
      );
    }

    try {
      const { stdout } = await execFileAsync(agyBin, ['usage', '--json'], {
        timeout: 12000,
        signal,
        windowsHide: true,
      });
      const buckets = parseAgyUsageJson(stdout, nowIso);
      if (!buckets) {
        return this.buildLiveError(
          'Live quota returned an unrecognized format.',
          cliVersion,
          preferredBucketId,
        );
      }

      const selectedBucketId =
        preferredBucketId && buckets.some((b) => b.id === preferredBucketId)
          ? preferredBucketId
          : buckets[0].id;

      const snapshot: QuotaSnapshot = {
        mode: 'live',
        status: 'ok',
        buckets,
        selectedBucketId,
        refreshedAt: nowIso,
        cliVersion,
      };
      this.lastLiveSnapshot = snapshot;
      return snapshot;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Live quota command failed.';
      const reason =
        msg.includes('ETIMEDOUT') || msg.includes('killed')
          ? 'Live quota request timed out.'
          : 'Live quota is unavailable for this account or CLI session.';
      return this.buildLiveError(reason, cliVersion, preferredBucketId);
    }
  }

  private buildLiveError(
    reason: string,
    cliVersion: string | undefined,
    preferredBucketId?: string | null,
  ): QuotaSnapshot {
    if (this.lastLiveSnapshot && this.lastLiveSnapshot.buckets.length > 0) {
      const buckets = this.lastLiveSnapshot.buckets;
      const selectedBucketId =
        preferredBucketId && buckets.some((b) => b.id === preferredBucketId)
          ? preferredBucketId
          : this.lastLiveSnapshot.selectedBucketId;
      return {
        ...this.lastLiveSnapshot,
        status: 'stale',
        statusReason: reason,
        selectedBucketId,
        cliVersion,
      };
    }

    return {
      mode: 'live',
      status: 'unavailable',
      statusReason: reason,
      buckets: [],
      selectedBucketId: null,
      refreshedAt: null,
      cliVersion,
    };
  }
}
