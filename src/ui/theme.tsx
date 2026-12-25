import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, useColorScheme } from 'react-native';
import { useAppStore } from '../data/store';

export interface ThemeColors {
  bg: string; wash: string; surface: string; surface2: string;
  ink: string; muted: string; faint: string; hairline: string;
  primary: string; primaryDeep: string; soft: string; track: string;
  ok: string; warn: string; err: string; info: string;
  onPrimary: string;
  chartSeq: string[];
  heat: string[];
  /** Per-service identity colors (v3, docs/design/v3-color.md). Keyed by ServiceId. */
  service: Record<string, string>;
  /** Primary chart accent (cumulative line, requests line, readout dot). */
  accent: string;
  /** Floating chart tooltip card background (lifted one step above card surface). */
  tooltipBg: string;
}

// v2 neutral palette (docs/design/v2-neutral.md §3): pure white/gray, ink-black
// primary (black-on-white in light, white-on-black in dark), grayscale charts.
export const LIGHT: ThemeColors = {
  bg: '#FFFFFF', wash: '#F7F7F8', surface: '#FFFFFF', surface2: '#F7F7F8',
  ink: '#111114', muted: '#5F5F67', faint: '#6E6E78', hairline: '#E3E3E8',
  primary: '#111114', primaryDeep: '#111114', soft: '#8A8A94', track: '#EFEFF1',
  ok: '#357A52', warn: '#9C6B1A', err: '#B42318', info: '#64707D',
  onPrimary: '#FFFFFF',
  // v3 color restoration: chrome stays pure white/gray + ink primary (no pink
  // theme), but data elements are colorful again — see docs/design/v3-color.md.
  chartSeq: ['#2B5CE6', '#0E8F7E', '#C47F08', '#6D4AC8', '#2E9E5B', '#E06A2C'],
  heat: ['#EEF1F5', '#C9DEF5', '#97C0E9', '#6398DA', '#2F6FBE', '#174A8B'],
  service: {
    deepseek: '#2B5CE6', opencode_go: '#0C7C6C', commandcode: '#B45309',
    codex: '#6D4AC8', claude: '#C25E3A', ollama: '#2E7D46',
  },
  accent: '#2B5CE6',
  tooltipBg: '#FFFFFF',
};

export const DARK: ThemeColors = {
  bg: '#111114', wash: '#1C1C20', surface: '#1C1C20', surface2: '#26262C',
  ink: '#F5F5F7', muted: '#A8A8B0', faint: '#8A8A94', hairline: '#2E2E35',
  primary: '#FFFFFF', primaryDeep: '#FFFFFF', soft: '#8A8A94', track: '#2A2A30',
  ok: '#7FBF97', warn: '#D9B26A', err: '#F09A8E', info: '#9AA8B8',
  onPrimary: '#111114',
  chartSeq: ['#8FAEFF', '#4FD1B5', '#F2C14E', '#B79CFF', '#6FD598', '#FF9E73'],
  heat: ['#26262C', '#1E3A5F', '#2A558C', '#3574C4', '#6EA3E0', '#B9D4F5'],
  service: {
    deepseek: '#8FAEFF', opencode_go: '#4FD1B5', commandcode: '#F2B544',
    codex: '#B79CFF', claude: '#FF9E73', ollama: '#6FD598',
  },
  accent: '#8FAEFF',
  tooltipBg: '#26262C',
};

export type Scheme = 'light' | 'dark';

interface ThemeCtx {
  colors: ThemeColors;
  scheme: Scheme;
}

const Ctx = createContext<ThemeCtx>({ colors: LIGHT, scheme: 'light' });

export const useTheme = () => useContext(Ctx);
export const ThemeContext = Ctx;

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const pref = useAppStore((s) => s.prefs.theme);
  const scheme: Scheme = pref === 'system' ? (system === 'dark' ? 'dark' : 'light') : pref;
  const value = useMemo(() => ({ colors: scheme === 'dark' ? DARK : LIGHT, scheme }), [scheme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * True when the OS "reduce motion" setting is on (iOS Reduce Motion /
 * Android remove-animations accessibility setting). Animations should
 * collapse to instant/zero-duration when this is true.
 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (mounted) setReduced(v); }).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => setReduced(v));
    return () => { mounted = false; sub.remove(); };
  }, []);
  return reduced;
}

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 };
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 };

export function cardShadow(dark: boolean) {
  return dark
    ? { shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 }
    : { shadowColor: '#000000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 1 }, elevation: 1 };
}
