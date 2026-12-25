import { cacheIdentityFingerprint, credentialFingerprint, sameRefreshLineage } from '../domain/credential';
import { RepoError, isTransientError } from '../domain/errors';
import { DebugLog } from '../domain/redact';
import type { Credential, ServiceBalanceView, ServiceId } from '../domain/types';
import { credentialStore } from './local/secureCredentials';
import { getCachedBalance, putCachedBalance, removeCachedBalance } from './local/prefs';
import { balanceFetcherFor, fetchCcgoUsagePageRaw, type RepoCtx } from './repositories';
import { sleep } from './remote/http';
import { parseCcgoUsagePage, parseOpenCodeRequestLogs, mapRequestLogsError } from '../domain/parsers';
import { insertRecords, countByScope, getRecords } from './local/usageDb';
import { getSyncMeta, setLastSyncAt, setOpenCodeCheckpoint } from './local/prefs';
import { openCodeScopeForKey, isDemoMode, demoServices } from '../domain/demo';
import { fetchText } from './remote/http';
import { useAppStore } from './store';

class RefreshSession implements RepoCtx {
  stagedCredential: Credential | null = null;
  stagedBalance: ServiceBalanceView | null = null;
  constructor(
    readonly snapshotCredential: Credential,
    readonly snapshotFingerprint: string,
    readonly snapshotRevision: number,
  ) {}
  getCredential(): Credential {
    return this.stagedCredential ?? this.snapshotCredential;
  }
  stageCredential(c: Credential) {
    if (c.service !== this.snapshotCredential.service) throw new Error('service mismatch');
    if (!this.stagedCredential) {
      this.stagedCredential = c;
      return;
    }
    // Keep rotated auth fields if current staged changed fingerprint and candidate did not.
    const baseFp = this.snapshotFingerprint;
    const curChanged = credentialFingerprint(this.stagedCredential) !== baseFp;
    const candChanged = credentialFingerprint(c) !== baseFp;
    const selected = curChanged && !candChanged ? this.stagedCredential : c;
    this.stagedCredential = { ...selected, lastVerifiedAt: Math.max(this.stagedCredential.lastVerifiedAt, c.lastVerifiedAt) } as Credential;
  }
  stageBalance(b: ServiceBalanceView) {
    this.stagedBalance = b;
  }
}

async function commitSession(session: RefreshSession, includeBalance: boolean): Promise<boolean> {
  const svc = session.snapshotCredential.service;
  const current = await credentialStore.get(svc);
  if (!current) return false;
  const currentFp = credentialFingerprint(current);
  const hasWrites = session.stagedCredential !== null || (includeBalance && session.stagedBalance !== null);
  if (!hasWrites) return currentFp === session.snapshotFingerprint;

  const snapshotStillCurrent =
    credentialStore.revisionOf(svc) === session.snapshotRevision && currentFp === session.snapshotFingerprint;
  const canMergeRotated =
    session.stagedCredential !== null &&
    credentialFingerprint(session.stagedCredential) !== session.snapshotFingerprint &&
    currentFp === session.snapshotFingerprint &&
    sameRefreshLineage(session.snapshotCredential, session.stagedCredential);
  if (!snapshotStillCurrent && !canMergeRotated) return false;

  const finalCred = session.stagedCredential ?? current;
  const identityChanged =
    cacheIdentityFingerprint(current) !== cacheIdentityFingerprint(finalCred) &&
    !sameRefreshLineage(current, finalCred);
  if (identityChanged) await removeCachedBalance(svc);
  if (session.stagedCredential) await credentialStore.saveDirect(session.stagedCredential);
  if (includeBalance && session.stagedBalance) await putCachedBalance(svc, session.stagedBalance);
  return true;
}

async function retryTransient<T>(fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!isTransientError(e) || attempt === 2) throw e;
      await sleep(1000 * Math.pow(2, attempt));
    }
  }
  throw last;
}

export async function refreshBalance(service: ServiceId): Promise<ServiceBalanceView> {
  if (isDemoMode() && useAppStore.getState().demoActive && demoServices().includes(service)) {
    const { DEMO_BALANCES } = await import('../domain/demo');
    const b = DEMO_BALANCES.find((x) => x.service === service);
    if (b) {
      const adjusted = { ...b, fetchedAtMillis: Date.now(), windows: b.windows.map((w) => ({ ...w, resetAtMillis: w.resetAtMillis === 0 ? Date.now() + (w.key === 'weekly' || w.label === 'weekly' ? 3 * 86400000 : w.key === 'monthly' || w.label === 'monthly' ? 18 * 86400000 : w.key === 'window_1' ? 4 * 86400000 : 2 * 3600000) : w.resetAtMillis })) };
      await putCachedBalance(service, adjusted).catch(() => undefined);
      return adjusted;
    }
  }
  const snapshot = await credentialStore.snapshot(service);
  if (!snapshot) throw RepoError.invalid('missing credential');
  const session = new RefreshSession(snapshot.credential, snapshot.fingerprint, snapshot.revision);
  const fetcher = balanceFetcherFor(service);
  let result: ServiceBalanceView;
  try {
    result = await retryTransient(() => fetcher(session));
  } catch (e) {
    // Token rotation may already have happened server-side; persist staged credential only.
    if (session.stagedCredential && (snapshot.credential.kind === 'codex' || snapshot.credential.kind === 'claude')) {
      await commitSession(session, false).catch(() => undefined);
    }
    throw e;
  }
  const committed = await commitSession(session, true);
  if (!committed) throw new RepoError('credential-changed', 'Credential changed during refresh; result discarded');
  return result;
}

export async function refreshAllBalances(services: ServiceId[]): Promise<void> {
  await Promise.allSettled(services.map((s) => refreshBalance(s)));
}

// ---------- usage sync ----------

const inFlight = new Set<string>();

function setBusy(key: string, busy: boolean) {
  const cur = useAppStore.getState().syncBusy;
  useAppStore.setState({ syncBusy: { ...cur, [key]: busy } });
}

export interface SyncResultInfo {
  inserted: number;
  scanned: number;
  dropped: number;
  pages: number;
  stopReason: string;
}

const LOG_RETENTION_MS = 30 * 86400000;
const LOG_OVERLAP_MS = 3600000;

export function openCodeLogsWindow(now: number, incremental: boolean, checkpoint: number): { since: number; until: number } {
  const until = Math.max(0, now);
  const floor = Math.max(0, until - LOG_RETENTION_MS);
  const since = incremental && checkpoint > 0 && checkpoint <= until ? Math.max(checkpoint - LOG_OVERLAP_MS, floor) : floor;
  return { since, until };
}

export async function syncOpenCodeLogs(mode: 'full' | 'incremental'): Promise<SyncResultInfo> {
  const cred = await credentialStore.get('opencode_go');
  const key = cred?.kind === 'session' ? cred.apiKey?.trim() : '';
  if (!key) throw RepoError.invalid('missing OpenCode Go API key');
  const scope = openCodeScopeForKey(key);
  if (inFlight.has(scope)) throw new RepoError('unknown', 'Sync already running');
  inFlight.add(scope);
  setBusy(scope, true);
  try {
    const meta = await getSyncMeta(scope);
    const win = openCodeLogsWindow(Date.now(), mode === 'incremental', meta.checkpointUntil);
    let cursor: string | null = null;
    let until = win.until;
    let inserted = 0;
    let scanned = 0;
    let pages = 0;
    const seen = new Set<string>();
    do {
      const curCred = await credentialStore.get('opencode_go');
      const curKey = curCred?.kind === 'session' ? curCred.apiKey?.trim() : '';
      if (!curKey || openCodeScopeForKey(curKey) !== scope) throw new RepoError('credential-changed', 'Credential changed during sync');
      const url = new URL('https://opencode.ai/console/api/request-logs');
      url.searchParams.set('since', String(win.since));
      url.searchParams.set('until', String(until));
      url.searchParams.set('category', 'inference');
      url.searchParams.set('limit', '100');
      if (cursor) url.searchParams.set('cursor', cursor);
      const { status, text, headers } = await fetchText(url.toString(), {
        headers: { Accept: 'application/json', Authorization: `Bearer ${curKey}` },
        redirect: 'manual',
      });
      if (status < 200 || status >= 300) throw mapRequestLogsError(status, text.slice(0, 4096), headers.get('Retry-After'));
      const page = parseOpenCodeRequestLogs(text, scope);
      if (pages === 0 && page.until !== null) {
        until = Math.min(page.until, until);
        if (until < win.since) throw RepoError.parse('malformed', 'request-logs until precedes since');
      } else if (page.until !== null && page.until !== until) {
        throw RepoError.parse('malformed', 'request-logs window changed during pagination');
      }
      if (page.records.some((r) => r.timeCreated < win.since || r.timeCreated > until)) {
        throw RepoError.parse('malformed', 'request logs outside requested window');
      }
      if (page.nextCursor !== null && !page.nextCursor) throw RepoError.parse('malformed', 'empty cursor');
      if (page.nextCursor) {
        if (seen.has(page.nextCursor)) throw RepoError.parse('malformed', 'cursor repeated');
        seen.add(page.nextCursor);
      }
      if (page.records.length > 0) inserted += await insertRecords(page.records);
      scanned += page.records.length;
      pages++;
      cursor = page.nextCursor;
    } while (cursor !== null);
    await setOpenCodeCheckpoint(scope, until, Date.now());
    return { inserted, scanned, dropped: 0, pages, stopReason: 'bottom' };
  } finally {
    inFlight.delete(scope);
    setBusy(scope, false);
  }
}

// CommandCode sync -------------------------------------------------------

class CcgoCtx implements RepoCtx {
  constructor(private cred: Credential) {}
  getCredential() { return this.cred; }
  stageCredential(_c: Credential) { /* read-only sync: no credential writes */ }
  stageBalance(_b: ServiceBalanceView) { /* no-op */ }
}

export async function syncCcgo(mode: 'refreshWindow' | 'incremental' | 'full'): Promise<SyncResultInfo> {
  const scope = 'commandcode';
  if (inFlight.has(scope)) throw new RepoError('unknown', 'Sync already running');
  inFlight.add(scope);
  setBusy(scope, true);
  try {
    const cred = await credentialStore.get('commandcode');
    if (!cred) throw RepoError.invalid('missing CommandCode credential');
    const ctx = new CcgoCtx(cred);
    const existing = mode === 'incremental' ? new Set((await getRecords(scope)).map((x) => x.id)) : new Set<string>();
    const maxPages = mode === 'full' ? 500 : 50;
    let cursor: string | null = null;
    let inserted = 0, scanned = 0, dropped = 0, pages = 0;
    let stop = 'bottom';
    const errors: string[] = [];
    while (true) {
      let page;
      try {
        const { text } = await fetchCcgoUsagePageRaw(ctx, cursor);
        try { page = parseCcgoUsagePage(text); } catch { throw RepoError.parse('malformed', 'CommandCode usage parse failed'); }
      } catch (e) {
        if (cursor === null) throw e;
        errors.push('page error');
        stop = 'page-error';
        break;
      }
      pages++;
      scanned += page.rawCount;
      dropped += page.droppedCount;
      if (page.records.length === 0 && page.rawCount > 0) { stop = 'parse-anomaly'; break; }
      if (mode === 'incremental') {
        const newRecs = page.records.filter((r) => !existing.has(r.id));
        if (page.rawCount > 0 && newRecs.length === 0) { stop = 'hit-existing'; break; }
        inserted += await insertRecords(newRecs);
      } else {
        inserted += await insertRecords(page.records);
      }
      const next = page.nextCursor;
      if (next === null) { stop = 'bottom'; break; }
      if (next === cursor) { stop = 'cursor-stuck'; break; }
      if (pages >= maxPages) { stop = 'max-pages'; break; }
      cursor = next;
    }
    const droppedSignificantly = dropped >= 10 || (scanned > 0 && dropped * 2 >= scanned);
    const abnormal = stop === 'max-pages' || stop === 'parse-anomaly' || stop === 'cursor-stuck' || droppedSignificantly || errors.length > 0;
    if (abnormal) {
      const err: any = new RepoError('server', `Partial CommandCode sync: ${stop}`);
      err.partial = { inserted, scanned, dropped, pages, stopReason: stop };
      throw err;
    }
    await setLastSyncAt(scope, Date.now());
    return { inserted, scanned, dropped, pages, stopReason: stop };
  } finally {
    inFlight.delete(scope);
    setBusy(scope, false);
  }
}

export async function syncServiceUsage(service: ServiceId, mode: 'full' | 'incremental' | 'refreshWindow'): Promise<SyncResultInfo> {
  if (service === 'opencode_go') return syncOpenCodeLogs(mode === 'refreshWindow' ? 'full' : mode);
  if (service === 'commandcode') return syncCcgo(mode === 'full' ? 'full' : mode === 'refreshWindow' ? 'refreshWindow' : 'incremental');
  throw RepoError.parse('malformed', 'usage sync not supported for this service');
}

export { countByScope, getCachedBalance };
export { DebugLog };

export async function withCredentialSession<T>(service: ServiceId, fn: (ctx: RepoCtx) => Promise<T>): Promise<T> {
  const snapshot = await credentialStore.snapshot(service);
  if (!snapshot) throw RepoError.invalid('missing credential');
  const session = new RefreshSession(snapshot.credential, snapshot.fingerprint, snapshot.revision);
  try {
    const result = await fn(session);
    const committed = await commitSession(session, false);
    if (!committed && (session.stagedCredential || session.stagedBalance)) {
      throw new RepoError('credential-changed', 'Credential changed; result discarded');
    }
    return result;
  } catch (e) {
    if (session.stagedCredential && (snapshot.credential.kind === 'codex' || snapshot.credential.kind === 'claude')) {
      await commitSession(session, false).catch(() => undefined);
    }
    throw e;
  }
}
