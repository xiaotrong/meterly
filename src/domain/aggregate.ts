import type { UsageRecord } from './types';
import { goTotalTokens } from './types';

export type ChartGranularity =
  | 'LAST_5H_HOURLY'
  | 'LAST_12H_10MIN'
  | 'LAST_24H_HOURLY'
  | 'TODAY_HOURLY'
  | 'YESTERDAY_HOURLY'
  | 'LAST_7D_DAILY'
  | 'LAST_30D_DAILY'
  | 'THIS_MONTH_DAILY'
  | 'CUSTOM_DAY_HOURLY'
  | 'CUSTOM_MONTH_DAILY'
  | 'CUSTOM_RANGE_DAILY';

export interface ModelBucket {
  cost: number;
  requests: number;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  pricedRequests: number;
}

export interface ChartBucket {
  ts: number;
  totalCost: number;
  totalRequests: number;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  byModel: Record<string, ModelBucket>;
  pricedRequests: number;
}

/**
 * Whether cache-read token data is actually available for this record set.
 * CommandCode's new API removed cacheReadInputTokens, so its records store
 * cacheReadTokens=0 with cacheReadReported=false — presenting that as a
 * verified "0% cache hit" would be false. Legacy rows (reported=undefined)
 * fall back to "any positive cache value" for CommandCode; OpenCode always
 * reports the field, so its (possibly zero) values are real.
 */
export function cacheDataAvailable(records: UsageRecord[], isCommandCode: boolean): boolean {
  if (records.some((r) => r.cacheReadReported === true)) return true;
  if (!isCommandCode) return true;
  return records.some((r) => r.cacheReadTokens > 0 || r.cacheWrite5mTokens > 0 || r.cacheWrite1hTokens > 0);
}

export function pricedOf(r: UsageRecord): number {
  return r.cost === null || r.cost === undefined ? 0 : r.requestCount;
}

function bucketOf(ts: number, records: UsageRecord[]): ChartBucket {
  const byModel: Record<string, ModelBucket> = {};
  let totalCost = 0, totalRequests = 0, inputTokens = 0, cacheHitTokens = 0, outputTokens = 0, pricedRequests = 0;
  for (const r of records) {
    const cost = r.cost ?? 0;
    totalCost += cost;
    totalRequests += r.requestCount;
    inputTokens += r.inputTokens;
    cacheHitTokens += r.cacheReadTokens;
    outputTokens += r.outputTokens;
    pricedRequests += pricedOf(r);
    const mb = (byModel[r.model] ??= { cost: 0, requests: 0, inputTokens: 0, cacheHitTokens: 0, outputTokens: 0, pricedRequests: 0 });
    mb.cost += cost;
    mb.requests += r.requestCount;
    mb.inputTokens += r.inputTokens;
    mb.cacheHitTokens += r.cacheReadTokens;
    mb.outputTokens += r.outputTokens;
    mb.pricedRequests += pricedOf(r);
  }
  return { ts, totalCost, totalRequests, inputTokens, cacheHitTokens, outputTokens, byModel, pricedRequests };
}

function groupBy<T>(items: T[], keyFn: (t: T) => number): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const it of items) {
    const k = keyFn(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

function offsetMs(offsetHours: number): number {
  return offsetHours * 3600000;
}

/** Floor a timestamp to the bucket start in the given fixed offset zone (UTC=0, UTC+8=8). */
export function floorToBucket(ts: number, intervalMs: number, offsetHours: number): number {
  const off = offsetMs(offsetHours);
  return Math.floor((ts + off) / intervalMs) * intervalMs - off;
}

export function aggregate10Min(records: UsageRecord[], offsetHours = 0): ChartBucket[] {
  return [...groupBy(records, (r) => floorToBucket(r.timeCreated, 600000, offsetHours)).entries()]
    .map(([ts, recs]) => bucketOf(ts, recs))
    .sort((a, b) => a.ts - b.ts);
}

export function aggregateHourly(records: UsageRecord[], offsetHours = 0): ChartBucket[] {
  return [...groupBy(records, (r) => floorToBucket(r.timeCreated, 3600000, offsetHours)).entries()]
    .map(([ts, recs]) => bucketOf(ts, recs))
    .sort((a, b) => a.ts - b.ts);
}

export function aggregateDaily(records: UsageRecord[], offsetHours = 0): ChartBucket[] {
  return [...groupBy(records, (r) => floorToBucket(r.timeCreated, 86400000, offsetHours)).entries()]
    .map(([ts, recs]) => bucketOf(ts, recs))
    .sort((a, b) => a.ts - b.ts);
}

const GRANULARITY_INTERVAL: Record<string, number> = {
  LAST_12H_10MIN: 600000,
  LAST_5H_HOURLY: 3600000,
  LAST_24H_HOURLY: 3600000,
  TODAY_HOURLY: 3600000,
  YESTERDAY_HOURLY: 3600000,
  CUSTOM_DAY_HOURLY: 3600000,
  LAST_7D_DAILY: 86400000,
  LAST_30D_DAILY: 86400000,
  THIS_MONTH_DAILY: 86400000,
  CUSTOM_MONTH_DAILY: 86400000,
  CUSTOM_RANGE_DAILY: 86400000,
};

export function fillGaps(buckets: ChartBucket[], granularity: string, from: number | null, to: number | null, now = Date.now()): ChartBucket[] {
  if (buckets.length === 0 || from === null) return buckets;
  const interval = GRANULARITY_INTERVAL[granularity] ?? 86400000;
  const end = to ?? Math.floor(now / interval) * interval;
  const byTs = new Map(buckets.map((b) => [b.ts, b]));
  const out: ChartBucket[] = [];
  let t = interval === 86400000 ? from : Math.floor(from / interval) * interval;
  // Guard against runaway ranges
  let guard = 0;
  while (t <= end && guard++ < 100000) {
    out.push(byTs.get(t) ?? { ts: t, totalCost: 0, totalRequests: 0, inputTokens: 0, cacheHitTokens: 0, outputTokens: 0, byModel: {}, pricedRequests: 0 });
    t += interval;
  }
  return out;
}

export interface ChartRangeOpts {
  customDayStartMs?: number;
  customMonthStartMs?: number;
  customFromMs?: number;
  customToMs?: number;
}

export function chartTimeRange(g: ChartGranularity, now: number, offsetHours: number, opts: ChartRangeOpts): [number | null, number | null] {
  const off = offsetMs(offsetHours);
  const localTodayStart = Math.floor((now + off) / 86400000) * 86400000 - off;
  const d = new Date(now + off);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - off;
  switch (g) {
    case 'LAST_12H_10MIN':
      return [now - 12 * 3600000, null];
    case 'LAST_5H_HOURLY':
      return [now - 5 * 3600000, null];
    case 'LAST_24H_HOURLY':
      return [now - 24 * 3600000, null];
    case 'TODAY_HOURLY':
      return [localTodayStart, localTodayStart + 86400000 - 1];
    case 'YESTERDAY_HOURLY':
      return [localTodayStart - 86400000, localTodayStart - 1];
    case 'LAST_7D_DAILY':
      return [localTodayStart - 6 * 86400000, localTodayStart + 86400000 - 1];
    case 'LAST_30D_DAILY':
      return [localTodayStart - 29 * 86400000, localTodayStart + 86400000 - 1];
    case 'THIS_MONTH_DAILY':
      return [monthStart, localTodayStart + 86400000 - 1];
    case 'CUSTOM_DAY_HOURLY': {
      const s = opts.customDayStartMs ?? localTodayStart;
      return [s, s + 86400000 - 1];
    }
    case 'CUSTOM_MONTH_DAILY': {
      const s = opts.customMonthStartMs ?? monthStart;
      const cd = new Date(s + off);
      const next = Date.UTC(cd.getUTCFullYear(), cd.getUTCMonth() + 1, 1) - off;
      return [s, next - 1];
    }
    case 'CUSTOM_RANGE_DAILY': {
      const f = opts.customFromMs ?? null;
      const t = opts.customToMs ?? null;
      return [f, t !== null ? t + 86400000 - 1 : null];
    }
  }
}

export function fallbackGranularity(g: ChartGranularity, isCcgo: boolean): ChartGranularity | null {
  switch (g) {
    case 'LAST_5H_HOURLY':
      return 'LAST_12H_10MIN';
    case 'LAST_12H_10MIN':
      return 'LAST_7D_DAILY';
    case 'LAST_7D_DAILY':
      return isCcgo ? 'THIS_MONTH_DAILY' : 'LAST_30D_DAILY';
    default:
      return null;
  }
}

export function aggregateForGranularity(g: ChartGranularity, records: UsageRecord[], offsetHours: number): ChartBucket[] {
  switch (g) {
    case 'LAST_12H_10MIN':
      return aggregate10Min(records, offsetHours);
    case 'LAST_7D_DAILY':
    case 'LAST_30D_DAILY':
    case 'THIS_MONTH_DAILY':
    case 'CUSTOM_MONTH_DAILY':
    case 'CUSTOM_RANGE_DAILY':
      return aggregateDaily(records, offsetHours);
    default:
      return aggregateHourly(records, offsetHours);
  }
}

// ---------- overview stats ----------

export interface OverviewStats {
  totalTokens: number;
  totalCost: number;
  totalCount: number;
  modelCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  cacheWriteTokensUnspecified: number;
  cacheWriteTokens: number;
  pricedRequests: number;
}

export function recordTotalByScope(r: UsageRecord, scope: string): number {
  if (scope.startsWith('opencode-logs:')) return r.totalTokens ?? goTotalTokens(r);
  return r.inputTokens + r.cacheReadTokens + r.outputTokens;
}

export function computeOverview(records: UsageRecord[], scope: string): OverviewStats | null {
  if (records.length === 0) return null;
  const sum = (f: (r: UsageRecord) => number) => records.reduce((a, r) => a + f(r), 0);
  const cacheWrite5 = sum((r) => r.cacheWrite5mTokens);
  const cacheWrite1 = sum((r) => r.cacheWrite1hTokens);
  const cacheWriteUn = sum((r) => r.cacheWriteTokensUnspecified ?? 0);
  return {
    totalTokens: sum((r) => recordTotalByScope(r, scope)),
    totalCost: sum((r) => r.cost ?? 0),
    totalCount: sum((r) => r.requestCount),
    modelCount: new Set(records.map((r) => r.model)).size,
    inputTokens: sum((r) => r.inputTokens),
    outputTokens: sum((r) => r.outputTokens),
    reasoningTokens: sum((r) => r.reasoningTokens),
    cacheReadTokens: sum((r) => r.cacheReadTokens),
    cacheWrite5mTokens: cacheWrite5,
    cacheWrite1hTokens: cacheWrite1,
    cacheWriteTokensUnspecified: cacheWriteUn,
    cacheWriteTokens: cacheWrite5 + cacheWrite1 + cacheWriteUn,
    pricedRequests: sum(pricedOf),
  };
}

export interface ModelStats {
  model: string;
  totalTokens: number;
  totalCost: number;
  count: number;
  pricedRequests: number;
}

export function computeModelStats(records: UsageRecord[]): ModelStats[] {
  const by = new Map<string, UsageRecord[]>();
  for (const r of records) {
    const arr = by.get(r.model);
    if (arr) arr.push(r);
    else by.set(r.model, [r]);
  }
  return [...by.entries()]
    .map(([model, recs]) => ({
      model,
      totalTokens: recs.reduce((a, r) => a + (r.totalTokens ?? goTotalTokens(r)), 0),
      totalCost: recs.reduce((a, r) => a + (r.cost ?? 0), 0),
      count: recs.reduce((a, r) => a + r.requestCount, 0),
      pricedRequests: recs.reduce((a, r) => a + pricedOf(r), 0),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);
}

export interface DailyStats {
  dayTs: number;
  totalTokens: number;
  totalCost: number;
  count: number;
  pricedRequests: number;
}

export function computeDailyStats(records: UsageRecord[], limit = 30): DailyStats[] {
  const by = new Map<number, UsageRecord[]>();
  for (const r of records) {
    const day = Math.floor(r.timeCreated / 86400000) * 86400000;
    const arr = by.get(day);
    if (arr) arr.push(r);
    else by.set(day, [r]);
  }
  return [...by.entries()]
    .map(([dayTs, recs]) => ({
      dayTs,
      totalTokens: recs.reduce((a, r) => a + (r.totalTokens ?? goTotalTokens(r)), 0),
      totalCost: recs.reduce((a, r) => a + (r.cost ?? 0), 0),
      count: recs.reduce((a, r) => a + r.requestCount, 0),
      pricedRequests: recs.reduce((a, r) => a + pricedOf(r), 0),
    }))
    .sort((a, b) => b.dayTs - a.dayTs)
    .slice(0, limit);
}
