
import { computeQuantileLevels, computeBarHeights, computeHeatmapStats, buildDailySeries } from '../domain/heatmap';
import { formatAmount, formatUsageUsd, formatResetInSec, formatTokenCount, normalizeWindowLabel, isFiveHourLabel, maskSecret } from '../domain/format';

import { computeAllViews, availableYears } from '../domain/heatmap';
import type { UsageRecord } from '../domain/types';

describe('heatmap quantiles', () => {
  it('level boundaries nearest-rank', () => {
    const lv = computeQuantileLevels([0,10,20,30,40,50,60,70,80,90,100]);
    expect(lv.getLevel(0)).toBe(0); expect(lv.getLevel(10)).toBe(1); expect(lv.getLevel(100)).toBe(4); // p95==100 for n=10
    const big = computeQuantileLevels(Array.from({length:100},(_,i)=>i+1)); expect(big.getLevel(100)).toBe(5); expect(big.getLevel(95)).toBe(4);
  });
  it('all equal nonzero -> level 3', () => {
    const lv = computeQuantileLevels([0,5,5,5]); expect(lv.getLevel(5)).toBe(3); expect(lv.getLevel(0)).toBe(0);
  });
  it('weekly bar heights rank mapping + zero week =1', () => {
    expect(computeBarHeights([0,10,20,100])).toEqual([1,2,4,7]);
    const h = computeBarHeights([0,7]); expect(h).toEqual([1,7]);
  });
  it('stats streaks skip trailing zero', () => {
    const days = buildDailySeries([100,200,0,50,60,0], Date.parse('2026-01-01T00:00:00Z'));
    const s = computeHeatmapStats(days);
    expect(s.totalTokens).toBe(410); expect(s.peakTokens).toBe(200); expect(s.currentStreak).toBe(2); expect(s.maxStreak).toBe(2);
  });
});

describe('format', () => {
  it('amount int vs 2dp', () => { expect(formatAmount(5)).toBe('5'); expect(formatAmount(5.2)).toBe('5.20'); });
  it('usd sub-cent never rounds nonzero to zero', () => {
    expect(formatUsageUsd(0)).toBe('$0.00'); expect(formatUsageUsd(1.5)).toBe('$1.50');
    expect(formatUsageUsd(0.000000000001)).toContain('<$'); expect(formatUsageUsd(0.00000001)).toBe('$0.00000001'); expect(formatUsageUsd(0.0012)).toBe('$0.0012');
  });
  it('reset duration zh/en', () => {
    expect(formatResetInSec(90061)).toBe('1 天 1 小时');
    expect(formatResetInSec(3661,{day:'d',hour:'h',minute:'m',dash:'—'})).toBe('1 h 1 m');
    expect(formatResetInSec(0)).toBe('—'); expect(formatResetInSec(-5)).toBe('—');
  });
  it('token count CN wan/yi with rounding promotion', () => {
    expect(formatTokenCount(99999999,'zh')).toBe('1.0亿');
    expect(formatTokenCount(190000000,'zh')).toBe('1.9亿');
    expect(formatTokenCount(11200000,'zh')).toBe('1120.0万');
    expect(formatTokenCount(1500000,'en')).toBe('1.5M');
    expect(formatTokenCount(500,'en')).toBe('500');
  });
  it('window label normalize + fivehour detection', () => {
    expect(normalizeWindowLabel('weekly','W','M','U')).toBe('W');
    expect(isFiveHourLabel('5h','5 小时','5h')).toBe(true);
    expect(isFiveHourLabel('每周','5 小时','5h')).toBe(false);
  });
  it('mask secret keeps head+tail only', () => {
    const m = maskSecret('oc_sk_abcdefgh1234'); expect(m).not.toContain('abcdefgh'); expect(m.endsWith('1234')).toBe(true);
    expect(maskSecret('short')).toBe('•••••');
  });
});

describe('computeAllViews', () => {
  const now = Date.parse('2026-07-15T12:00:00Z');
  const rec = (daysAgo: number, tokens: number): UsageRecord => ({
    id: `r${daysAgo}`, workspaceId: 's', timeCreated: now - daysAgo * 86400000, timeUpdated: 0,
    model: 'm', provider: 'p', inputTokens: tokens, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0,
    cacheWrite5mTokens: 999, cacheWrite1hTokens: 0, cost: null, keyId: '', sessionId: '', enrichmentPlan: '', requestCount: 1,
  } as UsageRecord);

  it('recent 365 window: 365 daily entries, cacheWrite excluded, cumulative ends at total', () => {
    const views = computeAllViews([rec(0, 100), rec(364, 50), rec(400, 999)], -1, now);
    expect(views.dailyData.length).toBe(365);
    expect(views.dailyData[364].tokens).toBe(100);
    expect(views.dailyData[0].tokens).toBe(50);
    expect(views.cumulativeData[364].tokens).toBe(150);
    expect(views.weeklyData.length).toBeGreaterThanOrEqual(52);
    expect(views.weeklyData.reduce((a, w) => a + w.tokens, 0)).toBe(150);
  });

  it('natural current year window ends today', () => {
    const views = computeAllViews([rec(0, 10)], 2026, now);
    expect(views.dailyData[views.dailyData.length - 1].dayTs).toBe(Math.floor(now / 86400000) * 86400000);
    expect(views.dailyData.length).toBe(196); // Jan1..Jul15 2026
  });

  it('availableYears spans earliest data year to current', () => {
    expect(availableYears([rec(800, 1)], now)).toEqual([2024, 2025, 2026]);
    expect(availableYears([], now)).toEqual([2026]);
  });
});
