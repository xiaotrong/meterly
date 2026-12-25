import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ServiceId } from '../domain/types';
import type { LocalePref } from '../i18n';
import { SERVICE_IDS } from '../domain/types';
import { isDemoMode, generateDemoRecords, DEMO_BALANCES, demoWindowResetAt, DEMO_OPENCODE_SCOPE, demoProfile, demoServices } from '../domain/demo';

export type ThemePref = 'system' | 'light' | 'dark';

interface Prefs {
  order: ServiceId[];
  hidden: ServiceId[];
  theme: ThemePref;
  locale: LocalePref;
  useUtc8: boolean;
  backgroundSyncEnabled: boolean;
  dragHintSeen: boolean;
  onboardedSeen: boolean;
}

const DEFAULT_PREFS: Prefs = {
  order: [...SERVICE_IDS],
  hidden: [],
  theme: 'system',
  locale: 'system',
  useUtc8: false,
  backgroundSyncEnabled: false,
  dragHintSeen: false,
  onboardedSeen: false,
};

async function loadPrefs(): Promise<Prefs> {
  try {
    const raw = await AsyncStorage.getItem('rainy_prefs_v1');
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

async function savePrefs(p: Prefs) {
  try {
    await AsyncStorage.setItem('rainy_prefs_v1', JSON.stringify(p));
  } catch {
    // best effort
  }
}

interface AppState {
  prefs: Prefs;
  prefsLoaded: boolean;
  demoActive: boolean;
  demoSeeded: boolean;
  syncBusy: Record<string, boolean>;
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
  setPrefs: (patch: Partial<Prefs>) => void;
  initPrefs: () => Promise<void>;
  seedDemo: () => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  prefs: DEFAULT_PREFS,
  prefsLoaded: false,
  demoActive: isDemoMode(),
  demoSeeded: false,
  syncBusy: {},
  setPref(key, value) {
    const prefs = { ...get().prefs, [key]: value };
    set({ prefs });
    void savePrefs(prefs);
  },
  setPrefs(patch) {
    const prefs = { ...get().prefs, ...patch };
    set({ prefs });
    void savePrefs(prefs);
  },
  async initPrefs() {
    const prefs = await loadPrefs();
    set({ prefs, prefsLoaded: true });
  },
  async seedDemo() {
    if (!get().demoActive || get().demoSeeded) return;
    try {
      const db = await import('./local/usageDb');
      const profile = demoProfile();
      const probeScope = profile === 'commandcode' ? 'commandcode' : DEMO_OPENCODE_SCOPE;
      const count = await db.countByScope(probeScope);
      if (count === 0) {
        const now = Date.now();
        await db.insertRecords(generateDemoRecords(now, profile));
      }
      const { putCachedBalance } = await import('./local/prefs');
      const now = Date.now();
      for (const b of DEMO_BALANCES.filter((x) => demoServices().includes(x.service))) {
        const adj = { ...b, fetchedAtMillis: now, windows: b.windows.map((w) => ({ ...w, resetAtMillis: demoWindowResetAt(now, w) })) };
        await putCachedBalance(b.service, adj, now);
      }
      set({ demoSeeded: true });
    } catch {
      set({ demoSeeded: true });
    }
  },
}));
