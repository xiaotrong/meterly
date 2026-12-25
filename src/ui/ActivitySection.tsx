import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ChevronDown } from 'lucide-react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { usePrefersReducedMotion, useTheme } from './theme';
import { Btn, Card, Segmented, Skeleton } from './components';
import { useAppStore } from '../data/store';
import { useResolvedLocale, useT, resolveUsageScope, type UsageScopeService } from '../data/hooks';
import { SERVICE_META } from './serviceMeta';
import { useQuery } from '@tanstack/react-query';
import { getRecords } from '../data/local/usageDb';
import { availableYears, computeAllViews, computeModeStats, computeWindowedRequests } from '../domain/heatmap';
import type { HeatmapDayData } from '../domain/heatmap';
import { formatTokenCount } from '../domain/format';
import { CumulativeArea, HeatmapGrid, WeeklyBars } from './charts';
import { sheetBottomPadding, sheetMaxHeight } from '../domain/modelSelection';

/**
 * Token-activity block embedded at the top of the Usage page (1.0.5: the
 * standalone Activity tab was merged into Usage — one scrollable page).
 * The service is shared with the Usage page (single Segmented above this
 * block), so there is no second service switch here. Selection state is
 * lifted to the page so its outside-touch/scroll dismiss clears it too.
 */
type Mode = 'daily' | 'weekly' | 'cumulative';
const DAY_MS = 86400000;

function padDailyToWeeks(daily: HeatmapDayData[]): HeatmapDayData[] {
  if (!daily.length) return daily;
  const firstDow = new Date(daily[0].dayTs).getUTCDay();
  const leading = Array.from({ length: firstDow }, (_, i) => ({
    dayTs: daily[0].dayTs - (firstDow - i) * DAY_MS,
    tokens: 0,
    level: 0,
  }));
  const padded = [...leading, ...daily];
  while (padded.length % 7 !== 0) {
    const last = padded[padded.length - 1];
    padded.push({ dayTs: last.dayTs + DAY_MS, tokens: 0, level: 0 });
  }
  return padded;
}

export function ActivitySection({
  svc, selectedDay, setSelectedDay, selectedWeekStart, setSelectedWeekStart, onSync,
}: {
  svc: UsageScopeService;
  selectedDay: HeatmapDayData | null;
  setSelectedDay: (d: HeatmapDayData | null) => void;
  selectedWeekStart: number | null;
  setSelectedWeekStart: (ts: number | null) => void;
  onSync: () => void;
}) {
  const { colors } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const demoActive = useAppStore((s) => s.demoActive);
  const locale = useResolvedLocale();
  const [mode, setMode] = useState<Mode>('daily');
  const [year, setYear] = useState<number>(-1);
  const [yearOpen, setYearOpen] = useState(false);

  const scopeQ = useQuery({
    queryKey: ['heatmap-scope', svc, demoActive],
    queryFn: () => resolveUsageScope(svc, demoActive),
  });
  const scope = scopeQ.data ?? null;

  const recordsQ = useQuery({
    queryKey: ['heatmap-records', scope],
    queryFn: async () => getRecords(scope as string, null, null, 300000),
    enabled: !!scope,
  });

  const records = useMemo(() => recordsQ.data ?? [], [recordsQ.data]);
  const views = useMemo(() => computeAllViews(records, year), [records, year]);
  const modeStats = useMemo(() => computeModeStats(views, mode), [views, mode]);
  const totalRequests = useMemo(() => computeWindowedRequests(records, views.dailyData), [records, views]);
  const years = useMemo(() => availableYears(records), [records]);

  useEffect(() => {
    setSelectedDay(null);
    setSelectedWeekStart(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, year, svc]);

  const yearLabel = year === -1 ? t('heatmap_select_recent') : String(year);

  const readout = (() => {
    const lastDaily = views.dailyData[views.dailyData.length - 1];
    if (mode === 'weekly') {
      let peakWeek: (typeof views.weeklyData)[number] | undefined;
      for (const w of views.weeklyData) { if (!peakWeek || w.tokens > peakWeek.tokens) peakWeek = w; }
      const wk = (selectedWeekStart !== null ? views.weeklyData.find((w) => w.weekStartTs === selectedWeekStart) : undefined) ?? peakWeek;
      if (wk) {
        const end = Math.min(wk.weekStartTs + 6 * DAY_MS, lastDaily?.dayTs ?? wk.weekStartTs);
        return t('heatmap_week_used', `${fmtDate(wk.weekStartTs, locale)} - ${fmtDate(end, locale)}`, formatTokenCount(wk.tokens, locale));
      }
      return t('heatmap_no_data');
    }
    if (mode === 'cumulative') {
      const cumData = views.cumulativeData;
      const sel = selectedDay ? cumData.find((d) => d.dayTs === selectedDay.dayTs) : undefined;
      const target = sel ?? cumData[cumData.length - 1];
      if (!target) return t('heatmap_no_data');
      if (sel) {
        const dayTokens = views.dailyData.find((d) => d.dayTs === sel.dayTs)?.tokens ?? 0;
        return t('heatmap_cumulative_day_used', fmtDate(sel.dayTs, locale), formatTokenCount(sel.tokens, locale), formatTokenCount(dayTokens, locale));
      }
      return t('heatmap_cumulative_used', fmtDate(target.dayTs, locale), formatTokenCount(target.tokens, locale));
    }
    const d = selectedDay ?? lastDaily;
    return d ? t('heatmap_day_used', fmtDate(d.dayTs, locale), formatTokenCount(d.tokens, locale)) : t('heatmap_no_data');
  })();

  const statCards: { v: string; l: string }[] = mode === 'weekly'
    ? [
        { v: formatTokenCount(modeStats.total, locale), l: t('heatmap_stats_total') },
        { v: formatTokenCount(modeStats.second, locale), l: t('heatmap_stats_peak_week') },
        { v: formatTokenCount(modeStats.third, locale), l: t('heatmap_stats_week_avg') },
        { v: String(modeStats.fourth), l: t('heatmap_stats_weeks_with_data') },
      ]
    : mode === 'cumulative'
      ? [
          { v: formatTokenCount(modeStats.total, locale), l: t('heatmap_stats_total') },
          { v: formatTokenCount(modeStats.second, locale), l: t('heatmap_stats_today_new') },
          { v: formatTokenCount(modeStats.third, locale), l: t('heatmap_stats_last7_new') },
          { v: formatTokenCount(modeStats.fourth, locale), l: t('heatmap_stats_daily_avg') },
        ]
      : [
          { v: formatTokenCount(modeStats.total, locale), l: t('heatmap_stats_total') },
          { v: formatTokenCount(modeStats.second, locale), l: t('heatmap_stats_peak') },
          { v: t('heatmap_streak_days', modeStats.third), l: t('heatmap_stats_current_streak') },
          { v: t('heatmap_streak_days', modeStats.fourth), l: t('heatmap_stats_max_streak') },
        ];

  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10, gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink }}>{t('heatmap_title')}</Text>
          <Text style={{ fontSize: 11.5, color: colors.muted }}>{SERVICE_META[svc].name} · {yearLabel}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('heatmap_select_year')} onPress={() => setYearOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ color: colors.primaryDeep, fontWeight: '600', fontSize: 13 }}>{yearLabel}</Text>
          <ChevronDown size={14} color={colors.primaryDeep} />
        </Pressable>
      </View>

      <View style={{ marginBottom: 12 }}>
        <Segmented
          value={mode}
          onChange={(v) => setMode(v as Mode)}
          options={[
            { value: 'daily', label: t('heatmap_view_daily') },
            { value: 'weekly', label: t('heatmap_view_weekly') },
            { value: 'cumulative', label: t('heatmap_view_cumulative') },
          ]}
        />
      </View>

      {recordsQ.isLoading || scopeQ.isLoading ? (
        <View>
          <Skeleton height={92} style={{ borderRadius: 16, marginBottom: 12 }} />
          <Skeleton height={190} style={{ borderRadius: 20 }} />
        </View>
      ) : !scope ? (
        <Card style={{ marginBottom: 4 }}>
          <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.ink }}>{t('heatmap_no_data')}</Text>
          <Text style={{ fontSize: 12, color: colors.muted, lineHeight: 17, marginTop: 4 }}>
            {svc === 'commandcode' ? t('activity_ccgo_empty_body') : t('go_usage_configure_key')}
          </Text>
          <Btn title={t('action_configure_credential')} kind="primary" style={{ marginTop: 12 }} onPress={() => router.push(`/credential/${svc}` as any)} />
        </Card>
      ) : records.length === 0 ? (
        <Card style={{ marginBottom: 4 }}>
          <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.ink }}>{t('heatmap_no_data')}</Text>
          <Text style={{ fontSize: 12, color: colors.muted, lineHeight: 17, marginTop: 4 }}>
            {svc === 'commandcode' ? t('usage_ccgo_empty_body') : t('go_usage_synced_empty')}
          </Text>
          <Btn title={t('action_sync_usage')} kind="primary" style={{ marginTop: 12 }} onPress={onSync} />
        </Card>
      ) : (
        <>
          <Animated.View entering={FadeInDown.duration(reducedMotion ? 0 : 280)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
            {statCards.map((c) => <StatCard key={c.l} v={c.v} l={c.l} />)}
          </Animated.View>

          <Card entering delay={50} style={{ padding: 20 }}>
            <View style={{ flexDirection: 'row', marginBottom: 14 }}>
              <Text style={{ fontSize: 12, color: colors.muted, flex: 1 }}>{year === -1 ? t('heatmap_select_recent') : String(year)} · {SERVICE_META[svc].name}</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t('heatmap_insights_requests')} {totalRequests.toLocaleString()}</Text>
            </View>
            {mode === 'weekly' ? (
              <WeeklyBars
                weeks={views.weeklyData}
                selectedWeekStart={selectedWeekStart}
                onSelectWeek={(w) => { setSelectedWeekStart(selectedWeekStart === w.weekStartTs ? null : w.weekStartTs); setSelectedDay(null); }}
                formatValue={(v) => formatTokenCount(v, locale)}
                formatMonth={(ts) => fmtMonth(ts, locale)}
              />
            ) : mode === 'cumulative' ? (
              <CumulativeArea
                data={views.cumulativeData}
                selectedDayTs={selectedDay?.dayTs ?? null}
                onSelectDay={(d) => { setSelectedDay(d); setSelectedWeekStart(null); }}
                formatMonth={(ts) => fmtMonth(ts, locale)}
              />
            ) : (
              <>
                <HeatmapGrid
                  daily={padDailyToWeeks(views.dailyData)}
                  weekly={views.weeklyData}
                  mode="daily"
                  selectedDayTs={selectedDay?.dayTs ?? null}
                  selectedWeekStart={selectedWeekStart}
                  onSelectDay={(d) => {
                    if (!d) { setSelectedDay(null); return; }
                    const first = views.dailyData[0]?.dayTs;
                    const last = views.dailyData[views.dailyData.length - 1]?.dayTs;
                    if (first === undefined || last === undefined || d.dayTs < first || d.dayTs > last) return;
                    setSelectedDay(d); setSelectedWeekStart(null);
                  }}
                  onSelectWeek={(w) => { setSelectedWeekStart(w?.weekStartTs ?? null); if (w) setSelectedDay(null); }}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 12 }}>
                  <Text style={{ fontSize: 11.5, color: colors.muted }}>{t('heatmap_legend_less')}</Text>
                  {colors.heat.map((c, i) => (
                    <View key={i} style={{ width: 10, height: 10, borderRadius: 2.5, backgroundColor: c }} />
                  ))}
                  <Text style={{ fontSize: 11.5, color: colors.muted }}>{t('heatmap_legend_more')}</Text>
                </View>
              </>
            )}
          </Card>

          <Animated.View entering={FadeInDown.duration(reducedMotion ? 0 : 280).delay(reducedMotion ? 0 : 90)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, marginTop: 14, marginBottom: 14 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
            <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.ink, flex: 1 }} numberOfLines={2}>{readout}</Text>
          </Animated.View>

          <Text style={{ fontSize: 11.5, color: colors.muted, textAlign: 'center', lineHeight: 17 }}>
            {mode === 'weekly' ? t('heatmap_footer_weekly') : mode === 'cumulative' ? t('heatmap_footer_cumulative') : t('heatmap_footer_daily')}
          </Text>
          {svc === 'commandcode' ? (
            <Text style={{ fontSize: 11.5, color: colors.faint, textAlign: 'center', lineHeight: 17, marginTop: 6 }}>
              {t('activity_sync_note')}
            </Text>
          ) : null}
          <Text style={{ fontSize: 11.5, color: colors.faint, textAlign: 'center', lineHeight: 17, marginTop: 6 }}>
            {t('heatmap_accessibility_desc', views.dailyData.length)}
          </Text>
        </>
      )}

      <Modal visible={yearOpen} transparent animationType="fade" onRequestClose={() => setYearOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' }} onPress={() => setYearOpen(false)}>
          <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 18, paddingBottom: sheetBottomPadding(insets.bottom), maxHeight: sheetMaxHeight(windowHeight, insets.top, insets.bottom) }} onTouchEnd={(e) => e.stopPropagation()}>
            <ScrollView keyboardShouldPersistTaps="handled">
            <Pressable accessibilityRole="button" accessibilityState={{ selected: year === -1 }} onPress={() => { setYear(-1); setYearOpen(false); }} style={{ paddingVertical: 12, minHeight: 44, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: colors.hairline }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, color: year === -1 ? colors.primaryDeep : colors.ink, fontSize: 14.5, fontWeight: year === -1 ? '600' : '400' }}>{t('heatmap_select_recent')} {year === -1 ? '✓' : ''}</Text>
            </Pressable>
            {[...years].sort((a, b) => b - a).map((y) => (
              <Pressable key={y} accessibilityRole="button" accessibilityState={{ selected: year === y }} onPress={() => { setYear(y); setYearOpen(false); }} style={{ paddingVertical: 12, minHeight: 44, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: colors.hairline }}>
                <Text numberOfLines={1} style={{ flexShrink: 1, color: year === y ? colors.primaryDeep : colors.ink, fontSize: 14.5, fontWeight: year === y ? '600' : '400' }}>{y} {year === y ? '✓' : ''}</Text>
              </Pressable>
            ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

function StatCard({ v, l }: { v: string; l: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: '48%', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 16, padding: 12 }}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ flexShrink: 1, fontSize: 19, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] as any }}>{v}</Text>
      <Text numberOfLines={2} style={{ flexShrink: 1, fontSize: 11.5, color: colors.muted, marginTop: 2 }}>{l}</Text>
    </View>
  );
}

function fmtDate(ts: number, locale: string): string {
  const d = new Date(ts);
  const curYear = new Date().getUTCFullYear();
  if (locale.startsWith('zh')) {
    return d.getUTCFullYear() !== curYear ? `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日` : `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
  }
  return d.toLocaleDateString(locale === 'en' ? 'en-US' : locale, d.getUTCFullYear() !== curYear ? { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function fmtMonth(ts: number, locale: string): string {
  const d = new Date(ts);
  if (locale.startsWith('zh')) return `${d.getUTCMonth() + 1}月`;
  return d.toLocaleDateString(locale === 'en' ? 'en-US' : locale, { month: 'short', timeZone: 'UTC' });
}
