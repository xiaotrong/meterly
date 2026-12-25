import * as SecureStore from 'expo-secure-store';
import type { Credential, ServiceId } from '../../domain/types';
import { packSecretValue, unpackSecretValue } from '../../domain/securePack';
import { credentialFingerprint } from '../../domain/credential';

const CHUNK = 1000;
const SECURE_OPTS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
function setSecure(k: string, v: string) { return SecureStore.setItemAsync(k, v, SECURE_OPTS); }

interface Meta {
  gen: number;
  kind: Credential['kind'];
  fields: string[];
  lastVerifiedAt: number;
}

const metaKey = (svc: ServiceId) => `cred.${svc}.meta`;
const fieldBase = (svc: ServiceId, gen: number, field: string) => `cred.${svc}.f_${field}.g${gen}`;

const revisions = new Map<ServiceId, number>();
let mutationChain: Promise<unknown> = Promise.resolve();
function withMutex<T>(fn: () => Promise<T>): Promise<T> {
  const run = mutationChain.then(fn, fn);
  mutationChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function credFields(cred: Credential): Record<string, string> {
  switch (cred.kind) {
    case 'apiKey':
      return { key: cred.key };
    case 'session': {
      const f: Record<string, string> = {};
      if (cred.apiKey !== undefined) f.apiKey = cred.apiKey;
      if (cred.token !== undefined) f.token = cred.token;
      if (cred.ollamaCookie !== undefined) f.ollamaCookie = cred.ollamaCookie;
      if (cred.cookies !== undefined) f.cookies = JSON.stringify(cred.cookies);
      return f;
    }
    case 'codex':
      return { accessToken: cred.accessToken, refreshToken: cred.refreshToken, accountId: cred.accountId, expiresAt: String(cred.expiresAt) };
    case 'claude':
      return {
        accessToken: cred.accessToken,
        refreshToken: cred.refreshToken,
        accountId: cred.accountId,
        subscriptionType: cred.subscriptionType ?? '',
        expiresAt: String(cred.expiresAt),
      };
  }
}

async function readMeta(svc: ServiceId): Promise<Meta | null> {
  try {
    const raw = await SecureStore.getItemAsync(metaKey(svc));
    return raw ? (JSON.parse(raw) as Meta) : null;
  } catch {
    return null;
  }
}

async function deleteGenKeys(svc: ServiceId, meta: Meta) {
  for (const field of meta.fields) {
    const base = fieldBase(svc, meta.gen, field);
    const packed = packSecretValue(base, '', CHUNK);
    void packed;
    // Enumerate chunk keys by probing count meta then slices
    try {
      const countRaw = await SecureStore.getItemAsync(`${base}.__count`);
      const count = countRaw ? parseInt(countRaw, 10) : 0;
      if (count > 0) {
        for (let i = 0; i < count; i++) await SecureStore.deleteItemAsync(`${base}.${i}`);
        await SecureStore.deleteItemAsync(`${base}.__count`);
      } else {
        await SecureStore.deleteItemAsync(base);
      }
    } catch {
      // best effort
    }
  }
}

async function getUnlocked(svc: ServiceId): Promise<Credential | null> {
  const meta = await readMeta(svc);
  if (!meta) return null;
  const entries: Record<string, string | null> = {};
  for (const field of meta.fields) {
    const base = fieldBase(svc, meta.gen, field);
    entries[base] = await SecureStore.getItemAsync(base);
    const countRaw = await SecureStore.getItemAsync(`${base}.__count`);
    if (countRaw) {
      const n = parseInt(countRaw, 10);
      entries[`${base}.__count`] = countRaw;
      for (let i = 0; i < n; i++) entries[`${base}.${i}`] = await SecureStore.getItemAsync(`${base}.${i}`);
    }
  }
  const read = (f: string) => unpackSecretValue(fieldBase(svc, meta.gen, f), entries);
  switch (meta.kind) {
    case 'apiKey': {
      const key = read('key');
      return key === null ? null : ({ kind: 'apiKey', service: svc, key, lastVerifiedAt: meta.lastVerifiedAt }) as Credential;
    }
    case 'session': {
      const cookiesRaw = read('cookies');
      return {
        kind: 'session',
        service: svc,
        apiKey: read('apiKey') ?? undefined,
        token: read('token') ?? undefined,
        ollamaCookie: read('ollamaCookie') ?? undefined,
        cookies: cookiesRaw ? JSON.parse(cookiesRaw) : undefined,
        lastVerifiedAt: meta.lastVerifiedAt,
      } as Credential;
    }
    case 'codex':
      return {
        kind: 'codex',
        service: svc,
        accessToken: read('accessToken') ?? '',
        refreshToken: read('refreshToken') ?? '',
        accountId: read('accountId') ?? '',
        expiresAt: parseInt(read('expiresAt') ?? '0', 10) || 0,
        lastVerifiedAt: meta.lastVerifiedAt,
      } as Credential;
    case 'claude':
      return {
        kind: 'claude',
        service: svc,
        accessToken: read('accessToken') ?? '',
        refreshToken: read('refreshToken') ?? '',
        accountId: read('accountId') ?? '',
        subscriptionType: read('subscriptionType') || null,
        expiresAt: parseInt(read('expiresAt') ?? '0', 10) || 0,
        lastVerifiedAt: meta.lastVerifiedAt,
      } as Credential;
  }
}

async function putUnlocked(cred: Credential): Promise<void> {
  const svc = cred.service;
  const old = await readMeta(svc);
  const gen = (old?.gen ?? 0) + 1;
  const fields = credFields(cred);
  const names = Object.keys(fields);
  for (const name of names) {
    const packed = packSecretValue(fieldBase(svc, gen, name), fields[name], CHUNK);
    for (const [k, v] of Object.entries(packed)) {
      await setSecure(k, v);
    }
  }
  const meta: Meta = { gen, kind: cred.kind, fields: names, lastVerifiedAt: cred.lastVerifiedAt };
  await setSecure(metaKey(svc), JSON.stringify(meta));
  revisions.set(svc, (revisions.get(svc) ?? 0) + 1);
  if (old && old.gen !== gen) await deleteGenKeys(svc, old);
}

export interface CredentialSnapshot {
  credential: Credential;
  revision: number;
  fingerprint: string;
}

export const credentialStore = {
  get(service: ServiceId): Promise<Credential | null> {
    return withMutex(() => getUnlocked(service));
  },
  async snapshot(service: ServiceId): Promise<CredentialSnapshot | null> {
    return withMutex(async () => {
      const cred = await getUnlocked(service);
      if (!cred) return null;
      return { credential: cred, revision: revisions.get(service) ?? 0, fingerprint: credentialFingerprint(cred) ?? '' };
    });
  },
  revisionOf(service: ServiceId): number {
    return revisions.get(service) ?? 0;
  },
  save(cred: Credential): Promise<void> {
    return withMutex(() => putUnlocked(cred));
  },
  /** Direct save used by commit paths (already inside session logic, still mutex-guarded). */
  saveDirect(cred: Credential): Promise<void> {
    return withMutex(() => putUnlocked(cred));
  },
  remove(service: ServiceId): Promise<void> {
    return withMutex(async () => {
      const meta = await readMeta(service);
      await SecureStore.deleteItemAsync(metaKey(service));
      revisions.set(service, (revisions.get(service) ?? 0) + 1);
      if (meta) await deleteGenKeys(service, meta);
    });
  },
  // OAuth short-lived session (verifier/state), 10-minute TTL enforced by caller timestamp check.
  async saveOAuthSession(data: { verifier: string; state: string; createdAt: number }): Promise<void> {
    const packed = packSecretValue('oauth.codex.session', JSON.stringify(data), CHUNK);
    for (const [k, v] of Object.entries(packed)) await setSecure(k, v);
  },
  async getOAuthSession(): Promise<{ verifier: string; state: string; createdAt: number } | null> {
    const entries: Record<string, string | null> = {};
    entries['oauth.codex.session'] = await SecureStore.getItemAsync('oauth.codex.session');
    const countRaw = await SecureStore.getItemAsync('oauth.codex.session.__count');
    if (countRaw) {
      entries['oauth.codex.session.__count'] = countRaw;
      const n = parseInt(countRaw, 10);
      for (let i = 0; i < n; i++) entries[`oauth.codex.session.${i}`] = await SecureStore.getItemAsync(`oauth.codex.session.${i}`);
    }
    const raw = unpackSecretValue('oauth.codex.session', entries);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (Date.now() - parsed.createdAt > 10 * 60 * 1000) {
        await this.clearOAuthSession();
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  },
  async clearOAuthSession(): Promise<void> {
    await SecureStore.deleteItemAsync('oauth.codex.session');
    const countRaw = await SecureStore.getItemAsync('oauth.codex.session.__count').catch(() => null);
    if (countRaw) {
      const n = parseInt(countRaw, 10);
      for (let i = 0; i < n; i++) await SecureStore.deleteItemAsync(`oauth.codex.session.${i}`).catch(() => undefined);
      await SecureStore.deleteItemAsync('oauth.codex.session.__count').catch(() => undefined);
    }
  },
};
