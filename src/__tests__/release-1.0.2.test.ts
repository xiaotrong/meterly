import * as fs from 'fs';
import * as path from 'path';
import { computeAllViews, computeModeStats, computeWindowedRequests } from '../domain/heatmap';
import resources from '../i18n/resources.json';

const RES = resources as Record<string, Record<string, string>>;
const ROOT = path.join(__dirname, '..', '..');

function pngSize(file: string): { w: number; h: number } {
  const buf = fs.readFileSync(file);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

// theme.tsx imports react-native (ESM) which jest cannot load here, so
// assert on the source text of LIGHT/DARK instead of importing the module.
const themeSrc = fs.readFileSync(path.join(__dirname, '..', 'ui', 'theme.tsx'), 'utf8');
const lightBlock = themeSrc.slice(themeSrc.indexOf('export const LIGHT'), themeSrc.indexOf('export const DARK'));
const darkBlock = themeSrc.slice(themeSrc.indexOf('export const DARK'), themeSrc.indexOf('export type Scheme'));
function seqOf(block: string, field: string): string[] {
  const m = block.match(new RegExp(`${field}: \\[([^\\]]+)\\]`));
  return m ? (m[1].match(/#[0-9A-Fa-f]{6}/g) ?? []) : [];
}

describe('1.0.3 theme: neutral chrome, no pink (chart colors in release-1.0.3.test.ts)', () => {
  it('light is pure white with ink primary, dark is neutral black/white', () => {
    expect(lightBlock).toContain("bg: '#FFFFFF'");
    expect(lightBlock).toContain("primary: '#111114'");
    expect(lightBlock).toContain("onPrimary: '#FFFFFF'");
    expect(darkBlock).toContain("bg: '#111114'");
    expect(darkBlock).toContain("primary: '#FFFFFF'");
    expect(darkBlock).toContain("onPrimary: '#111114'");
  });

  it('no legacy pink hex anywhere in tokens', () => {
    const all = themeSrc.toUpperCase();
    for (const pink of ['#F2557A', '#FF85A2', '#FFB3C6', '#FFE9F0', '#FFF9F7', '#50192D', '#C24363', '#FF9E7D']) {
      expect(all).not.toContain(pink);
    }
  });

  it('chart and heat sequences exist at length 6 (color values asserted in 1.0.3 tests)', () => {
    expect(seqOf(lightBlock, 'heat')).toHaveLength(6);
    expect(seqOf(darkBlock, 'heat')).toHaveLength(6);
    expect(seqOf(lightBlock, 'chartSeq')).toHaveLength(6);
    expect(seqOf(darkBlock, 'chartSeq')).toHaveLength(6);
  });
});

describe('activity three-view statistics', () => {
  const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
  const DAY = 86400000;
  const mk = (daysAgo: number, tokens: number, extraMs = 0): any => ({
    timeCreated: NOW - daysAgo * DAY + extraMs,
    inputTokens: tokens,
    cacheReadTokens: 0,
    reasoningTokens: 0,
    outputTokens: 0,
    requestCount: 1,
  });
  const records = [
    mk(16, 600), mk(16, 400, 3600000),
    mk(9, 500),
    mk(0, 300),
    mk(400, 9999), // outside the recent-365 window
  ];

  it('daily, weekly and cumulative agree on the window total; cumulative is monotonic', () => {
    const views = computeAllViews(records, -1, NOW);
    const dailySum = views.dailyData.reduce((a, d) => a + d.tokens, 0);
    const weeklySum = views.weeklyData.reduce((a, w) => a + w.tokens, 0);
    const cumLast = views.cumulativeData[views.cumulativeData.length - 1].tokens;
    expect(dailySum).toBe(1800);
    expect(weeklySum).toBe(dailySum);
    expect(cumLast).toBe(dailySum);
    for (let i = 1; i < views.cumulativeData.length; i++) {
      expect(views.cumulativeData[i].tokens).toBeGreaterThanOrEqual(views.cumulativeData[i - 1].tokens);
    }
  });

  it('mode stats change semantics per view (not stuck on daily)', () => {
    const views = computeAllViews(records, -1, NOW);
    const daily = computeModeStats(views, 'daily');
    const weekly = computeModeStats(views, 'weekly');
    const cum = computeModeStats(views, 'cumulative');
    expect(daily.second).toBe(1000); // peak day
    expect(weekly.second).toBe(Math.max(...views.weeklyData.map((w) => w.tokens))); // peak week
    expect(weekly.fourth).toBeGreaterThan(0); // weeks with data
    expect(cum.second).toBe(300); // added on the last day
    expect(cum.third).toBe(300); // last 7 days = today only in this fixture
    expect(cum.total).toBe(1800);
  });

  it('windowed requests exclude records outside the selected window', () => {
    const views = computeAllViews(records, -1, NOW);
    expect(computeWindowedRequests(records, views.dailyData)).toBe(4);
  });
});

describe('1.0.2 brand, version and icons', () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).expo;

  it('display name is Meterly at version 1.0.5, bundle id unchanged', () => {
    expect(appJson.name).toBe('Meterly');
    expect(appJson.version).toBe('1.0.5');
    expect(appJson.android.versionCode).toBe(6);
    expect(appJson.ios.buildNumber).toBe('6');
    expect(appJson.android.package).toBe('com.rainytoken.app');
    expect(appJson.ios.bundleIdentifier).toBe('com.rainytoken.app');
    expect(appJson.android.adaptiveIcon.backgroundColor).toBe('#FFFFFF');
  });

  it('no old brand strings remain in any locale', () => {
    for (const [loc, table] of Object.entries(RES)) {
      expect(table.app_name).toBe('Meterly');
      for (const [k, v] of Object.entries(table)) {
        expect({ loc, k, bad: v.includes('雨晴') || v.includes('RainyToken') }).toEqual({ loc, k, bad: false });
      }
    }
  });

  it('icon assets exist at expected sizes (GaugeArc)', () => {
    expect(pngSize(path.join(ROOT, 'assets/icon.png'))).toEqual({ w: 1024, h: 1024 });
    expect(pngSize(path.join(ROOT, 'assets/adaptive-icon.png'))).toEqual({ w: 1024, h: 1024 });
    expect(pngSize(path.join(ROOT, 'assets/splash-icon.png'))).toEqual({ w: 1024, h: 1024 });
    const fav = pngSize(path.join(ROOT, 'assets/favicon.png'));
    expect(fav.w).toBeGreaterThanOrEqual(48);
    const svg = fs.readFileSync(path.join(ROOT, 'docs/design/icon-candidates-v2/candidate-1-gauge-arc.svg'), 'utf8');
    expect(svg).toContain('viewBox="0 0 1024 1024"');
  });
});
