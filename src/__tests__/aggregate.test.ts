
import { aggregateHourly, aggregateDaily, aggregate10Min, fillGaps, chartTimeRange, fallbackGranularity, computeOverview, computeModelStats, computeDailyStats } from '../domain/aggregate';
import type { UsageRecord } from '../domain/types';

const rec = (over:Partial<UsageRecord>):UsageRecord=>({id:'1',workspaceId:'s',timeCreated:0,timeUpdated:0,model:'m',provider:'p',inputTokens:0,outputTokens:0,reasoningTokens:0,cacheReadTokens:0,cacheWrite5mTokens:0,cacheWrite1hTokens:0,cost:null,keyId:'',sessionId:'',enrichmentPlan:'',requestCount:1,...over} as UsageRecord);

describe('aggregation buckets', () => {
  it('hourly UTC aligns to hour floor', () => {
    const bs = aggregateHourly([rec({timeCreated:Date.parse('2026-07-01T10:35:00Z'),inputTokens:10,cost:0.5})],0);
    expect(bs[0].ts).toBe(Date.parse('2026-07-01T10:00:00Z')); expect(bs[0].totalCost).toBe(0.5);
  });
  it('daily UTC+8 shifts day boundary', () => {
    const ts = Date.parse('2026-07-01T16:30:00Z'); // 07-02 00:30 at UTC+8
    const bs8 = aggregateDaily([rec({timeCreated:ts,inputTokens:5})],8);
    expect(new Date(bs8[0].ts).toISOString()).toBe('2026-07-01T16:00:00.000Z');
    const bs0 = aggregateDaily([rec({timeCreated:ts,inputTokens:5})],0);
    expect(new Date(bs0[0].ts).toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });
  it('10min bucket floors minutes', () => {
    const bs = aggregate10Min([rec({timeCreated:Date.parse('2026-07-01T10:37:00Z')})],0);
    expect(new Date(bs[0].ts).toISOString()).toBe('2026-07-01T10:30:00.000Z');
  });
  it('byModel + pricedRequests distinguish unknown cost', () => {
    const bs = aggregateDaily([rec({model:'a',cost:null,inputTokens:1}),rec({model:'a',cost:2,inputTokens:2})],0);
    expect(bs[0].pricedRequests).toBe(1); expect(bs[0].totalRequests).toBe(2); expect(bs[0].byModel.a.cost).toBe(2);
  });
  it('fillGaps inserts zero buckets', () => {
    const bs = aggregateDaily([rec({timeCreated:Date.parse('2026-07-03T01:00:00Z')})],0);
    const filled = fillGaps(bs,'LAST_7D_DAILY',Date.parse('2026-07-01T00:00:00Z'),Date.parse('2026-07-03T00:00:00Z'));
    expect(filled.length).toBe(3); expect(filled[0].totalRequests).toBe(0);
  });
});

describe('time ranges + fallback', () => {
  const now = Date.parse('2026-07-15T12:00:00Z');
  it('LAST_5H range', () => { const [f,t]=chartTimeRange('LAST_5H_HOURLY',now,0,{}); expect(f).toBe(now-5*3600000); expect(t).toBeNull(); });
  it('TODAY range UTC', () => { const [f,t]=chartTimeRange('TODAY_HOURLY',now,0,{}); expect(f).toBe(Date.parse('2026-07-15T00:00:00Z')); expect(t).toBe(Date.parse('2026-07-16T00:00:00Z')-1); });
  it('fallback chain OCGO vs CCGO', () => {
    expect(fallbackGranularity('LAST_5H_HOURLY',false)).toBe('LAST_12H_10MIN');
    expect(fallbackGranularity('LAST_12H_10MIN',false)).toBe('LAST_7D_DAILY');
    expect(fallbackGranularity('LAST_7D_DAILY',false)).toBe('LAST_30D_DAILY');
    expect(fallbackGranularity('LAST_7D_DAILY',true)).toBe('THIS_MONTH_DAILY');
    expect(fallbackGranularity('LAST_30D_DAILY',false)).toBeNull();
  });
});

describe('overview stats', () => {
  const recs=[rec({model:'b',inputTokens:100,outputTokens:10,cacheReadTokens:50,reasoningTokens:5,cost:1,timeCreated:Date.parse('2026-07-01T01:00:00Z')}),rec({model:'a',inputTokens:10,outputTokens:1,cost:null,timeCreated:Date.parse('2026-07-02T01:00:00Z')})];
  it('totalTokens for Go scope includes cacheRead', () => {
    const o=computeOverview(recs,'opencode-logs:x')!; expect(o.totalTokens).toBe(165+11); expect(o.pricedRequests).toBe(1);
  });
  it('model stats sorted by tokens desc', () => { expect(computeModelStats(recs).map(m=>m.model)).toEqual(['b','a']); });
  it('daily stats grouped UTC day desc', () => { const d=computeDailyStats(recs); expect(d[0].dayTs).toBe(Date.parse('2026-07-02T00:00:00Z')); });
  it('empty overview null', () => { expect(computeOverview([],'s')).toBeNull(); });
});
