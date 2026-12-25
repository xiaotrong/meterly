/* eslint-disable import/first -- jest.mock() blocks must precede the module under test import */
// State-matrix tests for the single-service (CommandCode-only) fixes:
// default service selection, cache availability semantics, central error
// mapping, demo single-service profile, and CommandCode activity aggregation.
// Pure logic only — no real credentials, no network.

jest.mock('@react-native-async-storage/async-storage', () => {
  const m = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: async (k: string) => (m.has(k) ? m.get(k)! : null),
      setItem: async (k: string, v: string) => { m.set(k, v); },
      removeItem: async (k: string) => { m.delete(k); },
      __map: m,
    },
  };
});

jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));
jest.mock('../data/refresh', () => ({ refreshAllBalances: async () => undefined }));
jest.mock('../data/local/usageDb', () => ({ getRecords: async () => [], countByScope: async () => 0 }));

jest.mock('../data/local/secureCredentials', () => ({
  credentialStore: { get: async () => null, snapshot: async () => null, revisionOf: () => 0 },
}));

jest.mock('../data/store', () => {
  const state: any = { demoActive: false, prefs: { locale: 'system' } };
  return { useAppStore: (sel: any) => sel(state) };
});

import { pickDefaultUsageService } from '../data/hooks';
import { cacheDataAvailable } from '../domain/aggregate';
import { errorText, syncErrorText, syncStopReasonText } from '../domain/errorText';
import { RepoError } from '../domain/errors';
import { generateDemoRecords, demoServices } from '../domain/demo';
import { computeAllViews, computeHeatmapStats } from '../domain/heatmap';
import { translate } from '../i18n';
import { isSyncStale, setLastSyncAt } from '../data/local/prefs';
import type { CredentialState, UsageRecord } from '../domain/types';

const tHans = (k: string, ...a: (string | number)[]) => translate('zh-Hans', k, ...a);
const tEn = (k: string, ...a: (string | number)[]) => translate('en', k, ...a);

function states(partial: Record<string, CredentialState>): any {
  const base: any = {};
  for (const s of ['opencode_go', 'commandcode', 'deepseek', 'codex', 'claude', 'ollama']) {
    base[s] = { state: partial[s] ?? 'not-configured', lastVerifiedAt: 0 };
  }
  return base;
}

describe('default usage service selection', () => {
  it('only CommandCode configured -> commandcode (real-device bug)', () => {
    expect(pickDefaultUsageService(states({ commandcode: 'ok' }))).toBe('commandcode');
    expect(pickDefaultUsageService(states({ commandcode: 'warning' }))).toBe('commandcode');
  });
  it('only OpenCode configured -> opencode_go', () => {
    expect(pickDefaultUsageService(states({ opencode_go: 'ok' }))).toBe('opencode_go');
  });
  it('both configured -> opencode_go (unchanged default)', () => {
    expect(pickDefaultUsageService(states({ opencode_go: 'ok', commandcode: 'ok' }))).toBe('opencode_go');
  });
  it('neither configured -> opencode_go (configure guide)', () => {
    expect(pickDefaultUsageService(states({}))).toBe('opencode_go');
    expect(pickDefaultUsageService(null)).toBe('opencode_go');
    expect(pickDefaultUsageService(undefined)).toBe('opencode_go');
  });
});

function rec(partial: Partial<UsageRecord>): UsageRecord {
  return {
    id: 'x', workspaceId: 'commandcode', timeCreated: 1000, timeUpdated: 1000, model: 'm', provider: '',
    inputTokens: 100, outputTokens: 10, reasoningTokens: 0, cacheReadTokens: 0,
    cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, cost: null, keyId: '', sessionId: '', enrichmentPlan: '',
    requestCount: 1, ...partial,
  };
}

describe('cache data availability', () => {
  it('CommandCode new format (reported=false, zeros) -> not available', () => {
    const recs = [rec({ cacheReadReported: false }), rec({ cacheReadReported: false })];
    expect(cacheDataAvailable(recs, true)).toBe(false);
  });
  it('CommandCode legacy rows with positive cache -> available', () => {
    const recs = [rec({ cacheReadTokens: 0 }), rec({ cacheReadTokens: 42 })];
    expect(cacheDataAvailable(recs, true)).toBe(true);
  });
  it('CommandCode legacy new-format rows (undefined reported, all zero) -> not available', () => {
    expect(cacheDataAvailable([rec({}), rec({})], true)).toBe(false);
  });
  it('CommandCode explicitly reported zeros -> available (real zeros)', () => {
    expect(cacheDataAvailable([rec({ cacheReadReported: true })], true)).toBe(true);
  });
  it('OpenCode Go always available (server reports the field)', () => {
    expect(cacheDataAvailable([rec({ workspaceId: 'opencode-logs:x' })], false)).toBe(true);
    expect(cacheDataAvailable([], false)).toBe(true);
  });
});

describe('central error mapping', () => {
  it('missing CommandCode cookie -> explicit cookie guidance, not invalid/unknown', () => {
    const e = RepoError.invalid('missing CommandCode cookie');
    const zh = errorText(tHans, e);
    expect(zh).toContain('Session Cookie');
    expect(zh).not.toContain('未知错误');
    expect(errorText(tEn, e)).toContain('cookie');
  });
  it('missing CommandCode API key -> explicit key guidance', () => {
    expect(errorText(tHans, RepoError.invalid('missing CommandCode API key'))).toContain('API Key');
  });
  it('Sync already running -> sync_in_progress', () => {
    const e = new RepoError('unknown', 'Sync already running');
    expect(errorText(tHans, e)).toBe(tHans('sync_in_progress'));
    expect(syncErrorText(tHans, e)).toBe(tHans('sync_in_progress'));
  });
  it('401/403 invalid credential, 429 rate-limited with retry, 5xx server, parse, network', () => {
    expect(errorText(tHans, RepoError.invalid('HTTP 401'))).toBe(tHans('error_credential_invalid_reconfigure'));
    const rl = new RepoError('rate-limited', 'Rate limited', { retryAfterSeconds: 120 });
    expect(errorText(tHans, rl)).toContain('120');
    expect(errorText(tHans, RepoError.server(502))).toContain('502');
    expect(errorText(tHans, new RepoError('server', 'x'))).toBe(tHans('error_server_generic'));
    expect(errorText(tHans, RepoError.parse('malformed', 'bad'))).toBe(tHans('error_parse_malformed'));
    expect(errorText(tHans, RepoError.network())).toBe(tHans('error_network_check'));
  });
  it('partial sync keeps inserted count + readable stop reason (never unknown)', () => {
    const err: any = new RepoError('server', 'Partial CommandCode sync: page-error');
    err.partial = { inserted: 100, scanned: 100, dropped: 0, pages: 1, stopReason: 'page-error' };
    const text = syncErrorText(tHans, err)!;
    expect(text).toContain('100');
    expect(text).toContain(tHans('sync_reason_page_error'));
    expect(text).not.toContain('未知错误');
  });
  it('stop reasons map to distinct readable text', () => {
    expect(syncStopReasonText(tEn, 'cursor-stuck')).toBe(translate('en', 'sync_reason_cursor_stuck'));
    expect(syncStopReasonText(tEn, 'max-pages')).toBe(translate('en', 'sync_reason_max_pages'));
    expect(syncStopReasonText(tEn, 'parse-anomaly')).toBe(translate('en', 'sync_reason_parse_anomaly'));
    expect(syncStopReasonText(tEn, undefined)).toBe(translate('en', 'sync_reason_partial'));
  });
  it('AbortError maps to null (leaving page mid-sync is silent)', () => {
    const e = new Error('aborted');
    e.name = 'AbortError';
    expect(syncErrorText(tHans, e)).toBeNull();
  });
});

describe('demo single-service profile fixtures', () => {
  const now = Date.parse('2026-09-01T12:00:00Z');
  it('commandcode profile: every record is commandcode scope, 250+ records', () => {
    const recs = generateDemoRecords(now, 'commandcode');
    expect(recs.length).toBeGreaterThanOrEqual(250);
    expect(new Set(recs.map((r) => r.workspaceId))).toEqual(new Set(['commandcode']));
    expect(recs.every((r) => r.cacheReadReported === false)).toBe(true);
    expect(recs.every((r) => r.cacheReadTokens === 0 && r.cacheWrite5mTokens === 0 && r.cacheWrite1hTokens === 0)).toBe(true);
    expect(cacheDataAvailable(recs, true)).toBe(false);
  });
  it('default profile: both scopes present', () => {
    const recs = generateDemoRecords(now);
    expect(new Set(recs.map((r) => r.workspaceId)).size).toBe(2);
  });
  it('demoServices() without profile env returns all services', () => {
    expect(demoServices()).toHaveLength(6);
  });
  it('CommandCode demo records aggregate into a non-empty activity heatmap', () => {
    const recs = generateDemoRecords(now, 'commandcode');
    const views = computeAllViews(recs, -1, now);
    expect(views.dailyData.length).toBeGreaterThan(0);
    const stats = computeHeatmapStats(views.dailyData);
    expect(stats.totalTokens).toBeGreaterThan(0);
    const dayMs = 86400000;
    const windowStart = Math.floor(now / dayMs) * dayMs - 364 * dayMs;
    const expected = recs
      .filter((r) => Math.floor(r.timeCreated / dayMs) * dayMs >= windowStart)
      .reduce((a, r) => a + r.inputTokens + r.outputTokens + r.reasoningTokens + r.cacheReadTokens, 0);
    expect(stats.totalTokens).toBe(expected);
  });
});

describe('sync staleness semantics', () => {
  it('never-synced scope is stale; after a successful sync timestamp it clears', async () => {
    const scope = 'commandcode';
    expect(await isSyncStale(scope)).toBe(true);
    await setLastSyncAt(scope, Date.now());
    expect(await isSyncStale(scope)).toBe(false);
    await setLastSyncAt(scope, Date.now() - 13 * 3600000);
    expect(await isSyncStale(scope)).toBe(true);
  });
});
