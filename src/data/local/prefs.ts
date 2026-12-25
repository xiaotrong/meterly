import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ServiceBalanceView, ServiceId } from '../../domain/types';

export interface CachedBalance {
  balance: ServiceBalanceView;
  fetchedAt: number;
}

const BALANCE_KEY = 'balance_cache_v1';

export async function getAllCachedBalances(): Promise<Partial<Record<ServiceId, CachedBalance>>> {
  try {
    const raw = await AsyncStorage.getItem(BALANCE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export async function getCachedBalance(svc: ServiceId): Promise<CachedBalance | null> {
  const all = await getAllCachedBalances();
  return all[svc] ?? null;
}

let balanceMutex: Promise<unknown> = Promise.resolve();
function withBalanceMutex<T>(fn: () => Promise<T>): Promise<T> {
  const run = balanceMutex.then(fn, fn);
  balanceMutex = run.then(() => undefined, () => undefined);
  return run;
}

export function putCachedBalance(svc: ServiceId, balance: ServiceBalanceView, fetchedAt = Date.now()): Promise<void> {
  return withBalanceMutex(async () => {
    const all = await getAllCachedBalances();
    all[svc] = { balance, fetchedAt };
    await AsyncStorage.setItem(BALANCE_KEY, JSON.stringify(all));
  });
}

export function removeCachedBalance(svc: ServiceId): Promise<void> {
  return withBalanceMutex(async () => {
    const all = await getAllCachedBalances();
    delete all[svc];
    await AsyncStorage.setItem(BALANCE_KEY, JSON.stringify(all));
  });
}

export async function getJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function setJson(key: string, value: unknown): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

// Sync meta (non-secret): lastSyncAt per scope + OpenCode logs checkpoint.
const metaKey = (scope: string) => `syncmeta:${scope}`;

export async function getSyncMeta(scope: string): Promise<{ lastSyncAt: number; checkpointUntil: number }> {
  return getJson(metaKey(scope), { lastSyncAt: 0, checkpointUntil: 0 });
}

export async function setLastSyncAt(scope: string, ts: number): Promise<void> {
  const cur = await getSyncMeta(scope);
  await setJson(metaKey(scope), { ...cur, lastSyncAt: ts });
}

export async function setOpenCodeCheckpoint(scope: string, until: number, syncedAt: number): Promise<void> {
  await setJson(metaKey(scope), { checkpointUntil: until, lastSyncAt: syncedAt });
}

export const STALE_AFTER_MS = 12 * 3600000;
export const FOREGROUND_MIN_INTERVAL_MS = 8 * 3600000;

export async function isSyncStale(scope: string, maxAgeMs = STALE_AFTER_MS, now = Date.now()): Promise<boolean> {
  const { lastSyncAt } = await getSyncMeta(scope);
  return lastSyncAt <= 0 || now - lastSyncAt > maxAgeMs;
}
