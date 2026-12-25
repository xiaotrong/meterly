import { RepoError } from './errors';
import type { QuotaWindow, ServiceBalanceView, TriggerSummary, UsageRecord } from './types';
import { goTotalTokens } from './types';
import { base64UrlEncode } from './pkce';

type JsonObj = Record<string, any>;

function asObj(v: unknown): JsonObj | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObj) : null;
}
function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
function clampPct(v: number): number {
  return Math.min(100, Math.max(0, v));
}
/** resetsAt: ISO string, epoch seconds, or epoch millis (>=1e10 => millis). */
export function parseResetEpochMillis(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw >= 10_000_000_000 ? Math.round(raw) : Math.round(raw * 1000);
  }
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!t) return null;
    const n = Number(t);
    if (Number.isFinite(n) && n > 0) return n >= 10_000_000_000 ? Math.round(n) : Math.round(n * 1000);
    const d = Date.parse(t);
    return Number.isFinite(d) ? d : null;
  }
  return null;
}

export function parseRetryAfter(raw: string | null | undefined, nowMillis: number): number | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!v) return null;
  const asNum = Number(v);
  if (Number.isFinite(asNum) && /^-?\d+$/.test(v)) return asNum >= 0 ? asNum : null;
  const at = Date.parse(v);
  if (Number.isFinite(at)) {
    const diff = Math.ceil((at - nowMillis) / 1000);
    return diff < 0 ? 0 : diff;
  }
  return null;
}

// ---------- DeepSeek ----------

export interface DeepSeekBalanceInfo {
  currency: string;
  totalBalance: string;
  grantedBalance: string;
  toppedUpBalance: string;
}

export function parseDeepSeekBalance(root: JsonObj, fetchedAtMillis = Date.now()): ServiceBalanceView {
  const infos: DeepSeekBalanceInfo[] = Array.isArray(root.balance_infos)
    ? root.balance_infos.map((i: any) => ({
        currency: String(i?.currency ?? ''),
        totalBalance: String(i?.total_balance ?? '0'),
        grantedBalance: String(i?.granted_balance ?? '0'),
        toppedUpBalance: String(i?.topped_up_balance ?? '0'),
      }))
    : [];
  const info =
    infos.find((i) => i.currency.toLowerCase() === 'cny' && i.totalBalance.trim() !== '') ??
    infos.find((i) => i.totalBalance.trim() !== '') ??
    infos[0];
  const amount = info ? Number(info.totalBalance) || 0 : 0;
  return {
    service: 'deepseek',
    amount,
    unit: '¥',
    amountKind: 'money',
    primaryLabel: 'balance',
    isAvailable: root.is_available !== false,
    windows: [],
    extras: info
      ? { totalBalance: info.totalBalance, grantedBalance: info.grantedBalance, toppedUpBalance: info.toppedUpBalance, currency: info.currency }
      : {},
    fetchedAtMillis,
  };
}

// ---------- OpenCode Go usage ----------

export interface UsageWindowParsed {
  usagePercent: number;
  resetInSec: number | null;
  resetAtMillis: number | null;
  status?: 'ok' | 'rate-limited';
}

export function parseOpenCodeGoUsage(body: string, nowMillis: number): Record<string, UsageWindowParsed> {
  let root: JsonObj | null = null;
  try {
    root = asObj(JSON.parse(body));
  } catch {
    return {};
  }
  const usage = asObj(root?.usage);
  if (!usage) return {};
  const out: Record<string, UsageWindowParsed> = {};
  const map: [string, string][] = [
    ['rolling', 'rollingUsage'],
    ['weekly', 'weeklyUsage'],
    ['monthly', 'monthlyUsage'],
  ];
  for (const [apiField, key] of map) {
    const node = asObj(usage[apiField]);
    if (!node) continue;
    const percent = num(node.percent);
    if (percent === null) continue;
    const resetAtMillis = parseResetEpochMillis(node.resetsAt);
    const rawStatus = typeof node.status === 'string' ? node.status : undefined;
    out[key] = {
      usagePercent: clampPct(percent),
      resetInSec: resetAtMillis !== null ? Math.max(0, Math.floor((resetAtMillis - nowMillis) / 1000)) : null,
      resetAtMillis,
      status: rawStatus === 'ok' || rawStatus === 'rate-limited' ? rawStatus : undefined,
    };
  }
  return out;
}

export function openCodeGoBalanceFromWindows(windows: Record<string, UsageWindowParsed>, fetchedAtMillis: number): ServiceBalanceView {
  const primary = windows.rollingUsage ?? Object.values(windows)[0];
  const toWindow = (key: string, label: string, w?: UsageWindowParsed): QuotaWindow => ({
    key,
    label,
    usedPct: w ? w.usagePercent : null,
    resetAtMillis: w?.resetAtMillis ?? null,
    status: w?.status,
  });
  const extras: Record<string, string> = {};
  for (const [key, w] of Object.entries(windows)) {
    const prefix = key.replace(/Usage$/, '');
    extras[`${prefix}.pct`] = String(w.usagePercent);
    if (w.resetInSec !== null) extras[`${prefix}.resetInSec`] = String(w.resetInSec);
    if (w.status) extras[`${prefix}.status`] = w.status;
  }
  return {
    service: 'opencode_go',
    amount: primary?.usagePercent ?? 0,
    unit: '%',
    amountKind: 'usedPct',
    primaryLabel: 'rolling',
    isAvailable: true,
    windows: [
      toWindow('rolling', '5h', windows.rollingUsage),
      toWindow('weekly', 'weekly', windows.weeklyUsage),
      toWindow('monthly', 'monthly', windows.monthlyUsage),
    ],
    monthlySpent: windows.monthlyUsage?.usagePercent ?? null,
    nextResetAtMillis: primary?.resetAtMillis ?? null,
    extras,
    fetchedAtMillis,
  };
}

export function mapOpenCodeUsageError(code: number, retryAfter: string | null, nowMillis: number): RepoError {
  if (code === 401) return RepoError.invalid('HTTP 401');
  if (code === 403) return new RepoError('subscription-required', 'OpenCode Go subscription required');
  if (code === 429) return new RepoError('rate-limited', 'Rate limited', { retryAfterSeconds: parseRetryAfter(retryAfter, nowMillis) });
  return RepoError.server(code);
}

// ---------- OpenCode request logs ----------

function logText(o: JsonObj, name: string): string | null {
  const v = o[name];
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}
function logNonNegLong(o: JsonObj, name: string): number | null {
  const v = o[name];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  return Math.floor(v);
}
function logTimestamp(o: JsonObj, name: string): number | null {
  const v = o[name];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
}

export interface RequestLogPage {
  records: UsageRecord[];
  nextCursor: string | null;
  until: number | null;
}

export function parseOpenCodeRequestLogs(body: string, scope: string): RequestLogPage {
  let root: JsonObj | null = null;
  try {
    root = asObj(JSON.parse(body));
  } catch {
    throw RepoError.parse('malformed', 'Invalid OpenCode request-logs JSON');
  }
  if (!root) throw RepoError.parse('not-json-object', 'Expected an OpenCode request-logs JSON object');
  if (!Array.isArray(root.items)) throw RepoError.parse('malformed', 'Missing OpenCode request-logs items array');

  let nextCursor: string | null = null;
  if (root.nextCursor !== null && root.nextCursor !== undefined) {
    if (typeof root.nextCursor !== 'string') throw RepoError.parse('malformed', 'Invalid OpenCode request-logs cursor');
    nextCursor = root.nextCursor;
  }
  let until: number | null = null;
  if (root.until !== null && root.until !== undefined) {
    until = logTimestamp(root, 'until');
    if (until === null) throw RepoError.parse('malformed', 'Invalid OpenCode request-logs until');
  }

  const records = root.items.map((item: any) => {
    const o = asObj(item);
    if (!o) throw RepoError.parse('malformed', 'Invalid OpenCode request-log item');
    const id = logText(o, 'id');
    const startedAt = logTimestamp(o, 'startedAt');
    if (!id || startedAt === null) throw RepoError.parse('malformed', 'Missing OpenCode request-log id/startedAt');
    const requestedModel = logText(o, 'requestedModel');
    const finishedAt = logTimestamp(o, 'finishedAt');
    const costRaw = num(o.cost);
    const rec: UsageRecord = {
      id,
      workspaceId: scope,
      timeCreated: startedAt,
      timeUpdated: finishedAt !== null && finishedAt >= startedAt ? finishedAt : 0,
      model: logText(o, 'model') ?? requestedModel ?? 'unknown',
      provider: logText(o, 'provider') ?? 'unknown',
      inputTokens: logNonNegLong(o, 'inputTokens') ?? 0,
      outputTokens: logNonNegLong(o, 'outputTokens') ?? 0,
      reasoningTokens: logNonNegLong(o, 'reasoningTokens') ?? 0,
      cacheReadTokens: logNonNegLong(o, 'cacheReadTokens') ?? 0,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cost: costRaw !== null && costRaw >= 0 ? costRaw : null,
      keyId: '',
      sessionId: logText(o, 'sessionID') ?? '',
      enrichmentPlan: '',
      requestCount: 1,
      durationMs: logNonNegLong(o, 'durationMs'),
      timeToFirstTokenMs: logNonNegLong(o, 'timeToFirstTokenMs'),
      outcome: logText(o, 'outcome'),
      statusCode: (() => { const s = logNonNegLong(o, 'statusCode'); return s !== null && s <= 2147483647 ? s : null; })(),
      errorCode: logText(o, 'errorCode'),
      country: logText(o, 'country'),
      city: logText(o, 'city'),
      reasoningEffort: logText(o, 'reasoningEffort'),
      requestedModel,
      cacheWriteTokensUnspecified: logNonNegLong(o, 'cacheWriteTokens'),
      cacheReadReported: num(o.cacheReadTokens) !== null,
    };
    rec.totalTokens = goTotalTokens(rec);
    return rec;
  });

  return { records, nextCursor, until };
}

export function mapRequestLogsError(code: number, bodyPeek: string, retryAfter?: string | null, nowMillis = Date.now()): RepoError {
  if (code === 400) return new RepoError('usage-bad-request', 'Invalid OpenCode request-logs request (HTTP 400)');
  if (code === 401) return RepoError.invalid('HTTP 401');
  if (code === 403) {
    const missing = /\busage\s*[:›>./_-]?\s*read\b/i.test(bodyPeek);
    const role = /\bowner\s+or\s+admin(?:istrator)?\b/i.test(bodyPeek);
    const reason = missing === role ? 'unspecified' : missing ? 'missing-permission' : 'not-owner-or-admin';
    return new RepoError('usage-forbidden', 'OpenCode request log access denied', { reason });
  }
  if (code === 429) return new RepoError('rate-limited', 'Rate limited', { retryAfterSeconds: parseRetryAfter(retryAfter ?? null, nowMillis) });
  if (code === 503) return new RepoError('usage-unavailable', 'OpenCode request logs are temporarily unavailable (HTTP 503)');
  return RepoError.server(code);
}

// ---------- CommandCode billing ----------

const CCGO_PLANS: Record<string, number> = {
  'individual-go': 10,
  'individual-goat': 70,
  'individual-pro': 80,
  'individual-max': 150,
  'individual-ultra': 300,
};
const CCGO_PLAN_NAMES: Record<string, string> = {
  'individual-go': 'Go',
  'individual-goat': 'GOAT',
  'individual-pro': 'Pro',
  'individual-max': 'Max',
  'individual-ultra': 'Ultra',
};

export function ccgoPlanMonthlyQuota(planId: string | null | undefined): number | null {
  if (!planId) return null;
  const v = CCGO_PLANS[planId.toLowerCase()];
  return v === undefined ? null : v;
}
export function ccgoPlanDisplayName(planId: string | null | undefined): string {
  if (!planId) return '';
  return CCGO_PLAN_NAMES[planId.toLowerCase()] ?? planId;
}

export interface CcgoCredits {
  monthlyCredits: number;
  purchasedCredits: number;
  freeCredits: number;
  fiveHourUsed?: number;
  fiveHourCap?: number;
  fiveHourResetAt?: number;
  weeklyUsed?: number;
  weeklyCap?: number;
  weeklyResetAt?: number;
}

export function parseCcgoCredits(body: string): CcgoCredits {
  const root = asObj(JSON.parse(body));
  const credits = asObj(root?.credits);
  if (!credits) throw RepoError.parse('malformed', 'Missing credits');
  const d = (o: JsonObj, k: string) => num(o[k]) ?? 0;
  const limits = asObj(root?.windowLimits);
  const limited = limits?.limited === true || limits?.limited === 'true';
  const five = limited ? asObj(limits?.fiveHour) : null;
  const weekly = limited ? asObj(limits?.weekly) : null;
  const out: CcgoCredits = {
    monthlyCredits: d(credits, 'monthlyCredits'),
    purchasedCredits: d(credits, 'purchasedCredits'),
    freeCredits: d(credits, 'freeCredits'),
  };
  if (five) {
    out.fiveHourUsed = d(five, 'used');
    out.fiveHourCap = d(five, 'cap');
    const r = num(five.resetAt);
    if (r !== null) out.fiveHourResetAt = r;
  }
  if (weekly) {
    out.weeklyUsed = d(weekly, 'used');
    out.weeklyCap = d(weekly, 'cap');
    const r = num(weekly.resetAt);
    if (r !== null) out.weeklyResetAt = r;
  }
  return out;
}

export interface CcgoSubscription {
  planId: string;
  currentPeriodEnd?: string;
}

export function parseCcgoSubscription(body: string): CcgoSubscription | null {
  try {
    const root = asObj(JSON.parse(body));
    if (!root || root.success !== true && root.success !== 'true') return null;
    const data = asObj(root.data);
    if (!data) return null;
    return { planId: String(data.planId ?? ''), currentPeriodEnd: typeof data.currentPeriodEnd === 'string' ? data.currentPeriodEnd : undefined };
  } catch {
    return null;
  }
}

export function ccgoBalanceFrom(credits: CcgoCredits, sub: CcgoSubscription | null, fetchedAtMillis: number): ServiceBalanceView {
  const monthlyTotal = sub ? ccgoPlanMonthlyQuota(sub.planId) : null;
  const billingEnd = sub?.currentPeriodEnd ? parseResetEpochMillis(sub.currentPeriodEnd.slice(0, 19) + 'Z') : null;
  const used = monthlyTotal !== null ? Math.max(0, monthlyTotal - credits.monthlyCredits) : null;
  const pct = (u?: number, cap?: number) => (u === undefined || cap === undefined || cap <= 0 ? null : clampPct((u / cap) * 100));
  const extras: Record<string, string> = {
    monthlyRemaining: String(credits.monthlyCredits),
    purchasedCredits: String(credits.purchasedCredits),
    freeCredits: String(credits.freeCredits),
  };
  if (monthlyTotal !== null) extras.monthlyTotal = String(monthlyTotal);
  if (used !== null) extras.monthlyUsed = String(used);
  if (credits.fiveHourUsed !== undefined) extras['fiveHour.used'] = String(credits.fiveHourUsed);
  if (credits.fiveHourCap !== undefined) extras['fiveHour.cap'] = String(credits.fiveHourCap);
  if (credits.fiveHourResetAt !== undefined) extras['fiveHour.resetInSec'] = String(Math.max(0, Math.floor((credits.fiveHourResetAt - fetchedAtMillis) / 1000)));
  if (credits.weeklyUsed !== undefined) extras['weekly.used'] = String(credits.weeklyUsed);
  if (credits.weeklyCap !== undefined) extras['weekly.cap'] = String(credits.weeklyCap);
  if (credits.weeklyResetAt !== undefined) extras['weekly.resetInSec'] = String(Math.max(0, Math.floor((credits.weeklyResetAt - fetchedAtMillis) / 1000)));
  if (billingEnd !== null) {
    extras.billingPeriodEnd = String(billingEnd);
    extras['monthly.resetInSec'] = String(Math.max(0, Math.floor((billingEnd - fetchedAtMillis) / 1000)));
  }
  if (sub?.planId) {
    extras.planId = sub.planId;
    extras.planName = ccgoPlanDisplayName(sub.planId);
  }
  return {
    service: 'commandcode',
    amount: credits.monthlyCredits,
    unit: '$',
    amountKind: 'remainingMoney',
    primaryLabel: 'monthlyRemaining',
    isAvailable: true,
    windows: [
      { key: 'fiveHour', label: '5h', usedPct: pct(credits.fiveHourUsed, credits.fiveHourCap), resetAtMillis: credits.fiveHourResetAt ?? null },
      { key: 'weekly', label: 'weekly', usedPct: pct(credits.weeklyUsed, credits.weeklyCap), resetAtMillis: credits.weeklyResetAt ?? null },
      { key: 'monthly', label: 'monthly', usedPct: monthlyTotal ? clampPct(((used ?? 0) / monthlyTotal) * 100) : null, resetAtMillis: billingEnd },
    ],
    monthlySpent: used,
    totalQuota: monthlyTotal,
    nextResetAtMillis: billingEnd,
    extras,
    fetchedAtMillis,
  };
}

// ---------- CommandCode usage ----------

export const CCGO_PAGE_SIZE = 100;

export function encodeCcgoCursor(id: string, timeCreated: number): string {
  const createdAt = new Date(timeCreated).toISOString();
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify({ createdAt, id })));
}

export interface CcgoUsagePage {
  records: UsageRecord[];
  nextCursor: string | null;
  rawCount: number;
  droppedCount: number;
}

export function parseCcgoUsageObject(o: JsonObj): UsageRecord | null {
  const id = typeof o.id === 'string' ? o.id : null;
  const createdAt = typeof o.createdAt === 'string' ? o.createdAt : null;
  if (!id || !createdAt) return null;
  const timeCreated = Date.parse(createdAt);
  if (!Number.isFinite(timeCreated)) return null;
  const tokensIn = num(o.tokensIn) ?? 0;
  const tokensOut = num(o.tokensOut) ?? 0;
  const meta = asObj(o.meta) ?? {};
  const costRaw = num(meta.totalCost) ?? num(o.creditsTotal);
  const cacheReadRaw = num(meta.cacheReadInputTokens);
  const cacheRead = cacheReadRaw ?? 0;
  const inputMiss = Math.max(0, Math.floor(tokensIn) - Math.floor(cacheRead));
  return {
    id,
    workspaceId: 'commandcode',
    timeCreated: Math.floor(timeCreated),
    timeUpdated: Math.floor(timeCreated),
    model: typeof meta.model === 'string' ? meta.model : '',
    provider: typeof meta.provider === 'string' ? meta.provider : '',
    inputTokens: inputMiss,
    outputTokens: Math.floor(tokensOut),
    reasoningTokens: 0,
    cacheReadTokens: Math.floor(cacheRead),
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    cost: costRaw !== null && Number.isFinite(costRaw) ? costRaw : null,
    keyId: '',
    sessionId: '',
    enrichmentPlan: '',
    requestCount: 1,
    // New CommandCode format removed cacheReadInputTokens: absent field means
    // "not reported", not a verified zero.
    cacheReadReported: cacheReadRaw !== null,
  };
}

export function parseCcgoUsagePage(body: string): CcgoUsagePage {
  const root = asObj(JSON.parse(body));
  const usages = Array.isArray(root?.usages) ? root.usages : [];
  const records: UsageRecord[] = [];
  for (const u of usages) {
    const o = asObj(u);
    const r = o ? parseCcgoUsageObject(o) : null;
    if (r) records.push(r);
  }
  const rawCount = usages.length;
  let serverCursor: string | null = null;
  const nc = root?.nextCursor;
  // Mirror the Kotlin JsonNull guard: a literal "null" string cursor must be
  // treated as missing, otherwise the next request asks for cursor "null",
  // the server returns page 1 again and the sync ends cursor-stuck/looping.
  if (typeof nc === 'string' && nc.length > 0 && nc !== 'null') serverCursor = nc;
  let nextCursor: string | null = serverCursor;
  if (!nextCursor && rawCount >= CCGO_PAGE_SIZE && records.length > 0) {
    const last = records[records.length - 1];
    nextCursor = encodeCcgoCursor(last.id, last.timeCreated);
  }
  return { records, nextCursor, rawCount, droppedCount: rawCount - records.length };
}

// ---------- Codex ----------

export interface CodexWindowParsed {
  label: string;
  remainingPct: number;
  resetAtMillis: number | null;
  group: 'codex' | 'spark';
}

export function codexDurationLabel(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'usage';
  const minutes = seconds / 60;
  if (minutes >= 10079) return 'weekly';
  if (minutes >= 1439) return `${Math.floor(seconds / 86400)}d`;
  if (minutes >= 60) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.max(1, Math.floor(seconds / 60))}m`;
}

export function parseCodexWindows(data: JsonObj): CodexWindowParsed[] {
  const result: CodexWindowParsed[] = [];
  const add = (rl: JsonObj | null, group: 'codex' | 'spark') => {
    if (!rl) return;
    for (const key of ['primary_window', 'secondary_window']) {
      const w = asObj(rl[key]);
      if (!w) continue;
      const used = num(w.used_percent);
      if (used === null) continue;
      const remaining = Math.min(100, Math.max(0, Math.round(100 - used)));
      const resetSec = num(w.reset_at);
      result.push({
        label: codexDurationLabel(num(w.limit_window_seconds)),
        remainingPct: remaining,
        resetAtMillis: resetSec !== null ? Math.round(resetSec * 1000) : null,
        group,
      });
    }
  };
  add(asObj(data.rate_limit), 'codex');
  if (Array.isArray(data.additional_rate_limits)) {
    for (const item of data.additional_rate_limits) {
      const o = asObj(item);
      if (!o) continue;
      const name = typeof o.limit_name === 'string' ? o.limit_name : '';
      add(asObj(o.rate_limit), name.toLowerCase().includes('spark') ? 'spark' : 'codex');
    }
  }
  return result;
}

export function selectCodexPrimaryWindow(windows: CodexWindowParsed[]): CodexWindowParsed {
  return (
    windows.find((w) => w.group === 'codex' && w.label.includes('h')) ??
    windows.find((w) => w.group === 'codex') ??
    windows[0]
  );
}

export function codexBalanceFrom(data: JsonObj, windows: CodexWindowParsed[], fetchedAtMillis: number): ServiceBalanceView {
  const primary = selectCodexPrimaryWindow(windows);
  const extras: Record<string, string> = {};
  windows.forEach((w, i) => {
    extras[`window_${i}.label`] = w.label;
    extras[`window_${i}.remainingPct`] = String(w.remainingPct);
    extras[`window_${i}.resetAt`] = w.resetAtMillis !== null ? String(w.resetAtMillis) : '';
    extras[`window_${i}.group`] = w.group.toUpperCase();
  });
  extras['primary.label'] = primary.label;
  if (typeof data.plan_type === 'string') extras.plan = data.plan_type;
  const credits = asObj(data.credits);
  const bal = credits ? num(credits.balance) : null;
  if (bal !== null) extras.usageCredits = String(bal);
  return {
    service: 'codex',
    amount: Math.min(100, Math.max(0, 100 - primary.remainingPct)),
    unit: '%',
    amountKind: 'usedPct',
    primaryLabel: primary.label,
    isAvailable: true,
    windows: windows.map((w, i) => ({
      key: `window_${i}`,
      label: w.label,
      usedPct: 100 - w.remainingPct,
      remainingPct: w.remainingPct,
      resetAtMillis: w.resetAtMillis,
      group: w.group,
    })),
    nextResetAtMillis: primary.resetAtMillis,
    extras,
    fetchedAtMillis,
  };
}

// ---------- Claude ----------

export interface ClaudeWindowParsed {
  label: string;
  percent: number;
  resetAtMillis: number | null;
}

export interface ClaudeQuota {
  fiveHour?: ClaudeWindowParsed;
  weekly?: ClaudeWindowParsed;
  modelWindows: ClaudeWindowParsed[];
  isEmpty: boolean;
}

export function parseClaudeQuota(root: JsonObj): ClaudeQuota {
  const bucket = (key: string, label?: string): ClaudeWindowParsed | undefined => {
    const node = asObj(root[key]);
    if (!node) return undefined;
    const p = num(node.utilization);
    if (p === null || !Number.isFinite(p)) return undefined;
    return { label: label ?? key, percent: clampPct(p), resetAtMillis: parseResetEpochMillis(node.resets_at) };
  };
  const modelWindows: ClaudeWindowParsed[] = [];
  for (const [key, label] of [
    ['seven_day_fable', 'Fable'],
    ['seven_day_opus', 'Opus'],
    ['seven_day_sonnet', 'Sonnet'],
  ] as [string, string][]) {
    const w = bucket(key, label);
    if (w) modelWindows.push(w);
  }
  const known = new Set(modelWindows.map((w) => w.label.toLowerCase()));
  if (Array.isArray(root.limits)) {
    for (const raw of root.limits) {
      const lim = asObj(raw);
      if (!lim) continue;
      if (typeof lim.kind !== 'string' || lim.kind.trim().toLowerCase() !== 'weekly_scoped') continue;
      const p = num(lim.percent);
      if (p === null) continue;
      const scope = asObj(lim.scope);
      const model = scope ? asObj(scope.model) : null;
      const rawLabel = typeof model?.display_name === 'string' ? model.display_name.trim() : '';
      if (!rawLabel) continue;
      let short = rawLabel;
      if (/fable/i.test(rawLabel)) short = 'Fable';
      else if (/opus/i.test(rawLabel)) short = 'Opus';
      else if (/sonnet/i.test(rawLabel)) short = 'Sonnet';
      if (known.has(short.toLowerCase())) continue;
      known.add(short.toLowerCase());
      modelWindows.push({ label: short, percent: clampPct(p), resetAtMillis: parseResetEpochMillis(lim.resets_at) });
    }
  }
  const fiveHour = bucket('five_hour');
  const weekly = bucket('seven_day');
  return { fiveHour, weekly, modelWindows, isEmpty: !fiveHour && !weekly && modelWindows.length === 0 };
}

export function claudeBalanceFrom(quota: ClaudeQuota, plan: string | null, fetchedAtMillis: number): ServiceBalanceView {
  const primary = quota.fiveHour ?? quota.weekly ?? quota.modelWindows[0];
  const extras: Record<string, string> = {};
  if (quota.fiveHour) {
    extras['fiveHour.pct'] = String(quota.fiveHour.percent);
    if (quota.fiveHour.resetAtMillis !== null) extras['fiveHour.resetAt'] = String(quota.fiveHour.resetAtMillis);
  }
  if (quota.weekly) {
    extras['weekly.pct'] = String(quota.weekly.percent);
    if (quota.weekly.resetAtMillis !== null) extras['weekly.resetAt'] = String(quota.weekly.resetAtMillis);
  }
  quota.modelWindows.forEach((w, i) => {
    extras[`model_${i}.label`] = w.label;
    extras[`model_${i}.pct`] = String(w.percent);
    if (w.resetAtMillis !== null) extras[`model_${i}.resetAt`] = String(w.resetAtMillis);
  });
  if (plan) extras.plan = plan;
  const windows: QuotaWindow[] = [];
  if (quota.fiveHour) windows.push({ key: 'fiveHour', label: '5h', usedPct: quota.fiveHour.percent, resetAtMillis: quota.fiveHour.resetAtMillis });
  if (quota.weekly) windows.push({ key: 'weekly', label: 'weekly', usedPct: quota.weekly.percent, resetAtMillis: quota.weekly.resetAtMillis });
  quota.modelWindows.forEach((w, i) => windows.push({ key: `model_${i}`, label: w.label, usedPct: w.percent, resetAtMillis: w.resetAtMillis }));
  return {
    service: 'claude',
    amount: primary?.percent ?? 0,
    unit: '%',
    amountKind: 'usedPct',
    primaryLabel: quota.fiveHour ? 'fiveHour' : quota.weekly ? 'weekly' : (quota.modelWindows[0]?.label ?? 'usage'),
    isAvailable: true,
    windows,
    nextResetAtMillis: primary?.resetAtMillis ?? null,
    extras,
    fetchedAtMillis,
  };
}

// ---------- Ollama (HTML scrape) ----------

export interface OllamaParsed {
  plan: string;
  sessionPercent: number;
  weeklyPercent: number;
  sessionResetAt: number | null;
  weeklyResetAt: number | null;
  sessionModels: [string, number][];
  weeklyModels: [string, number][];
}

export function parseOllamaIsoTime(iso: string): number | null {
  const d = Date.parse(iso);
  return Number.isFinite(d) ? d : null;
}

export function parseOllamaUsageHtml(html: string): OllamaParsed | null {
  const planMatch =
    html.match(/Cloud usage[^<]*<\/span>\s*<span[^>]*class="[^"]*rounded-full[^"]*"[^>]*>\s*(pro|max|free)\s*<\/span/i) ??
    html.match(/<span[^>]*class="[^"]*rounded-full[^"]*text-neutral[^"]*"[^>]*>\s*\n?\s*(pro|max|free)\s*<\/span/i);
  const planRaw = planMatch?.[1]?.trim() ?? '';
  const plan = planRaw ? planRaw.charAt(0).toUpperCase() + planRaw.slice(1).toLowerCase() : '';

  const pctOf = (label: string): number | null => {
    const aria = html.match(new RegExp(`aria-label="${label}\\s+([\\d.]+)%\\s+used`, 'i'));
    if (aria) return parseFloat(aria[1]);
    const vis = html.match(new RegExp(`${label}[^<]*>[\\s\\S]*?([\\d.]+)%\\s*used`, 'i'));
    return vis ? parseFloat(vis[1]) : null;
  };
  const sessionPct = pctOf('Session usage');
  const weeklyPct = pctOf('Weekly usage');
  if (sessionPct === null && weeklyPct === null) return null;

  const dataTimes = [...html.matchAll(/data-time="([^"]+)"/g)].map((m) => m[1]);
  const sessionResetAt = dataTimes[0] ? parseOllamaIsoTime(dataTimes[0]) : null;
  const weeklyResetAt = dataTimes[1] ? parseOllamaIsoTime(dataTimes[1]) : null;

  const headingMatch = html.match(/>\s*Weekly usage/);
  const weeklyStart = headingMatch?.index !== undefined ? headingMatch.index : html.indexOf('Weekly usage');
  const sessionModels: [string, number][] = [];
  const weeklyModels: [string, number][] = [];
  for (const m of html.matchAll(/data-model="([^"]+)"\s+data-requests="(\d+)"/g)) {
    const entry: [string, number] = [m[1], parseInt(m[2], 10) || 0];
    if (weeklyStart === -1 || m.index === undefined || m.index < weeklyStart) sessionModels.push(entry);
    else weeklyModels.push(entry);
  }

  return {
    plan,
    sessionPercent: sessionPct ?? 0,
    weeklyPercent: weeklyPct ?? 0,
    sessionResetAt,
    weeklyResetAt,
    sessionModels,
    weeklyModels,
  };
}

export function ollamaBalanceFrom(parsed: OllamaParsed, fetchedAtMillis: number): ServiceBalanceView {
  const extras: Record<string, string> = {
    plan: parsed.plan,
    'session.pct': String(parsed.sessionPercent),
    'weekly.pct': String(parsed.weeklyPercent),
  };
  if (parsed.sessionResetAt !== null) extras['session.resetAt'] = String(parsed.sessionResetAt);
  if (parsed.weeklyResetAt !== null) extras['weekly.resetAt'] = String(parsed.weeklyResetAt);
  if (parsed.sessionModels.length) extras['session.models'] = parsed.sessionModels.map(([m, n]) => `${m},${n}`).join(';');
  if (parsed.weeklyModels.length) extras['weekly.models'] = parsed.weeklyModels.map(([m, n]) => `${m},${n}`).join(';');
  return {
    service: 'ollama',
    amount: parsed.sessionPercent,
    unit: '%',
    amountKind: 'usedPct',
    primaryLabel: 'session',
    isAvailable: true,
    windows: [
      { key: 'session', label: 'session', usedPct: parsed.sessionPercent, resetAtMillis: parsed.sessionResetAt },
      { key: 'weekly', label: 'weekly', usedPct: parsed.weeklyPercent, resetAtMillis: parsed.weeklyResetAt },
    ],
    nextResetAtMillis: parsed.sessionResetAt,
    extras,
    fetchedAtMillis,
  };
}

// ---------- models.dev + trigger responses ----------

export function parseModelsDev(body: string, providerKey: string): string[] {
  let root: JsonObj | null = null;
  try {
    root = asObj(JSON.parse(body));
  } catch {
    throw RepoError.parse('not-json-object', 'models.dev response is not JSON');
  }
  if (!root) throw RepoError.parse('not-json-object', 'models.dev root is not an object');
  const provider = asObj(root[providerKey]);
  const models = provider ? asObj(provider.models) : null;
  if (!models) throw RepoError.parse('no-models', `No ${providerKey} models`);
  const list = Object.keys(models).sort();
  if (list.length === 0) throw RepoError.parse('models-empty', 'Model list empty');
  return list;
}

export function parseChatResponse(body: string, model: string): TriggerSummary {
  try {
    const root = asObj(JSON.parse(body));
    const choices = Array.isArray(root?.choices) ? root.choices : [];
    const first = asObj(choices[0]);
    const message = first ? asObj(first.message) : null;
    const usage = root ? asObj(root.usage) : null;
    const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
    return {
      model,
      reply: typeof message?.content === 'string' ? message.content : null,
      inputTokens: usage ? str(usage.prompt_tokens) : null,
      outputTokens: usage ? str(usage.completion_tokens) : null,
      totalTokens: usage ? str(usage.total_tokens) : null,
    };
  } catch {
    return { model, reply: null, parseFailed: true };
  }
}

export function parseSseResponse(text: string, model: string): TriggerSummary {
  let outputText = '';
  let inputTokens: string | null = null;
  let outputTokens: string | null = null;
  let responseId: string | null = null;
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const jsonStr = line.slice(6).trim();
    if (jsonStr === '[DONE]') continue;
    try {
      const obj = asObj(JSON.parse(jsonStr));
      if (!obj) continue;
      const type = typeof obj.type === 'string' ? obj.type : '';
      if (type === 'response.output_text.done' && typeof obj.text === 'string') outputText = obj.text;
      if (type === 'response.completed') {
        const resp = asObj(obj.response);
        if (resp) {
          responseId = typeof resp.id === 'string' ? resp.id : responseId;
          const usage = asObj(resp.usage);
          if (usage) {
            inputTokens = usage.input_tokens !== undefined && usage.input_tokens !== null ? String(usage.input_tokens) : inputTokens;
            outputTokens = usage.output_tokens !== undefined && usage.output_tokens !== null ? String(usage.output_tokens) : outputTokens;
          }
        }
      }
    } catch {
      // skip malformed SSE lines
    }
  }
  return { model, reply: outputText, inputTokens, outputTokens, responseId };
}
