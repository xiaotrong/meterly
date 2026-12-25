import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAppStore } from './store';
import { credentialStore } from './local/secureCredentials';
import { getAllCachedBalances, type CachedBalance } from './local/prefs';
import { refreshAllBalances } from './refresh';
import { determineCredentialState } from '../domain/credential';
import type { CredentialState, ServiceBalanceView, ServiceId } from '../domain/types';
import { SERVICE_IDS } from '../domain/types';
import { resolveLocale, translate, type AppLocale } from '../i18n';
import { isDemoMode, DEMO_BALANCES, demoWindowResetAt, demoServices, openCodeScopeForKey, DEMO_OPENCODE_SCOPE } from '../domain/demo';

export function useResolvedLocale(): AppLocale {
  const pref = useAppStore((s) => s.prefs.locale);
  return useMemo(() => resolveLocale(pref), [pref]);
}

export function useT(): (key: string, ...args: (string | number)[]) => string {
  const locale = useResolvedLocale();
  return useCallback((key: string, ...args: (string | number)[]) => translate(locale, key, ...args), [locale]);
}

export function useCredentialStates() {
  const demoActive = useAppStore((s) => s.demoActive);
  const query = useQuery({
    queryKey: ['credential-states', demoActive],
    queryFn: async (): Promise<Record<ServiceId, { state: CredentialState; lastVerifiedAt: number }>> => {
      const out = {} as Record<ServiceId, { state: CredentialState; lastVerifiedAt: number }>;
      for (const svc of SERVICE_IDS) {
        if (demoActive) {
          out[svc] = demoServices().includes(svc)
            ? { state: 'ok', lastVerifiedAt: Date.now() }
            : { state: 'not-configured', lastVerifiedAt: 0 };
          continue;
        }
        const cred = await credentialStore.get(svc);
        if (!cred) out[svc] = { state: 'not-configured', lastVerifiedAt: 0 };
        else out[svc] = { state: determineCredentialState(cred.lastVerifiedAt, Date.now()), lastVerifiedAt: cred.lastVerifiedAt };
      }
      return out;
    },
    staleTime: 0,
  });
  return query;
}

export function useBalances() {
  const queryClient = useQueryClient();
  const demoActive = useAppStore((s) => s.demoActive);
  const query = useQuery({
    queryKey: ['balances', demoActive],
    queryFn: async (): Promise<Partial<Record<ServiceId, CachedBalance>>> => {
      const cached = await getAllCachedBalances();
      if (demoActive) {
        const now = Date.now();
        for (const b of DEMO_BALANCES.filter((x) => demoServices().includes(x.service))) {
          if (!cached[b.service]) {
            cached[b.service] = {
              balance: { ...b, fetchedAtMillis: now, windows: b.windows.map((w) => ({ ...w, resetAtMillis: demoWindowResetAt(now, w) })) },
              fetchedAt: now,
            };
          }
        }
      }
      return cached;
    },
    staleTime: 30000,
  });

  const refresh = useCallback(async (only?: ServiceId[]) => {
    let configured: ServiceId[] = [];
    if (demoActive) {
      configured = demoServices();
    } else {
      for (const svc of SERVICE_IDS) {
        const cred = await credentialStore.get(svc);
        if (cred) configured.push(svc);
      }
    }
    const targets = only ?? configured;
    await refreshAllBalances(targets);
    await queryClient.invalidateQueries({ queryKey: ['balances'] });
    await queryClient.invalidateQueries({ queryKey: ['credential-states'] });
  }, [demoActive, queryClient]);

  const balances = useMemo(() => {
    const map = query.data ?? {};
    const out = {} as Partial<Record<ServiceId, ServiceBalanceView>>;
    (Object.keys(map) as ServiceId[]).forEach((k) => {
      if (map[k]) out[k] = map[k]!.balance;
    });
    return out;
  }, [query.data]);

  return { balances, cached: query.data ?? {}, isLoading: query.isLoading, refresh, refetch: query.refetch };
}

export function demoScopeFor(service: ServiceId): string | null {
  if (service === 'opencode_go') {
    // resolved lazily by callers via openCodeScopeForKey when a real key exists
    return null;
  }
  if (service === 'commandcode') return 'commandcode';
  return null;
}

export { isDemoMode };

// ---------- usage scope service selection (shared by usage/activity/overview/data) ----------

export type UsageScopeService = 'opencode_go' | 'commandcode';

/**
 * Default usage service from credential states: the ONLY configured
 * usage-capable service wins (the real-device bug was landing on OpenCode Go
 * when only CommandCode was configured). Both/neither configured -> OpenCode Go.
 */
export function pickDefaultUsageService(
  states: Partial<Record<ServiceId, { state: CredentialState }>> | null | undefined,
): UsageScopeService {
  const cc = !!states?.commandcode && states.commandcode.state !== 'not-configured';
  const oc = !!states?.opencode_go && states.opencode_go.state !== 'not-configured';
  if (cc && !oc) return 'commandcode';
  return 'opencode_go';
}

/**
 * Tracks the selected usage service: follows the `type` route param whenever
 * it changes (returning to an already-mounted tab must switch service), and
 * otherwise defaults to the only configured service. Manual picks stick.
 */
export function useUsageScopeService(routeType: string | undefined): [UsageScopeService, (v: UsageScopeService) => void] {
  const [svc, setSvcState] = useState<UsageScopeService>(routeType === 'commandcode' ? 'commandcode' : 'opencode_go');
  const userPicked = useRef(false);
  const statesQ = useCredentialStates();
  useEffect(() => {
    if (routeType === 'commandcode' || routeType === 'opencode_go') {
      userPicked.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: syncing selected service to route param
      setSvcState(routeType);
    }
  }, [routeType]);
  useEffect(() => {
    if (userPicked.current) return;
    const st = statesQ.data;
    if (!st) return;
    userPicked.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: one-shot default from credential states
    setSvcState(pickDefaultUsageService(st));
  }, [statesQ.data]);
  const setSvc = useCallback((v: UsageScopeService) => { userPicked.current = true; setSvcState(v); }, []);
  return [svc, setSvc];
}

/**
 * Resolve the local DB scope for a usage-capable service.
 * Returns null when the service is not configured at all (no credential, or
 * demo profile excludes it) so screens can show a configure guide instead of
 * another service's data / stale notices.
 */
export async function resolveUsageScope(svc: UsageScopeService, demoActive: boolean): Promise<string | null> {
  if (svc === 'commandcode') {
    if (demoActive) return 'commandcode';
    const cred = await credentialStore.get('commandcode');
    return cred ? 'commandcode' : null;
  }
  if (demoActive) return demoServices().includes('opencode_go') ? DEMO_OPENCODE_SCOPE : null;
  const cred = await credentialStore.get('opencode_go');
  if (cred?.kind === 'session' && cred.apiKey) return openCodeScopeForKey(cred.apiKey);
  return null;
}

/** Whether a configured CommandCode credential carries a session cookie (needed for usage records). */
export async function commandcodeHasCookie(): Promise<boolean> {
  const cred = await credentialStore.get('commandcode');
  if (!cred || cred.kind !== 'session') return false;
  return !!cred.cookies && cred.cookies.length > 0;
}
