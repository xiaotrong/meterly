import type { UsageRecord } from './types';

export interface HeatmapDayData {
  dayTs: number;
  tokens: number;
  level: number;
}

export interface HeatmapWeekData {
  weekStartTs: number;
  tokens: number;
  level: number;
  barHeight: number;
}

const DAY_MS = 86400000;

export class QuantileLevels {
  readonly thresholds: number[];
  constructor(thresholds: number[]) {
    this.thresholds = thresholds;
  }
  getLevel(value: number): number {
    if (value <= 0) return 0;
    for (let i = 1; i <= 4; i++) {
      if (value <= this.thresholds[i]) return i;
    }
    return 5;
  }
  toIntArray(): number[] {
    return [...this.thresholds];
  }
}

function nearestRank(sorted: number[], p: number): number {
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[rank];
}

export function computeQuantileLevels(values: number[]): QuantileLevels {
  const nonZero = values.filter((v) => v > 0);
  if (nonZero.length < 2 || new Set(nonZero).size === 1) {
    const t = [0, 0, 0, Number.MAX_SAFE_INTEGER, 0, Number.MAX_SAFE_INTEGER];
    return new QuantileLevels(t);
  }
  const sorted = [...nonZero].sort((a, b) => a - b);
  return new QuantileLevels([
    0,
    nearestRank(sorted, 0.25),
    nearestRank(sorted, 0.5),
    nearestRank(sorted, 0.75),
    nearestRank(sorted, 0.95),
    Number.MAX_SAFE_INTEGER,
  ]);
}

export function computeBarHeights(tokens: number[]): number[] {
  const unique = [...new Set(tokens.filter((t) => t > 0))].sort((a, b) => a - b);
  const n = unique.length;
  return tokens.map((t) => {
    if (t <= 0) return 1;
    if (n === 1) return 7;
    const rank = unique.indexOf(t);
    return 2 + Math.floor((rank * 5) / (n - 1));
  });
}

export function buildDailySeries(values: number[], startTs: number): HeatmapDayData[] {
  return values.map((tokens, i) => ({ dayTs: startTs + i * DAY_MS, tokens, level: 0 }));
}

export interface HeatmapStats {
  totalTokens: number;
  peakTokens: number;
  currentStreak: number;
  maxStreak: number;
}

export function computeHeatmapStats(daily: HeatmapDayData[]): HeatmapStats {
  let total = 0;
  let peak = 0;
  let maxStreak = 0;
  let run = 0;
  for (const d of daily) {
    total += d.tokens;
    if (d.tokens > peak) peak = d.tokens;
    if (d.tokens > 0) run++;
    else run = 0;
    if (run > maxStreak) maxStreak = run;
  }
  let i = daily.length - 1;
  while (i >= 0 && daily[i].tokens === 0) i--;
  let currentStreak = 0;
  while (i >= 0 && daily[i].tokens > 0) {
    currentStreak++;
    i--;
  }
  return { totalTokens: total, peakTokens: peak, currentStreak, maxStreak };
}

export function startOfDayUtc(ts: number): number {
  return Math.floor(ts / DAY_MS) * DAY_MS;
}

export function startOfWeekUtc(ts: number): number {
  const day = new Date(startOfDayUtc(ts));
  const dow = day.getUTCDay(); // 0=Sunday
  return startOfDayUtc(ts) - dow * DAY_MS;
}

export interface AllViewsResult {
  dailyData: HeatmapDayData[];
  weeklyData: HeatmapWeekData[];
  cumulativeData: HeatmapDayData[];
  dailyLevels: QuantileLevels;
  weeklyLevels: QuantileLevels;
  cumulativeLevels: QuantileLevels;
}

/**
 * year = -1 => recent 365 days (incl today); otherwise natural calendar year (UTC).
 * Daily token = input + cacheRead + reasoning + output (cacheWrite excluded), matching original heatmap.
 */
export function computeAllViews(records: UsageRecord[], year: number, now = Date.now()): AllViewsResult {
  const todayTs = startOfDayUtc(now);
  let windowStart: number;
  let windowEnd: number;
  if (year === -1) {
    windowEnd = todayTs;
    windowStart = todayTs - 364 * DAY_MS;
  } else {
    windowStart = Date.UTC(year, 0, 1);
    const curYear = new Date(now).getUTCFullYear();
    windowEnd = year === curYear ? todayTs : Date.UTC(year, 11, 31);
  }
  const totalDays = Math.floor((windowEnd - windowStart) / DAY_MS) + 1;
  const map = new Map<number, number>();
  for (const r of records) {
    const day = startOfDayUtc(r.timeCreated);
    if (day < windowStart || day > windowEnd) continue;
    const tokens = r.inputTokens + r.cacheReadTokens + r.reasoningTokens + r.outputTokens;
    map.set(day, (map.get(day) ?? 0) + tokens);
  }
  const dailyRaw: HeatmapDayData[] = [];
  for (let i = 0; i < totalDays; i++) {
    const ts = windowStart + i * DAY_MS;
    dailyRaw.push({ dayTs: ts, tokens: map.get(ts) ?? 0, level: 0 });
  }
  const dailyLevels = computeQuantileLevels(dailyRaw.map((d) => d.tokens));
  const dailyData = dailyRaw.map((d) => ({ ...d, level: dailyLevels.getLevel(d.tokens) }));

  // Weekly
  const firstWeek = startOfWeekUtc(windowStart);
  const lastWeek = startOfWeekUtc(windowEnd);
  const numWeeks = Math.floor((lastWeek - firstWeek) / (7 * DAY_MS)) + 1;
  const weeksRaw: HeatmapWeekData[] = [];
  for (let w = 0; w < numWeeks; w++) {
    const ws = firstWeek + w * 7 * DAY_MS;
    let tokens = 0;
    for (const d of dailyRaw) if (d.dayTs >= ws && d.dayTs < ws + 7 * DAY_MS) tokens += d.tokens;
    weeksRaw.push({ weekStartTs: ws, tokens, level: 0, barHeight: 1 });
  }
  const weeklyLevels = computeQuantileLevels(weeksRaw.map((w) => w.tokens));
  const heights = computeBarHeights(weeksRaw.map((w) => w.tokens));
  const weeklyData = weeksRaw.map((w, i) => ({ ...w, level: weeklyLevels.getLevel(w.tokens), barHeight: heights[i] }));

  // Cumulative
  let cum = 0;
  const cumRaw = dailyRaw.map((d) => {
    cum += d.tokens;
    return { dayTs: d.dayTs, tokens: cum, level: 0 };
  });
  const cumulativeLevels = computeQuantileLevels(cumRaw.map((d) => d.tokens));
  const cumulativeData = cumRaw.map((d) => ({ ...d, level: cumulativeLevels.getLevel(d.tokens) }));

  return { dailyData, weeklyData, cumulativeData, dailyLevels, weeklyLevels, cumulativeLevels };
}

export function computeTotalRequests(records: UsageRecord[]): number {
  return records.reduce((a, r) => a + r.requestCount, 0);
}

/** Requests summed only over records inside the selected window (dailyData span). */
export function computeWindowedRequests(records: UsageRecord[], daily: HeatmapDayData[]): number {
  if (daily.length === 0) return 0;
  const start = daily[0].dayTs;
  const end = daily[daily.length - 1].dayTs + DAY_MS - 1;
  let total = 0;
  for (const r of records) {
    if (r.timeCreated >= start && r.timeCreated <= end) total += r.requestCount;
  }
  return total;
}

export type HeatmapMode = 'daily' | 'weekly' | 'cumulative';

export interface ModeStats {
  total: number;
  second: number;
  third: number;
  fourth: number;
}

/**
 * Mode-aware stat cards (activity-v2.md §3):
 * - daily:      total, peak day, current streak (days), longest streak (days)
 * - weekly:     total, peak week, weekly average (tokens/week), weeks with data (weeks)
 * - cumulative: final cumulative (= total), last day added, last-7-days added, daily average
 */
export function computeModeStats(views: AllViewsResult, mode: HeatmapMode): ModeStats {
  const dailyStats = computeHeatmapStats(views.dailyData);
  const total = dailyStats.totalTokens;
  if (mode === 'weekly') {
    const weeks = views.weeklyData;
    const peakWeek = weeks.reduce((m, w) => Math.max(m, w.tokens), 0);
    const withData = weeks.filter((w) => w.tokens > 0).length;
    return {
      total,
      second: peakWeek,
      third: weeks.length > 0 ? Math.round(total / weeks.length) : 0,
      fourth: withData,
    };
  }
  if (mode === 'cumulative') {
    const d = views.dailyData;
    const lastDay = d.length > 0 ? d[d.length - 1].tokens : 0;
    const last7 = d.slice(-7).reduce((a, x) => a + x.tokens, 0);
    return {
      total,
      second: lastDay,
      third: last7,
      fourth: d.length > 0 ? Math.round(total / d.length) : 0,
    };
  }
  return {
    total,
    second: dailyStats.peakTokens,
    third: dailyStats.currentStreak,
    fourth: dailyStats.maxStreak,
  };
}

export function availableYears(records: UsageRecord[], now = Date.now()): number[] {
  const cur = new Date(now).getUTCFullYear();
  if (records.length === 0) return [cur];
  const min = Math.min(...records.map((r) => new Date(r.timeCreated).getUTCFullYear()));
  const out: number[] = [];
  for (let y = min; y <= cur; y++) out.push(y);
  return out;
}
