import * as fs from 'fs';
import * as path from 'path';
import resources from '../i18n/resources.json';

const RES = resources as Record<string, Record<string, string>>;
const ROOT = path.join(__dirname, '..', '..');
const themeSrc = fs.readFileSync(path.join(ROOT, 'src/ui/theme.tsx'), 'utf8');
const chartsSrc = fs.readFileSync(path.join(ROOT, 'src/ui/charts.tsx'), 'utf8');
const lightBlock = themeSrc.slice(themeSrc.indexOf('export const LIGHT'), themeSrc.indexOf('export const DARK'));
const darkBlock = themeSrc.slice(themeSrc.indexOf('export const DARK'), themeSrc.indexOf('export type Scheme'));

function seqOf(block: string, field: string): string[] {
  const m = block.match(new RegExp(`${field}: \\[([^\\]]+)\\]`));
  return m ? (m[1].match(/#[0-9A-Fa-f]{6}/g) ?? []) : [];
}

function hueDeg(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return 0;
  let h = 0;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

function channelSpread(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return Math.max(r, g, b) - Math.min(r, g, b);
}

const PINK_HEXES = ['#F2557A', '#FF85A2', '#FFB3C6', '#FFE9F0', '#FFF9F7', '#50192D', '#C24363', '#FF9E7D', '#F9A8C9', '#E75480'];

describe('1.0.3 color restoration (no pink theme, colorful elements)', () => {
  it('chrome stays pure white/gray with ink primary in both schemes', () => {
    expect(lightBlock).toContain("bg: '#FFFFFF'");
    expect(lightBlock).toContain("primary: '#111114'");
    expect(darkBlock).toContain("bg: '#111114'");
    expect(darkBlock).toContain("primary: '#FFFFFF'");
  });

  it('no pink hex anywhere in theme tokens', () => {
    const all = themeSrc.toUpperCase();
    for (const pink of PINK_HEXES) expect(all).not.toContain(pink);
  });

  it('no chart/heat/service color falls in the pink/magenta hue band (300-360deg)', () => {
    const colored = [...seqOf(lightBlock, 'chartSeq'), ...seqOf(darkBlock, 'chartSeq'), ...seqOf(lightBlock, 'heat'), ...seqOf(darkBlock, 'heat')];
    for (const hex of colored) {
      const h = hueDeg(hex);
      // low-saturation neutrals (heat level 0) have an unstable hue; only saturated colors must avoid pink
      if (channelSpread(hex) > 40) expect(h).toBeLessThan(300);
    }
  });

  it('chart sequences are colorful again (not the 1.0.2 grayscale)', () => {
    for (const seq of [seqOf(lightBlock, 'chartSeq'), seqOf(darkBlock, 'chartSeq')]) {
      expect(seq).toHaveLength(6);
      const colorful = seq.filter((h) => channelSpread(h) > 40);
      expect(colorful.length).toBeGreaterThanOrEqual(5);
    }
  });

  it('heat sequences are a blue sequential ramp (hue ~210, increasing saturation)', () => {
    const lightHeat = seqOf(lightBlock, 'heat');
    const darkHeat = seqOf(darkBlock, 'heat');
    expect(lightHeat).toHaveLength(6);
    expect(darkHeat).toHaveLength(6);
    for (const hex of [...lightHeat.slice(2), ...darkHeat.slice(1)]) {
      const h = hueDeg(hex);
      expect(h).toBeGreaterThan(190);
      expect(h).toBeLessThan(240);
    }
    const spreads = lightHeat.map(channelSpread);
    expect(spreads[5]).toBeGreaterThan(spreads[1]);
  });

  it('all six services have distinct identity colors in both schemes', () => {
    const ids = ['deepseek', 'opencode_go', 'commandcode', 'codex', 'claude', 'ollama'];
    for (const block of [lightBlock, darkBlock]) {
      const found = ids.map((id) => {
        const m = block.match(new RegExp(`${id}: '(#[0-9A-Fa-f]{6})'`));
        return m?.[1]?.toUpperCase();
      });
      expect(found.every(Boolean)).toBe(true);
      expect(new Set(found).size).toBe(6);
      for (const hex of found as string[]) expect(channelSpread(hex)).toBeGreaterThan(40);
    }
  });

  it('service colors are wired into icons and window bars', () => {
    const meta = fs.readFileSync(path.join(ROOT, 'src/ui/serviceMeta.tsx'), 'utf8');
    expect(meta).toContain('colors.service[service]');
    const dash = fs.readFileSync(path.join(ROOT, 'src/app/(tabs)/index.tsx'), 'utf8');
    expect(dash).toContain('color={colors.service[svc]}');
  });
});

describe('1.0.3 chart tooltip redesign', () => {
  it('tooltip is a lifted card with caret, dot+label+value rows and a total', () => {
    expect(chartsSrc).toContain('tooltipBg');
    expect(chartsSrc).toContain('TIP_W');
    expect(chartsSrc).toContain("rotate: '45deg'"); // caret
    expect(chartsSrc).toContain('ChartTooltipRow');
    expect(chartsSrc).toContain('tooltip.total');
    expect(chartsSrc).toContain('r.color ?? colors.faint');
    expect(chartsSrc).toContain('tabular-nums');
  });

  it('tooltip horizontal position is clamped inside the chart width', () => {
    // 1.0.4: dynamic width (computeTipWidth) + clamped left edge (clampTipLeft)
    expect(chartsSrc).toContain('computeTipWidth(w, TIP_W)');
    expect(chartsSrc).toContain('clampTipLeft(w, tipW, selCenterX)');
    expect(chartsSrc).toContain('caretLeft');
  });

  it('usage tooltips pass structured rows with series colors', () => {
    const usage = fs.readFileSync(path.join(ROOT, 'src/app/(tabs)/usage.tsx'), 'utf8');
    expect(usage).toContain('rows: [');
    expect(usage).toContain('color: colors.chartSeq[2]');
    expect(usage).toContain('total: formatTokenComma');
    expect(usage).toContain('color={colors.accent}');
  });
});

describe('1.0.3 version', () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).expo;

  it('is 1.0.5 with Android versionCode 6, bundle id unchanged', () => {
    expect(appJson.name).toBe('Meterly');
    expect(appJson.version).toBe('1.0.5');
    expect(appJson.android.versionCode).toBe(6);
    expect(appJson.ios.buildNumber).toBe('6');
    expect(appJson.android.package).toBe('com.rainytoken.app');
    expect(appJson.ios.bundleIdentifier).toBe('com.rainytoken.app');
  });

  it('brand strings stay clean in every locale', () => {
    for (const table of Object.values(RES)) {
      expect(table.app_name).toBe('Meterly');
    }
  });
});
