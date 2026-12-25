import * as fs from 'fs';
import * as path from 'path';
import { chartDataSignature, shouldReplayGrowth } from '../domain/chartGrowth';

const ROOT = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));

describe('1.0.5 bar-growth replay guard (data signature, not identities)', () => {
  const buckets = [{ ts: 1000 }, { ts: 2000 }, { ts: 3000 }];
  const sig = (vals: number[][]) => chartDataSignature(buckets, ['input', 'output'], vals);

  it('identical data keeps the same signature (selection-only re-renders)', () => {
    expect(sig([[1, 2, 3], [4, 5, 6]])).toBe(sig([[1, 2, 3], [4, 5, 6]]));
  });

  it('changed values, range, or series identity change the signature', () => {
    const base = sig([[1, 2, 3], [4, 5, 6]]);
    expect(sig([[1, 2, 4], [4, 5, 6]])).not.toBe(base);
    expect(chartDataSignature([{ ts: 1000 }], ['input'], [[1]])).not.toBe(base);
    expect(chartDataSignature(buckets, ['input', 'cache'], [[1, 2, 3], [0, 0, 0]])).not.toBe(base);
    expect(chartDataSignature([], [], [])).toBe('n=0|first=-|last=-');
  });

  it('replay only on first load or genuine data change', () => {
    const a = sig([[1, 2, 3], [4, 5, 6]]);
    const b = sig([[1, 2, 3], [4, 5, 7]]);
    expect(shouldReplayGrowth(null, a)).toBe(true);
    expect(shouldReplayGrowth(a, a)).toBe(false);
    expect(shouldReplayGrowth(a, b)).toBe(true);
  });

  it('charts.tsx wires the guard and the tooltip no longer remounts per selection', () => {
    const charts = read('src/ui/charts.tsx');
    expect(charts).toContain('chartDataSignature(buckets, series.map((s) => s.key)');
    expect(charts).toContain('shouldReplayGrowth(prevSignatureRef.current, dataSignature)');
    expect(charts).toContain('prevSignatureRef.current = dataSignature');
    // no identity-based effect dep left, and no per-selection tooltip FadeIn/key remount
    expect(charts).not.toContain('[buckets, series, grow, reducedMotion]');
    expect(charts).not.toContain('key={String(selBucket?.ts)}');
    expect(charts).not.toContain('entering={FadeIn.duration(reducedMotion ? 0 : 150)}');
    // other entrance animations are mount-only (no grow/spring on selection)
    const springUses = charts.split('withSpring(').length - 1;
    expect(springUses).toBe(1);
  });

  it('usage page memoizes series arrays', () => {
    const usage = read('src/app/(tabs)/usage.tsx');
    expect(usage).toContain('const costSeries = useMemo(');
    expect(usage).toContain('const tokenSeries = useMemo(');
    expect(usage).toContain('series={tokenSeries}');
  });
});

describe('1.0.5 activity merged into Usage (one scrollable page, 3 tabs)', () => {
  const tabsLayout = read('src/app/(tabs)/_layout.tsx');
  const usage = read('src/app/(tabs)/usage.tsx');
  const section = read('src/ui/ActivitySection.tsx');

  it('tab bar has exactly dashboard/usage/settings', () => {
    expect(tabsLayout).toContain('<Tabs.Screen name="index" />');
    expect(tabsLayout).toContain('<Tabs.Screen name="usage" />');
    expect(tabsLayout).toContain('<Tabs.Screen name="settings" />');
    expect(tabsLayout).not.toContain('name="activity"');
    expect(tabsLayout).not.toContain('tab_activity');
    expect(exists('src/app/(tabs)/activity.tsx')).toBe(false);
  });

  it('usage page embeds the activity block above the usage charts, sharing svc', () => {
    expect(usage).toContain('<ActivitySection');
    expect(usage).toContain('svc={svc}');
    expect(usage.indexOf('<ActivitySection')).toBeLessThan(usage.indexOf("t('chart_cost')"));
    expect(section).toContain('export function ActivitySection');
    expect(section).not.toContain('<Segmented\n            value={svc}');
  });

  it('activity block keeps year picker, three views, stat cards, readout and footers', () => {
    for (const needle of [
      'heatmap_select_year', 'heatmap_view_daily', 'heatmap_view_weekly', 'heatmap_view_cumulative',
      'HeatmapGrid', 'WeeklyBars', 'CumulativeArea', 'heatmap_footer_daily',
      'heatmap_footer_weekly', 'heatmap_footer_cumulative', 'activity_sync_note',
      'sheetBottomPadding(insets.bottom)', 'sheetMaxHeight(windowHeight, insets.top, insets.bottom)',
    ]) {
      expect(section).toContain(needle);
    }
  });

  it('merged page dismisses activity selections with tooltip rules', () => {
    expect(usage).toContain('setActivityDay(null)');
    expect(usage).toContain('setActivityWeekStart(null)');
    expect(usage).toContain('onScrollBeginDrag={dismissTooltip}');
    expect(usage).toContain("BackHandler.addEventListener('hardwareBackPress'");
  });

  it('sync/pull-refresh also refreshes activity records', () => {
    expect(usage).toContain("invalidateQueries({ queryKey: ['heatmap-records'] })");
  });

  it('old /activity links redirect to the usage activity block, preserving valid type', () => {
    const legacy = read('src/app/activity.tsx');
    expect(legacy).toContain('/usage?section=activity');
    expect(legacy).toContain("type === 'commandcode' || type === 'opencode_go'");
    expect(legacy).toContain('<Redirect');
    expect(usage).toContain("routeParams.section === 'activity'");
    expect(usage).toContain('activityAnchorY');
    expect(usage).toContain('scrollTo');
  });

  it('activity empty states point at the matching credential page or sync', () => {
    expect(section).toContain('router.push(`/credential/${svc}` as any)');
    expect(section).toContain('onSync');
  });
});

describe('1.0.5 second-level jumps go where their labels say', () => {
  const dashboard = read('src/app/(tabs)/index.tsx');
  const service = read('src/app/service/[type].tsx');
  const usage = read('src/app/(tabs)/usage.tsx');
  const settings = read('src/app/(tabs)/settings.tsx');

  it('dashboard whole card -> service detail, today-row detail -> usage page for svc', () => {
    expect(dashboard).toContain("onOpen={() => router.push(`/service/${svc}` as any)}");
    expect(dashboard).toContain("onOpenUsage={() => router.navigate({ pathname: '/usage', params: { type: svc } } as any)}");
    expect(dashboard).toContain('onPress={onOpenUsage}');
  });

  it('dashboard tip row is tappable to tips', () => {
    expect(dashboard).toContain("onPress={() => router.push('/tips' as any)}");
  });

  it('service detail mini-chart footer labeled overview goes to overview', () => {
    expect(service).toContain("router.push(`/usage/overview?type=${svc}` as any)");
    expect(service).toContain("router.navigate({ pathname: '/usage', params: { type: svc } } as any)");
    expect(service).toContain("router.push(`/credential/${svc}` as any)");
  });

  it('usage chart header whole row opens its detail; bottom buttons carry type', () => {
    expect(usage).toContain("router.push(`/usage/overview?type=${svc}` as any)");
    expect(usage).toContain("router.push(`/usage/data?type=${svc}` as any)");
    expect(usage).toContain("router.push(`/credential/${svc}` as any)");
    expect(usage).toContain("router.push('/credential/commandcode' as any)");
    expect(usage).toContain("onPress={() => setDetailKind('cost')}");
    // ChartHeader: press handler on the row Pressable, not only on the value text
    const header = usage.slice(usage.indexOf('function ChartHeader'));
    expect(header).toContain('<Pressable accessibilityRole="button" onPress={onPress}');
    expect(header.indexOf('<Pressable')).toBeLessThan(header.indexOf('{title}'));
  });

  it('settings rows go to their labeled destinations', () => {
    expect(settings).toContain("router.push(`/credential/${svc}` as any)");
    expect(settings).toContain("router.push('/onboarding' as any)");
    expect(settings).toContain("router.push('/tips' as any)");
    expect(settings).toContain("router.push('/debug-log' as any)");
  });

  it('navigation walkthrough doc exists and covers the targets', () => {
    const doc = read('docs/design/navigation-walkthrough.md');
    for (const needle of ['/service/[type]', '/usage/overview', '/credential/', '/tips', '/debug-log', '/activity', 'section=activity']) {
      expect(doc).toContain(needle);
    }
  });

  it('version is 1.0.5 / versionCode 6 in package and app config', () => {
    const pkg = JSON.parse(read('package.json'));
    const appJson = JSON.parse(read('app.json')).expo;
    expect(pkg.version).toBe('1.0.5');
    expect(appJson.version).toBe('1.0.5');
    expect(appJson.android.versionCode).toBe(6);
    expect(appJson.ios.buildNumber).toBe('6');
    expect(appJson.android.package).toBe('com.rainytoken.app');
  });
});
