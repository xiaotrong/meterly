/* eslint-disable import/first -- jest.mock() blocks must precede the module under test import */
// Integration test for the CommandCode usage sync engine against a local mock
// server (no real credentials, no network). The mock honours the same cursor
// protocol as the original Kotlin implementation:
//  - page size 100, records newest-first
//  - cursor = base64url({"createdAt":"...","id":"..."}) of the last seen record
//  - server nextCursor may be null (old format) -> client self-encodes fallback

const g = globalThis as any;
function mockDbStore(): Map<string, any> {
  if (!g.__mockDbStore) g.__mockDbStore = new Map<string, any>();
  return g.__mockDbStore;
}
function mockServerState() {
  if (!g.__mockServer) g.__mockServer = { records: [], mode: 'null-cursor', urls: [] };
  return g.__mockServer;
}

jest.mock('../data/store', () => {
  let state: any = { syncBusy: {}, demoActive: false };
  return {
    useAppStore: Object.assign(() => state, {
      getState: () => state,
      setState: (patch: any) => { state = { ...state, ...patch }; },
    }),
  };
});

jest.mock('@react-native-async-storage/async-storage', () => {
  const m = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: async (k: string) => (m.has(k) ? m.get(k)! : null),
      setItem: async (k: string, v: string) => { m.set(k, v); },
      removeItem: async (k: string) => { m.delete(k); },
    },
  };
});

jest.mock('../data/local/secureCredentials', () => ({
  credentialStore: {
    get: async (svc: string) => {
      if (svc !== 'commandcode') return null;
      return {
        kind: 'session', service: 'commandcode', token: 'test-token',
        cookies: [
          { name: '__Secure-commandcode_prod_session', value: 'fake-session-value' },
          { name: '__Secure-commandcode_prod_refresh', value: 'fake-refresh-value' },
        ],
        lastVerifiedAt: 1,
      };
    },
    snapshot: async () => null,
    revisionOf: () => 0,
    saveDirect: async () => undefined,
    save: async () => undefined,
    remove: async () => undefined,
  },
}));

jest.mock('../data/local/usageDb', () => {
  const gg = globalThis as any;
  if (!gg.__mockDbStore) gg.__mockDbStore = new Map();
  const store = gg.__mockDbStore as Map<string, any>;
  const all = () => [...store.values()];
  return {
    insertRecords: async (recs: any[]) => {
      let inserted = 0;
      for (const r of recs) {
        const key = `${r.workspaceId}::${r.id}`;
        if (!store.has(key)) { store.set(key, r); inserted++; }
      }
      return inserted;
    },
    getRecords: async (scope: string) => all().filter((r) => r.workspaceId === scope).sort((a, b) => b.timeCreated - a.timeCreated),
    countByScope: async (scope: string) => all().filter((r) => r.workspaceId === scope).length,
  };
});

function decodeCursor(c: string): { createdAt: string; id: string } {
  const b64 = c.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}
function encodeCursor(id: string, createdAtIso: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAtIso, id }), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

jest.mock('../data/remote/http', () => ({
  sleep: async () => undefined,
  fetchText: async (url: string) => {
    const gg = globalThis as any;
    if (!gg.__mockServer) gg.__mockServer = { records: [], mode: 'null-cursor', urls: [] };
    const st = gg.__mockServer as { records: any[]; mode: string; urls: string[] };
    st.urls.push(url);
    const u = new URL(url);
    const cursor = u.searchParams.get('cursor');
    const pageIdx = st.urls.length - 1;
    if (st.mode === 'fail-page-2' && pageIdx === 1) {
      return { status: 500, text: 'boom', headers: { get: () => null } };
    }
    let start = 0;
    if (cursor && cursor !== 'null') {
      const b64 = cursor.replace(/-/g, '+').replace(/_/g, '/');
      const dec = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
      const idx = st.records.findIndex((r) => r.id === dec.id);
      start = idx >= 0 ? idx + 1 : st.records.length;
    }
    const slice = st.records.slice(start, start + 100);
    const isLast = start + slice.length >= st.records.length;
    let nextCursor: string | null = null;
    if (!isLast && slice.length) {
      const last = slice[slice.length - 1];
      const enc = Buffer.from(JSON.stringify({ createdAt: last.createdAt, id: last.id }), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      if (st.mode === 'server-cursor') nextCursor = enc;
      else if (st.mode === 'string-null-cursor') nextCursor = 'null';
      else if (st.mode === 'stuck-cursor') nextCursor = cursor ?? enc;
    }
    return { status: 200, text: JSON.stringify({ usages: slice, nextCursor }), headers: { get: () => null } };
  },
}));

import { syncCcgo } from '../data/refresh';

interface ServerRec { id: string; createdAt: string; tokensIn: number; tokensOut: number; meta: any }

function makeRecords(n: number): ServerRec[] {
  const base = Date.parse('2026-09-01T12:00:00.000Z');
  const out: ServerRec[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      id: `rec-${String(i).padStart(4, '0')}`,
      createdAt: new Date(base - i * 61000).toISOString(),
      tokensIn: 1000 + i,
      tokensOut: 500,
      meta: { model: 'test-model', totalCost: 0.001 },
    });
  }
  return out;
}

const dbStore = mockDbStore();
const serverState = mockServerState() as { records: ServerRec[]; mode: string; urls: string[] };

function setServer(recs: ServerRec[], mode: string) {
  const st = mockServerState();
  st.records = recs;
  st.mode = mode;
  st.urls = [];
}

beforeEach(() => {
  dbStore.clear();
  setServer(makeRecords(250), 'null-cursor');
});

describe('CCGO sync engine (mock server, Kotlin cursor protocol)', () => {
  it('full sync with server nextCursor=null self-encodes fallback and fetches all 250', async () => {
    const res = await syncCcgo('full');
    expect(serverState.urls.length).toBe(3);
    expect(res.inserted).toBe(250);
    expect(res.scanned).toBe(250);
    expect(res.pages).toBe(3);
    expect(res.stopReason).toBe('bottom');
    expect(dbStore.size).toBe(250);
    expect(serverState.urls[1]).toContain('cursor=');
  });

  it('full sync with server-provided nextCursor fetches all 250', async () => {
    setServer(makeRecords(250), 'server-cursor');
    const res = await syncCcgo('full');
    expect(res.inserted).toBe(250);
    expect(serverState.urls.length).toBe(3);
  });

  it('repeat full sync dedupes (no growth)', async () => {
    await syncCcgo('full');
    const res2 = await syncCcgo('full');
    expect(res2.inserted).toBe(0);
    expect(dbStore.size).toBe(250);
  });

  it('incremental after full sync stops at hit-existing with 0 inserted', async () => {
    await syncCcgo('full');
    mockServerState().urls = [];
    const res = await syncCcgo('incremental');
    expect(res.inserted).toBe(0);
    expect(res.stopReason).toBe('hit-existing');
    expect(serverState.urls.length).toBe(1);
  });

  it('page-2 failure surfaces partial with 100 inserted and page-error stop', async () => {
    setServer(makeRecords(250), 'fail-page-2');
    let caught: any = null;
    try { await syncCcgo('refreshWindow'); } catch (e) { caught = e; }
    expect(caught).toBeTruthy();
    expect(caught.partial).toBeTruthy();
    expect(caught.partial.inserted).toBe(100);
    expect(caught.partial.stopReason).toBe('page-error');
    expect(dbStore.size).toBe(100);
  });

  it('incremental trap: after partial page-1-only sync, incremental stops immediately; refreshWindow completes', async () => {
    setServer(makeRecords(250), 'fail-page-2');
    await expect(syncCcgo('refreshWindow')).rejects.toBeTruthy();
    expect(dbStore.size).toBe(100);
    setServer(makeRecords(250), 'null-cursor');
    const res = await syncCcgo('incremental');
    // Kotlin semantics: full first page already present -> stop. User-initiated
    // refresh must therefore use refreshWindow, not incremental.
    expect(res.stopReason).toBe('hit-existing');
    expect(dbStore.size).toBe(100);
    const res2 = await syncCcgo('refreshWindow');
    expect(res2.inserted).toBe(150);
    expect(dbStore.size).toBe(250);
  });

  it('1000 records paginate fully in refreshWindow (50-page cap not hit)', async () => {
    setServer(makeRecords(1000), 'null-cursor');
    const res = await syncCcgo('refreshWindow');
    expect(res.inserted).toBe(1000);
    expect(res.pages).toBe(11); // 10 full pages + 1 empty bottom probe (same as Kotlin)
    expect(dbStore.size).toBe(1000);
  });

  it('scope isolation: commandcode records never land in other scopes', async () => {
    await syncCcgo('full');
    const scopes = new Set([...dbStore.values()].map((r) => r.workspaceId));
    expect(scopes).toEqual(new Set(['commandcode']));
  });

  it('cursor fallback encodes millisecond timestamps byte-identically (Kotlin format)', async () => {
    const recs = makeRecords(150);
    setServer(recs, 'null-cursor');
    await syncCcgo('full');
    const cursorParam = new URL(serverState.urls[1]).searchParams.get('cursor')!;
    const dec = decodeCursor(cursorParam);
    expect(dec.id).toBe('rec-0099');
    expect(dec.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(dec.createdAt).toBe(recs[99].createdAt);
    expect(cursorParam).toBe(encodeCursor('rec-0099', recs[99].createdAt));
  });

  it('string "null" server cursor does not loop forever (treated as missing)', async () => {
    setServer(makeRecords(250), 'string-null-cursor');
    const res = await syncCcgo('full');
    expect(res.inserted).toBe(250);
    expect(serverState.urls.length).toBe(3);
  });
});
