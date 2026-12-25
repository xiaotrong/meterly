import type { ServiceBalanceView, ServiceId, UsageRecord } from './types';
import { SERVICE_IDS } from './types';
import { sha256Hex } from './pkce';

export function openCodeScopeForKey(key: string): string {
  return `opencode-logs:${sha256Hex(key.trim())}`;
}

export const DEMO_OPENCODE_SCOPE = openCodeScopeForKey('oc_sk_demo0000000000');

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 1.0.4: the long provider-prefixed id exercises middle-ellipsis in the
// model picker, tooltip rows and list labels (demo fixture only).
const MODELS = ['gpt-5.2-codex', 'claude-sonnet-4.5', 'glm-4.6', 'deepseek-v3.2', 'minimax-m2.5', 'anthropic/claude-sonnet-4.5-20250929-thinking-long'];

/** Deterministic demo usage records (no secrets, no real account data). __DEV__ demo mode only.
 *  profile 'commandcode' generates a single-service (CommandCode-only) fixture set
 *  to reproduce the real-device "only CommandCode configured" state. */
export function generateDemoRecords(now: number, profile: 'all' | 'commandcode' = 'all'): UsageRecord[] {
  const rnd = mulberry32(20260715);
  const scopes = profile === 'commandcode' ? ['commandcode'] : [DEMO_OPENCODE_SCOPE, 'commandcode'];
  const out: UsageRecord[] = [];
  const dayMs = 86400000;
  for (let i = 0; i < 260; i++) {
    const scope = scopes[i % scopes.length];
    const daysAgo = Math.floor(rnd() * 30);
    const timeCreated = Math.floor((now - daysAgo * dayMs - Math.floor(rnd() * dayMs)) / 1000) * 1000;
    const model = MODELS[Math.floor(rnd() * MODELS.length)];
    const input = Math.floor(1000 + rnd() * 50000);
    const cacheRead = scope === 'commandcode' ? 0 : Math.floor(rnd() * input * 0.6);
    const output = Math.floor(200 + rnd() * 8000);
    const reasoning = Math.floor(rnd() * 3000);
    const priced = rnd() > 0.12;
    const cost = priced ? Math.round((input * 0.000003 + output * 0.000015) * 1000000) / 1000000 : null;
    const rec: UsageRecord = {
      id: `demo-${scope === 'commandcode' ? 'cc' : 'oc'}-${String(i).padStart(4, '0')}`,
      workspaceId: scope,
      timeCreated,
      timeUpdated: timeCreated + 2000,
      model,
      provider: scope === 'commandcode' ? 'commandcode' : 'opencode',
      inputTokens: input,
      outputTokens: output,
      reasoningTokens: reasoning,
      cacheReadTokens: cacheRead,
      cacheWrite5mTokens: scope === 'commandcode' ? 0 : Math.floor(rnd() * 2000),
      cacheWrite1hTokens: scope === 'commandcode' ? 0 : Math.floor(rnd() * 1000),
      cost,
      keyId: '',
      sessionId: `demo-session-${i % 7}`,
      enrichmentPlan: '',
      requestCount: 1,
      cacheReadReported: scope !== 'commandcode',
      durationMs: 800 + Math.floor(rnd() * 6000),
      timeToFirstTokenMs: 200 + Math.floor(rnd() * 900),
      outcome: rnd() > 0.06 ? 'success' : 'error',
      statusCode: rnd() > 0.06 ? 200 : 500,
      errorCode: null,
      reasoningEffort: 'medium',
      cacheWriteTokensUnspecified: 0,
    };
    rec.totalTokens = input + output + reasoning + cacheRead;
    out.push(rec);
  }
  // Sparse older history so the 365-day heatmap has texture beyond the last month.
  for (let i = 0; i < 170; i++) {
    const scope = scopes[i % scopes.length];
    const daysAgo = 31 + Math.floor(rnd() * 334);
    const timeCreated = Math.floor((now - daysAgo * dayMs - Math.floor(rnd() * dayMs)) / 1000) * 1000;
    const model = MODELS[Math.floor(rnd() * MODELS.length)];
    const input = Math.floor(500 + rnd() * 30000);
    const output = Math.floor(100 + rnd() * 5000);
    const cacheRead = scope === 'commandcode' ? 0 : Math.floor(rnd() * input * 0.5);
    const rec: UsageRecord = {
      id: `demo-old-${String(i).padStart(4, '0')}`,
      workspaceId: scope,
      timeCreated,
      timeUpdated: timeCreated + 1500,
      model,
      provider: scope === 'commandcode' ? 'commandcode' : 'opencode',
      inputTokens: input,
      outputTokens: output,
      reasoningTokens: Math.floor(rnd() * 1500),
      cacheReadTokens: cacheRead,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cost: Math.round((input * 0.000003 + output * 0.000015) * 1000000) / 1000000,
      keyId: '',
      sessionId: `demo-session-${i % 5}`,
      enrichmentPlan: '',
      requestCount: 1,
      cacheReadReported: scope !== 'commandcode',
      durationMs: 700 + Math.floor(rnd() * 5000),
      timeToFirstTokenMs: 180 + Math.floor(rnd() * 700),
      outcome: 'success',
      statusCode: 200,
      errorCode: null,
      reasoningEffort: 'medium',
      cacheWriteTokensUnspecified: 0,
    };
    rec.totalTokens = rec.inputTokens + rec.outputTokens + rec.reasoningTokens + rec.cacheReadTokens;
    out.push(rec);
  }
  out.sort((a, b) => b.timeCreated - a.timeCreated);
  return out;
}

export const DEMO_BALANCES: ServiceBalanceView[] = [
  {
    service: 'deepseek', amount: 128.4, unit: '¥', amountKind: 'money', primaryLabel: 'balance', isAvailable: true,
    windows: [], extras: { totalBalance: '128.40', grantedBalance: '8.00', toppedUpBalance: '120.40', currency: 'CNY' }, fetchedAtMillis: 0,
  },
  {
    service: 'opencode_go', amount: 62, unit: '%', amountKind: 'usedPct', primaryLabel: 'rolling', isAvailable: true,
    windows: [
      { key: 'rolling', label: '5h', usedPct: 62, resetAtMillis: 0 },
      { key: 'weekly', label: 'weekly', usedPct: 41, resetAtMillis: 0 },
      { key: 'monthly', label: 'monthly', usedPct: 23, resetAtMillis: 0 },
    ],
    extras: {}, fetchedAtMillis: 0,
  },
  {
    service: 'commandcode', amount: 42.5, unit: '$', amountKind: 'remainingMoney', primaryLabel: 'monthlyRemaining', isAvailable: true,
    windows: [
      { key: 'fiveHour', label: '5h', usedPct: null, resetAtMillis: null },
      { key: 'weekly', label: 'weekly', usedPct: null, resetAtMillis: null },
      { key: 'monthly', label: 'monthly', usedPct: 39.3, resetAtMillis: 0 },
    ],
    monthlySpent: 27.5, totalQuota: 70, extras: { planName: 'GOAT', monthlyTotal: '70' }, fetchedAtMillis: 0,
  },
  {
    service: 'codex', amount: 38, unit: '%', amountKind: 'usedPct', primaryLabel: '5h', isAvailable: true,
    windows: [
      { key: 'window_0', label: '5h', usedPct: 38, remainingPct: 62, resetAtMillis: 0, group: 'codex' },
      { key: 'window_1', label: 'weekly', usedPct: 21, remainingPct: 79, resetAtMillis: 0, group: 'codex' },
    ],
    extras: { plan: 'plus' }, fetchedAtMillis: 0,
  },
  {
    service: 'claude', amount: 34, unit: '%', amountKind: 'usedPct', primaryLabel: 'fiveHour', isAvailable: true,
    windows: [
      { key: 'fiveHour', label: '5h', usedPct: 34, resetAtMillis: 0 },
      { key: 'weekly', label: 'weekly', usedPct: 47, resetAtMillis: 0 },
      { key: 'model_0', label: 'Opus', usedPct: 55, resetAtMillis: 0 },
    ],
    extras: { plan: 'max' }, fetchedAtMillis: 0,
  },
  {
    service: 'ollama', amount: 18, unit: '%', amountKind: 'usedPct', primaryLabel: 'session', isAvailable: true,
    windows: [
      { key: 'session', label: 'session', usedPct: 18, resetAtMillis: 0 },
      { key: 'weekly', label: 'weekly', usedPct: 44, resetAtMillis: 0 },
    ],
    extras: { plan: 'Pro', 'session.models': 'gpt-oss:120b,42;kimi-k2,18', 'weekly.models': 'gpt-oss:120b,310' }, fetchedAtMillis: 0,
  },
];

export function isDemoMode(): boolean {
  // Double guard: env flag AND dev build. Release bundles must never enable demo data.
  const env = (globalThis as any).process?.env?.EXPO_PUBLIC_RAINY_DEMO;
  return typeof __DEV__ !== 'undefined' && __DEV__ === true && env === '1';
}

/**
 * Demo fixture profile. 'all' = every service configured (original demo);
 * 'commandcode' = ONLY CommandCode configured (EXPO_PUBLIC_RAINY_DEMO_PROFILE=commandcode),
 * reproducing the single-service state reported from the real device. Same
 * double guard as demo mode: release builds always get 'all' semantics=false
 * because isDemoMode() is false there (demoActive gates every use).
 */
export type DemoProfile = 'all' | 'commandcode';
export function demoProfile(): DemoProfile {
  if (!isDemoMode()) return 'all';
  const p = (globalThis as any).process?.env?.EXPO_PUBLIC_RAINY_DEMO_PROFILE;
  return p === 'commandcode' ? 'commandcode' : 'all';
}

export function demoServices(): ServiceId[] {
  return demoProfile() === 'commandcode' ? ['commandcode'] : [...SERVICE_IDS];
}

export function demoWindowResetAt(now: number, w: { key: string; label: string; resetAtMillis: number | null; usedPct?: number | null }): number | null {
  if (w.usedPct === null) return null;
  if (w.resetAtMillis !== 0 && w.resetAtMillis !== null) return w.resetAtMillis;
  const k = `${w.key} ${w.label}`.toLowerCase();
  if (k.includes('monthly')) return now + 18 * 86400000;
  if (k.includes('weekly')) return now + 3 * 86400000 + 2 * 3600000;
  if (k === 'window_1 ') return now + 4 * 86400000;
  return now + 2 * 3600000;
}
