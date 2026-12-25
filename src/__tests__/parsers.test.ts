
import {
  parseDeepSeekBalance, parseOpenCodeGoUsage, parseOpenCodeRequestLogs,
  parseCcgoCredits, ccgoPlanMonthlyQuota, parseCcgoUsagePage, encodeCcgoCursor, parseCcgoUsageObject,
  parseCodexWindows, selectCodexPrimaryWindow, codexDurationLabel,
  parseClaudeQuota, parseOllamaUsageHtml, parseModelsDev, parseChatResponse, parseSseResponse,
  mapOpenCodeUsageError, mapRequestLogsError, parseRetryAfter,
} from '../domain/parsers';
import { RepoError } from '../domain/errors';

describe('DeepSeek', () => {
  it('prefers CNY balance, string amounts', () => {
    const b = parseDeepSeekBalance({is_available:true,balance_infos:[
      {currency:'USD',total_balance:'9.99',granted_balance:'0',topped_up_balance:'9.99'},
      {currency:'CNY',total_balance:'128.40',granted_balance:'8.00',topped_up_balance:'120.40'}]});
    expect(b.amount).toBe(128.4); expect(b.unit).toBe('¥'); expect(b.extras.grantedBalance).toBe('8.00');
  });
  it('falls back to first non-empty total', () => {
    const b = parseDeepSeekBalance({is_available:false,balance_infos:[{currency:'USD',total_balance:'3.5',granted_balance:'0',topped_up_balance:'3.5'}]});
    expect(b.amount).toBe(3.5); expect(b.isAvailable).toBe(false);
  });
});

describe('OpenCode Go usage windows', () => {
  const now = Date.parse('2026-07-01T00:00:00Z');
  it('parses 3 windows, clamps, resetsAt sec/ms/ISO', () => {
    const w = parseOpenCodeGoUsage(JSON.stringify({usage:{
      rolling:{percent:62.34,resetsAt:'2026-07-01T02:00:00Z',status:'ok'},
      weekly:{percent:141,resetsAt:(now/1000+86400).toString()},
      monthly:{percent:23,resetsAt:(now+30*86400000).toString(),status:'rate-limited'}}}), now);
    expect(w.rollingUsage?.usagePercent).toBeCloseTo(62.34);
    expect(w.rollingUsage?.resetAtMillis).toBe(Date.parse('2026-07-01T02:00:00Z'));
    expect(w.weeklyUsage?.usagePercent).toBe(100);
    expect(w.weeklyUsage?.resetAtMillis).toBe(now+86400000);
    expect(w.monthlyUsage?.status).toBe('rate-limited');
    expect(w.monthlyUsage?.resetAtMillis).toBe(now+30*86400000);
  });
  it('skips missing/invalid percent, empty on bad json', () => {
    expect(parseOpenCodeGoUsage('{"usage":{"rolling":{"percent":"x"}}}', now)).toEqual({});
    expect(parseOpenCodeGoUsage('not json', now)).toEqual({});
    expect(parseOpenCodeGoUsage('{}', now)).toEqual({});
  });
  it('http error mapping 401/403/429', () => {
    expect(mapOpenCodeUsageError(401,null,now).kind).toBe('invalid-credential');
    expect(mapOpenCodeUsageError(403,null,now).kind).toBe('subscription-required');
    const e:any = mapOpenCodeUsageError(429,'120',now); expect(e.kind).toBe('rate-limited'); expect(e.retryAfterSeconds).toBe(120);
  });
  it('parseRetryAfter seconds and http-date', () => {
    expect(parseRetryAfter('45', now)).toBe(45);
    expect(parseRetryAfter(new Date(now+90000).toUTCString(), now)).toBe(90);
    expect(parseRetryAfter('garbage', now)).toBeNull();
  });
});

describe('OpenCode request logs', () => {
  it('allowlist parse, cost null stays null, cursor passthrough', () => {
    const body = JSON.stringify({items:[{id:'r1',startedAt:1750000000000,finishedAt:1750000002000,model:'gpt-5',provider:'openai',inputTokens:100,outputTokens:20,reasoningTokens:5,cacheReadTokens:50,cost:0.0012,sessionID:'s1',durationMs:2000,timeToFirstTokenMs:300,outcome:'success',statusCode:200,errorCode:null,cacheWriteTokens:7,secretField:'IGNORED'}],nextCursor:'abc+/=',until:1750003600000});
    const page = parseOpenCodeRequestLogs(body,'opencode-logs:deadbeef');
    expect(page.nextCursor).toBe('abc+/='); expect(page.records[0].cost).toBe(0.0012);
    expect(page.records[0].cacheWriteTokensUnspecified).toBe(7);
    expect((page.records[0] as any).secretField).toBeUndefined();
    expect(page.records[0].workspaceId).toBe('opencode-logs:deadbeef');
    expect(page.records[0].totalTokens).toBe(100+20+5+50);
  });
  it('malformed required field throws parse error', () => {
    expect(()=>parseOpenCodeRequestLogs('{"items":[{"startedAt":1}]}','s')).toThrow(RepoError);
    expect(()=>parseOpenCodeRequestLogs('{"nope":[]}','s')).toThrow();
  });
  it('403 reason sniffing', () => {
    expect((mapRequestLogsError(403,'{"error":"missing usage:read permission"}') as any).reason).toBe('missing-permission');
    expect((mapRequestLogsError(403,'requires owner or administrator') as any).reason).toBe('not-owner-or-admin');
    expect((mapRequestLogsError(403,'forbidden') as any).reason).toBe('unspecified');
    expect(mapRequestLogsError(503,'').kind).toBe('usage-unavailable');
    expect(mapRequestLogsError(400,'').kind).toBe('usage-bad-request');
  });
});

describe('CommandCode billing', () => {
  it('plan quota mapping case-insensitive, unknown null', () => {
    expect(ccgoPlanMonthlyQuota('individual-goat')).toBe(70);
    expect(ccgoPlanMonthlyQuota('INDIVIDUAL-PRO')).toBe(80);
    expect(ccgoPlanMonthlyQuota('individual-max')).toBe(150);
    expect(ccgoPlanMonthlyQuota('nope')).toBeNull();
  });
  it('credits parse, windows only when limited==true string', () => {
    const body = JSON.stringify({credits:{monthlyCredits:42.5,purchasedCredits:40,freeCredits:2.5},windowLimits:{limited:'true',fiveHour:{used:30,cap:100,resetAt:1750003600000},weekly:{used:10,cap:50,resetAt:1750100000000}}});
    const c = parseCcgoCredits(body);
    expect(c.monthlyCredits).toBe(42.5); expect(c.fiveHourUsed).toBe(30); expect(c.weeklyCap).toBe(50);
    const body2 = JSON.stringify({credits:{monthlyCredits:1,purchasedCredits:1,freeCredits:0},windowLimits:{limited:'false',fiveHour:{used:30,cap:100,resetAt:1}}});
    expect(parseCcgoCredits(body2).fiveHourUsed).toBeUndefined();
  });
});

describe('CommandCode usage page', () => {
  it('new format meta.totalCost + server cursor + null handling', () => {
    const body = JSON.stringify({usages:[{id:'u1',createdAt:'2026-07-01T10:00:00.000Z',tokensIn:1000,tokensOut:200,meta:{totalCost:0.05,model:'m1',provider:'p1'}}],nextCursor:null});
    const p = parseCcgoUsagePage(body);
    expect(p.records[0].cost).toBe(0.05); expect(p.records[0].inputTokens).toBe(1000); expect(p.nextCursor).toBeNull(); expect(p.rawCount).toBe(1); expect(p.droppedCount).toBe(0);
  });
  it('falls back to encoded cursor on full page, json null not the string', () => {
    const usages = Array.from({length:100},(_,i)=>({id:'u'+i,createdAt:'2026-07-01T10:00:00.000Z',tokensIn:1,tokensOut:1,meta:{model:'m'}}));
    const p = parseCcgoUsagePage(JSON.stringify({usages,nextCursor:null}));
    expect(p.nextCursor).toBeTruthy(); expect(p.nextCursor).not.toBe('null');
    const decoded = JSON.parse(Buffer.from(p.nextCursor!, 'base64url').toString('utf8'));
    expect(decoded.id).toBe('u99');
  });
  it('new format without cacheReadInputTokens: cacheReadReported=false (not a verified 0)', () => {
    const r = parseCcgoUsageObject({id:'u1',createdAt:'2026-07-01T10:00:00.000Z',tokensIn:1000,tokensOut:10,meta:{model:'m'}})!;
    expect(r.cacheReadTokens).toBe(0); expect(r.inputTokens).toBe(1000); expect(r.cacheReadReported).toBe(false);
  });
  it('old format with cacheReadInputTokens splits input and reports cache', () => {
    const r = parseCcgoUsageObject({id:'u1',createdAt:'2026-07-01T10:00:00.000Z',tokensIn:1000,tokensOut:10,meta:{model:'m',cacheReadInputTokens:400}})!;
    expect(r.cacheReadTokens).toBe(400); expect(r.inputTokens).toBe(600); expect(r.cacheReadReported).toBe(true);
  });
  it('literal "null" string nextCursor is treated as missing and falls back on a full page', () => {
    const usages = Array.from({length:100},(_,i)=>({id:'u'+i,createdAt:'2026-07-01T10:00:00.000Z',tokensIn:1,tokensOut:1,meta:{model:'m'}}));
    const p = parseCcgoUsagePage(JSON.stringify({usages,nextCursor:'null'}));
    expect(p.nextCursor).not.toBe('null');
    expect(p.nextCursor).toBeTruthy();
    const decoded = JSON.parse(Buffer.from(p.nextCursor!, 'base64url').toString('utf8'));
    expect(decoded.id).toBe('u99');
  });
  it('encodeCcgoCursor is byte-identical to the Kotlin SimpleDateFormat/base64url encoding', () => {
    // Independently computed: base64url_nopad('{"createdAt":"2026-09-01T11:58:39.123Z","id":"rec-0099"}')
    const expected = 'eyJjcmVhdGVkQXQiOiIyMDI2LTA5LTAxVDExOjU4OjM5LjEyM1oiLCJpZCI6InJlYy0wMDk5In0';
    expect(encodeCcgoCursor('rec-0099', Date.parse('2026-09-01T11:58:39.123Z'))).toBe(expected);
  });
  it('dropped records counted via rawCount', () => {
    const p = parseCcgoUsagePage(JSON.stringify({usages:[{id:'x'}],nextCursor:'c1'}));
    expect(p.rawCount).toBe(1); expect(p.droppedCount).toBe(1); expect(p.records).toEqual([]);
  });
});

describe('Codex windows', () => {
  const data:any = {plan_type:'plus',credits:{balance:12.5},rate_limit:{primary_window:{used_percent:62.4,limit_window_seconds:18000,reset_at:1750003600},secondary_window:{used_percent:30,limit_window_seconds:604800,reset_at:1750600000}},additional_rate_limits:[{limit_name:'GPT-5.3-Codex-Spark',rate_limit:{primary_window:{used_percent:10,limit_window_seconds:18000,reset_at:1750003600}}}]};
  it('groups spark, remaining = 100-used int clamp', () => {
    const ws = parseCodexWindows(data);
    expect(ws[0].remainingPct).toBe(38); expect(ws[0].label).toBe('5h'); expect(ws[0].resetAtMillis).toBe(1750003600000);
    expect(ws.find(w=>w.group==='spark')?.remainingPct).toBe(90);
  });
  it('primary prefers codex 5h over spark', () => {
    const ws = parseCodexWindows(data); expect(selectCodexPrimaryWindow(ws).group).toBe('codex');
  });
  it('durationLabel thresholds', () => {
    expect(codexDurationLabel(null)).toBe('usage');
    expect(codexDurationLabel(604800)).toBe('weekly');
    expect(codexDurationLabel(172800)).toBe('2d');
    expect(codexDurationLabel(18000)).toBe('5h');
    expect(codexDurationLabel(30)).toBe('1m');
  });
  it('null used_percent skipped not crash', () => {
    expect(parseCodexWindows({rate_limit:{primary_window:{used_percent:null}}})).toEqual([]);
  });
});

describe('Claude quota', () => {
  it('five_hour + weekly + model windows dedup limits', () => {
    const q = parseClaudeQuota({five_hour:{utilization:12.5,resets_at:'2026-07-01T05:00:00Z'},seven_day:{utilization:40,resets_at:'2026-07-06T00:00:00Z'},seven_day_opus:{utilization:55,resets_at:'2026-07-06T00:00:00Z'},limits:[{kind:'weekly_scoped',percent:55,scope:{model:{display_name:'Opus 4.5'}},resets_at:'2026-07-06T00:00:00Z'},{kind:'weekly_scoped',percent:20,scope:{model:{display_name:'Sonnet'}},resets_at:'2026-07-06T00:00:00Z'},{kind:'other',percent:99}]});
    expect(q.fiveHour?.percent).toBe(12.5); expect(q.weekly?.percent).toBe(40);
    expect(q.modelWindows.map(w=>w.label)).toEqual(['Opus','Sonnet']);
  });
  it('clamps + skips non-numeric', () => {
    const q = parseClaudeQuota({five_hour:{utilization:140},seven_day:{utilization:'x'}});
    expect(q.fiveHour?.percent).toBe(100); expect(q.weekly).toBeUndefined();
  });
});

describe('Ollama html', () => {
  const html = `<span>Cloud usage</span><span class="rounded-full">Pro</span>
    <div aria-label="Session usage 23.5% used"></div><div aria-label="Weekly usage 61% used"></div>
    <div data-time="2026-07-01T10:00:00Z"></div><div data-time="2026-07-06T00:00:00Z"></div>
    <div data-model="gpt-oss:120b" data-requests="42"></div><span>Weekly usage</span><div data-model="kimi-k2" data-requests="7"></div>`;
  it('parses plan/session/weekly/models split', () => {
    const u = parseOllamaUsageHtml(html)!;
    expect(u.plan).toBe('Pro'); expect(u.sessionPercent).toBe(23.5); expect(u.weeklyPercent).toBe(61);
    expect(u.sessionModels).toEqual([['gpt-oss:120b',42]]);
    expect(u.weeklyModels).toEqual([['kimi-k2',7]]);
    expect(u.sessionResetAt).toBe(Date.parse('2026-07-01T10:00:00Z'));
  });
  it('null when no percentages', () => { expect(parseOllamaUsageHtml('<html>nothing</html>')).toBeNull(); });
});

describe('models.dev + trigger parsers', () => {
  it('provider keys sorted, missing throws', () => {
    expect(parseModelsDev(JSON.stringify({openai:{models:{'gpt-b':{},'gpt-a':{}}}}),'openai')).toEqual(['gpt-a','gpt-b']);
    expect(()=>parseModelsDev('{}','openai')).toThrow();
  });
  it('chat response extract', () => {
    const s = parseChatResponse(JSON.stringify({choices:[{message:{content:'hi'}}],usage:{prompt_tokens:3,completion_tokens:4,total_tokens:7}}),'m1');
    expect(s.reply).toBe('hi'); expect(s.inputTokens).toBe('3'); expect(s.totalTokens).toBe('7');
  });
  it('sse response extract', () => {
    const sse = ['data: {"type":"response.output_text.done","text":"final"}','data: {"type":"response.completed","response":{"id":"resp_1","usage":{"input_tokens":11,"output_tokens":22}}}','data: [DONE]'].join('\n');
    const s = parseSseResponse(sse,'gpt-x'); expect(s.reply).toBe('final'); expect(s.inputTokens).toBe('11'); expect(s.responseId).toBe('resp_1');
  });
});
