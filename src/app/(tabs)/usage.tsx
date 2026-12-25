import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Modal, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, RefreshCw } from 'lucide-react-native';
import { useTheme } from '../../ui/theme';
import { Btn, Card, EmptyState, IconBtn, Notice, Skeleton, Segmented, haptic } from '../../ui/components';
import { useAppStore } from '../../data/store';
import { useResolvedLocale, useT, useUsageScopeService, resolveUsageScope, commandcodeHasCookie, type UsageScopeService } from '../../data/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRecords, getDistinctModels, countByScope } from '../../data/local/usageDb';
import { aggregateForGranularity, cacheDataAvailable, chartTimeRange, fallbackGranularity, fillGaps, type ChartBucket, type ChartGranularity } from '../../domain/aggregate';
import type { UsageRecord } from '../../domain/types';
import { formatUsageUsd, formatTokenComma } from '../../domain/format';
import { StackedBars, LineChart } from '../../ui/charts';
import { ActivitySection } from '../../ui/ActivitySection';
import type { HeatmapDayData } from '../../domain/heatmap';
import { SERVICE_META } from '../../ui/serviceMeta';
import { syncServiceUsage } from '../../data/refresh';
import { syncErrorText } from '../../domain/errorText';
import { isSyncStale, getSyncMeta } from '../../data/local/prefs';
import DateTimePicker from '@react-native-community/datetimepicker';
import { ModelPicker } from '../../ui/ModelPicker';
import { sheetBottomPadding, sheetMaxHeight } from '../../domain/modelSelection';


const GRANULARITIES: { value: ChartGranularity; labelKey: string }[] = [
  { value: 'LAST_5H_HOURLY', labelKey: 'time_last_5h' },
  { value: 'LAST_12H_10MIN', labelKey: 'time_last_12h' },
  { value: 'LAST_24H_HOURLY', labelKey: 'time_last_24h' },
  { value: 'TODAY_HOURLY', labelKey: 'time_today' },
  { value: 'YESTERDAY_HOURLY', labelKey: 'time_yesterday' },
  { value: 'LAST_7D_DAILY', labelKey: 'time_last_7d' },
  { value: 'LAST_30D_DAILY', labelKey: 'time_last_30d' },
  { value: 'THIS_MONTH_DAILY', labelKey: 'time_this_month' },
  { value: 'CUSTOM_DAY_HOURLY', labelKey: 'time_custom_day' },
  { value: 'CUSTOM_MONTH_DAILY', labelKey: 'time_custom_month' },
  { value: 'CUSTOM_RANGE_DAILY', labelKey: 'time_custom_range' },
];


export default function UsageScreen() {
  const { colors } = useTheme();
  const t = useT();
  const locale = useResolvedLocale();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const queryClient = useQueryClient();
  const demoActive = useAppStore((s) => s.demoActive);
  const useUtc8 = useAppStore((s) => s.prefs.useUtc8);
  const setPref = useAppStore((s) => s.setPref);
  const syncBusy = useAppStore((s) => s.syncBusy);

  const routeParams = useLocalSearchParams<{ type?: string; section?: string }>();
  // Default service: explicit route param wins, otherwise the only configured
  // service (fixes landing on OpenCode Go when only CommandCode is set up).
  // Follows route param changes even when this tab is already mounted.
  const [svc, setSvc] = useUsageScopeService(routeParams.type);
  const [granularity, setGranularity] = useState<ChartGranularity>('LAST_7D_DAILY');
  const [allowFallback, setAllowFallback] = useState(true);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [granOpen, setGranOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [customDay, setCustomDay] = useState<number | undefined>(undefined);
  const [customMonth, setCustomMonth] = useState<number | undefined>(undefined);
  const [customRange, setCustomRange] = useState<{ from: number; to: number } | undefined>(undefined);
  const [pickerMode, setPickerMode] = useState<'day' | 'month' | 'rangeStart' | 'rangeEnd' | null>(null);
  const [rangeStartDraft, setRangeStartDraft] = useState<number | undefined>(undefined);
  const [selectedTs, setSelectedTs] = useState<number | null>(null);
  // Activity-block selections live here so the page-level outside-touch /
  // scroll dismiss (below) clears them exactly like the old Activity tab.
  const [activityDay, setActivityDay] = useState<HeatmapDayData | null>(null);
  const [activityWeekStart, setActivityWeekStart] = useState<number | null>(null);
  const scrollRef = useRef<any>(null);
  const activityAnchorY = useRef(0);
  const [detailKind, setDetailKind] = useState<'cost' | 'requests' | 'tokens' | null>(null);

  // Tooltip dismiss rules (1.0.3): any outside touch (root capture below),
  // scroll, filter/service change, tab blur, or Android back closes it first.
  const dismissTooltip = useCallback(() => {
    setSelectedTs(null);
    setActivityDay(null);
    setActivityWeekStart(null);
  }, []);
  useEffect(() => {
    if (selectedTs === null && activityDay === null && activityWeekStart === null) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedTs(null);
      setActivityDay(null);
      setActivityWeekStart(null);
      return true;
    });
    return () => sub.remove();
  }, [selectedTs, activityDay, activityWeekStart]);
  useFocusEffect(useCallback(() => () => {
    setSelectedTs(null);
    setActivityDay(null);
    setActivityWeekStart(null);
  }, []));
  // Legacy /activity links and in-page entries land on the activity block:
  // ?section=activity scrolls this page to it.
  const focusActivity = routeParams.section === 'activity';
  useEffect(() => {
    if (!focusActivity) return;
    const id = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(0, activityAnchorY.current - 8), animated: true });
    }, 450);
    return () => clearTimeout(id);
  }, [focusActivity, svc]);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(false);

  const offsetHours = useUtc8 ? 8 : 0;

  const scopeQ = useQuery({
    queryKey: ['scope', svc, demoActive],
    queryFn: () => resolveUsageScope(svc, demoActive),
  });
  const scope = scopeQ.data ?? null;

  // CommandCode API-key-only setups can view balance but need the session
  // cookie for usage records — surface that distinction instead of errors.
  const ccCookieQ = useQuery({
    queryKey: ['ccgo-cookie', demoActive],
    queryFn: async () => (demoActive ? true : commandcodeHasCookie()),
    enabled: svc === 'commandcode',
  });
  const ccgoCookieMissing = svc === 'commandcode' && !demoActive && ccCookieQ.data === false;

  const savedCountQ = useQuery({
    queryKey: ['usage-saved-count', scope],
    queryFn: () => (scope ? countByScope(scope) : 0),
    enabled: !!scope,
  });

  const recordsQ = useQuery({
    queryKey: ['usage-records', scope, granularity, useUtc8, customDay, customMonth, customRange],
    queryFn: async (): Promise<UsageRecord[]> => {
      if (!scope) return [];
      const now = Date.now();
      const [from, to] = chartTimeRange(granularity, now, offsetHours, {
        customDayStartMs: customDay,
        customMonthStartMs: customMonth,
        customFromMs: customRange?.from,
        customToMs: customRange?.to,
      });
      return getRecords(scope, from, to, 200000);
    },
    enabled: !!scope,
  });

  const modelsQ = useQuery({
    queryKey: ['usage-models', scope],
    queryFn: () => (scope ? getDistinctModels(scope) : []),
    enabled: !!scope,
  });

  const allModels = modelsQ.data ?? [];
  const records = useMemo(() => {
    const recs = recordsQ.data ?? [];
    if (!selectedModels.length) return recs;
    return recs.filter((r) => selectedModels.includes(r.model));
  }, [recordsQ.data, selectedModels]);

  const buckets = useMemo(() => {
    const raw = aggregateForGranularity(granularity, records, offsetHours);
    // eslint-disable-next-line react-hooks/purity -- intentional: see phase1 lint notes
    const now = Date.now();
    const [from, to] = chartTimeRange(granularity, now, offsetHours, {
      customDayStartMs: customDay,
      customMonthStartMs: customMonth,
      customFromMs: customRange?.from,
      customToMs: customRange?.to,
    });
    let filled = fillGaps(raw, granularity, from, to, now);
    if (granularity === 'LAST_5H_HOURLY') filled = filled.slice(-5);
    return filled;
  }, [granularity, records, offsetHours, customDay, customMonth, customRange]);

  // Auto-fallback on first load when current granularity has no data (manual selection disables it).
  useEffect(() => {
    if (!allowFallback || recordsQ.isLoading || !scope) return;
    const hasData = buckets.some((b) => b.totalRequests > 0);
    if (!hasData && records.length === 0) {
      const fb = fallbackGranularity(granularity, svc === 'commandcode');
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: see phase1 lint notes
      if (fb) setGranularity(fb);
      else setAllowFallback(false);
    } else if (hasData) {
      setAllowFallback(false);
    }
  }, [allowFallback, buckets, granularity, records.length, recordsQ.isLoading, scope, svc]);

  // Lifecycle guards: a sync that finishes after the user leaves the page (or
  // switches service) must not paint errors/results onto the new context.
  // The sync itself keeps running and writes to the local DB (refresh.ts).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const svcRef = useRef(svc);
  useEffect(() => { svcRef.current = svc; }, [svc]);

  // Switching service clears the previous service's sync UI state.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: reset per-service sync UI on switch
    setSyncError(null);
    setSyncNote(null);
    setSelectedModels([]);
    setSelectedTs(null);
    setAllowFallback(true);
    setStale(false);
  }, [svc]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: no scope -> never stale
    if (!scope) { setStale(false); return; }
    let cancelled = false;
    void (async () => {
      const s = await isSyncStale(scope);
      if (!cancelled && mountedRef.current) setStale(s);
      void getSyncMeta(scope); // meta read kept for parity with phase-1 diagnostics
    })();
    return () => { cancelled = true; };
  }, [scope, demoActive]);

  // User-initiated sync. CommandCode must use refreshWindow (pull the server
  // window to the bottom): incremental stops at the first fully-known page,
  // which permanently hides gaps left by an earlier interrupted sync (the
  // "only the first 100 records" trap). OpenCode logs are checkpoint-based,
  // so incremental is correct there.
  const userSyncMode: 'incremental' | 'refreshWindow' = svc === 'commandcode' ? 'refreshWindow' : 'incremental';

  const doSync = async (mode: 'full' | 'incremental' | 'refreshWindow') => {
    const targetSvc = svc;
    setSyncing(true);
    setSyncError(null);
    setSyncNote(null);
    try {
      const res = await syncServiceUsage(targetSvc, mode);
      await queryClient.invalidateQueries({ queryKey: ['usage-records'] });
      await queryClient.invalidateQueries({ queryKey: ['usage-models'] });
      await queryClient.invalidateQueries({ queryKey: ['usage-saved-count'] });
      await queryClient.invalidateQueries({ queryKey: ['heatmap-records'] });
      // Left the page or switched service while syncing: DB is already updated;
      // do not paint this result (or any error) onto the new context.
      if (!mountedRef.current || svcRef.current !== targetSvc) return;
      setSyncNote(t('sync_success_count', res.inserted));
      setStale(false);
      haptic('success');
    } catch (e: any) {
      if (!mountedRef.current || svcRef.current !== targetSvc) return;
      const text = syncErrorText(t, e);
      if (text === null) return; // cancelled/aborted: silent
      setSyncError(text);
      haptic('error');
    } finally {
      if (mountedRef.current) setSyncing(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await recordsQ.refetch();
      await modelsQ.refetch();
      await queryClient.invalidateQueries({ queryKey: ['usage-saved-count'] });
      await queryClient.invalidateQueries({ queryKey: ['heatmap-records'] });
      if (scope) setStale(await isSyncStale(scope));
    } finally {
      setRefreshing(false);
    }
  };

  const busy = syncing || !!syncBusy[scope ?? ''];

  const totalCost = buckets.reduce((a, b) => a + b.totalCost, 0);
  const priced = buckets.reduce((a, b) => a + b.pricedRequests, 0);
  const requests = buckets.reduce((a, b) => a + b.totalRequests, 0);
  const tokensTotal = buckets.reduce((a, b) => a + b.inputTokens + b.cacheHitTokens + b.outputTokens, 0);
  const cacheAvail = cacheDataAvailable(records, svc === 'commandcode');
  const rangeModels = useMemo(() => [...new Set(buckets.flatMap((b) => Object.keys(b.byModel)))].sort(), [buckets]);
  // Memoized so selection-only re-renders keep stable series identities
  // (the chart growth guard is value-based too — defense in depth, 1.0.5).
  const costSeries = useMemo(() => rangeModels
    .filter((m) => buckets.some((b) => (b.byModel[m]?.pricedRequests ?? 0) > 0))
    .map((m, i) => ({
      key: m,
      label: m,
      color: colors.chartSeq[i % colors.chartSeq.length],
      value: (b: any) => b.byModel[m]?.cost ?? 0,
    })), [rangeModels, buckets, colors.chartSeq]);
  const tokenSeries = useMemo(() => [
    ...(cacheAvail ? [{ key: 'cache', label: t('chart_stack_cache'), color: colors.chartSeq[2], value: (b: ChartBucket) => b.cacheHitTokens }] : []),
    { key: 'input', label: t('chart_stack_input'), color: colors.chartSeq[1], value: (b: ChartBucket) => b.inputTokens },
    { key: 'output', label: t('chart_stack_output'), color: colors.chartSeq[0], value: (b: ChartBucket) => b.outputTokens },
  ], [cacheAvail, colors.chartSeq, t]);

  const isHourlyGran = granularity.includes('HOURLY') || granularity.includes('10MIN');
  const bucketTitle = (ts: number) => new Date(ts).toLocaleString(locale, isHourlyGran
    ? { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { month: 'numeric', day: 'numeric' });
  const bucketAxis = (ts: number) => new Date(ts).toLocaleString(locale, isHourlyGran
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: 'numeric', day: 'numeric' });
  const chartXLabels = buckets.length > 0
    ? [bucketAxis(buckets[0].ts), bucketAxis(buckets[Math.floor(buckets.length / 2)].ts), bucketAxis(buckets[buckets.length - 1].ts)]
    : undefined;
  const tokenTooltip = (b: ChartBucket) => ({
    title: bucketTitle(b.ts),
    total: formatTokenComma(b.inputTokens + b.cacheHitTokens + b.outputTokens),
    rows: [
      ...(cacheAvail ? [{ label: t('chart_stack_cache'), value: formatTokenComma(b.cacheHitTokens), color: colors.chartSeq[2] }] : []),
      { label: t('chart_stack_input'), value: formatTokenComma(b.inputTokens), color: colors.chartSeq[1] },
      { label: t('chart_stack_output'), value: formatTokenComma(b.outputTokens), color: colors.chartSeq[0] },
    ],
    lines: [
      t('count_times', b.totalRequests),
      ...(b.pricedRequests > 0 ? [formatUsageUsd(b.totalCost)] : []),
    ],
  });
  const costTooltip = (b: ChartBucket) => ({
    title: bucketTitle(b.ts),
    total: formatUsageUsd(b.totalCost),
    rows: costSeries.filter((s) => s.value(b) > 0).map((s) => ({ label: s.label, value: formatUsageUsd(s.value(b)), color: s.color })),
    lines: [t('count_times', b.totalRequests)],
  });

  const granLabel = GRANULARITIES.find((g) => g.value === granularity)?.labelKey;
  const modelLabel = selectedModels.length === 0 ? t('common_all_models') : t('model_count', selectedModels.length);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}
      onStartShouldSetResponderCapture={() => { if (selectedTs !== null || activityDay !== null || activityWeekStart !== null) dismissTooltip(); return false; }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 21, fontWeight: '700', color: colors.ink }}>{t('title_usage_detail')}</Text>
          <Text style={{ fontSize: 11.5, color: colors.muted }}>{SERVICE_META[svc].name}</Text>
        </View>
        <IconBtn label={t('action_refresh')} onPress={() => void doSync(userSyncMode)}>
          <RefreshCw size={19} color={colors.primary} strokeWidth={2} style={{ opacity: busy ? 0.4 : 1 }} />
        </IconBtn>
      </View>

      <ScrollView
        ref={scrollRef}
        onScrollBeginDrag={dismissTooltip}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 140 + insets.bottom }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={colors.primary} colors={[colors.primary]} />}
      >
        <View style={{ marginBottom: 12 }}>
          <Segmented
            value={svc}
            onChange={(v) => { setSvc(v as UsageScopeService); dismissTooltip(); }}
            options={[
              { value: 'opencode_go', label: SERVICE_META.opencode_go.name },
              { value: 'commandcode', label: SERVICE_META.commandcode.name },
            ]}
          />
        </View>

        {stale && scope && !demoActive ? <Notice text={svc === 'commandcode' ? t('usage_sync_stale') : t('usage_sync_stale')} /> : null}
        {syncError ? <Notice text={syncError} tone="err" /> : null}
        {syncNote ? <Notice text={syncNote} tone="info" /> : null}

        <View onLayout={(e) => { activityAnchorY.current = e.nativeEvent.layout.y; }} style={{ marginBottom: 20 }}>
          <ActivitySection
            svc={svc}
            selectedDay={activityDay}
            setSelectedDay={setActivityDay}
            selectedWeekStart={activityWeekStart}
            setSelectedWeekStart={setActivityWeekStart}
            onSync={() => void doSync('full')}
          />
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 12 }}>
          <Pressable accessibilityRole="button" onPress={() => setGranOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44, gap: 3, paddingVertical: 8, paddingHorizontal: 4 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.primaryDeep, fontSize: 13.5, fontWeight: '600' }}>{granLabel ? t(granLabel) : granularity}</Text>
            <ChevronDown size={15} color={colors.primaryDeep} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: useUtc8 }}
            onPress={() => { setPref('useUtc8', !useUtc8); setAllowFallback(false); dismissTooltip(); haptic('light'); }}
            style={{ paddingVertical: 8, paddingHorizontal: 6, minHeight: 44, justifyContent: 'center' }}
          >
            <Text style={{ color: useUtc8 ? colors.primaryDeep : colors.muted, fontSize: 12.5, fontWeight: useUtc8 ? '600' : '400' }}>{useUtc8 ? 'UTC+8' : 'UTC+0'}</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" onPress={() => setModelOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44, gap: 3, paddingVertical: 8, paddingHorizontal: 4 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.primaryDeep, fontSize: 12.5 }}>{modelLabel}</Text>
            <ChevronDown size={15} color={colors.primaryDeep} />
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void doSync(userSyncMode)} style={{ paddingVertical: 8, paddingHorizontal: 6, opacity: busy ? 0.4 : 1 }}>
            <Text style={{ color: colors.primaryDeep, fontSize: 12.5, fontWeight: '600' }}>{t('action_sync_usage')}</Text>
          </Pressable>
        </View>

        {!scope ? (
          <EmptyState
            title={svc === 'opencode_go' ? t('go_usage_configure_key') : t('usage_configure_ccgo')}
            body={t(SERVICE_META[svc].hintKey)}
            actionTitle={t('action_configure_credential')}
            onAction={() => router.push(`/credential/${svc}` as any)}
          />
        ) : recordsQ.isLoading ? (
          <View>
            <Skeleton height={190} style={{ borderRadius: 20, marginBottom: 12 }} />
            <Skeleton height={170} style={{ borderRadius: 20, marginBottom: 12 }} />
            <Skeleton height={170} style={{ borderRadius: 20 }} />
          </View>
        ) : buckets.length === 0 || requests === 0 ? (
          <EmptyState
            title={t('common_no_data')}
            body={ccgoCookieMissing ? t('usage_ccgo_cookie_hint') : svc === 'commandcode' ? t('usage_ccgo_empty_body') : t('go_usage_synced_empty')}
            actionTitle={ccgoCookieMissing ? t('action_configure_credential') : t('action_sync_usage')}
            onAction={() => (ccgoCookieMissing ? router.push('/credential/commandcode' as any) : void doSync('full'))}
          />
        ) : (
          <>
            <Card>
              <ChartHeader title={t('chart_cost')} value={requests > 0 && priced === 0 ? t('common_not_reported') : formatUsageUsd(totalCost)} onPress={() => setDetailKind('cost')} />
              {priced < requests ? <Text style={{ fontSize: 11, color: colors.muted, marginBottom: 6 }}>{t('go_usage_partial_cost')}</Text> : null}
              {priced > 0 ? (
                <StackedBars buckets={buckets} series={costSeries} formatValue={formatUsageUsd} selectedTs={selectedTs} onSelect={setSelectedTs} xLabels={chartXLabels} formatTooltip={costTooltip} />
              ) : (
                <Text style={{ color: colors.muted, fontSize: 12 }}>{t('common_not_reported')}</Text>
              )}
            </Card>

            <Card>
              <ChartHeader title={t('chart_requests')} value={t('count_times', requests)} onPress={() => setDetailKind('requests')} />
              <LineChart buckets={buckets} color={colors.accent} formatValue={(v) => t('count_times', Math.round(v))} />
            </Card>

            <Card>
              <ChartHeader title={t('go_usage_chart_tokens')} value={formatTokenComma(tokensTotal)} onPress={() => setDetailKind('tokens')} />
              <StackedBars
                buckets={buckets}
                formatValue={(v) => formatTokenComma(Math.round(v))}
                selectedTs={selectedTs}
                onSelect={setSelectedTs}
                xLabels={chartXLabels}
                formatTooltip={tokenTooltip}
                unitLabel={t('chart_unit_token')}
                series={tokenSeries}
              />
              {!cacheAvail && svc === 'commandcode' ? (
                <Text style={{ fontSize: 11, color: colors.muted, marginTop: 8, lineHeight: 16 }}>{t('usage_cache_not_reported_ccgo')}</Text>
              ) : null}
            </Card>

            {selectedTs === null ? (
              <Text style={{ fontSize: 11.5, color: colors.faint, textAlign: 'center', marginBottom: 10 }}>{t('chart_scrub_hint')}</Text>
            ) : (
              <Text style={{ fontSize: 12, color: colors.muted, textAlign: 'center', marginBottom: 10 }}>
                {new Date(selectedTs).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                {' · '}{t('count_times', buckets.find((b) => b.ts === selectedTs)?.totalRequests ?? 0)}
                {' · '}{formatUsageUsd(buckets.find((b) => b.ts === selectedTs)?.totalCost ?? 0)}
              </Text>
            )}
          </>
        )}

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 2 }}>
          <Btn title={t('title_overview')} style={{ flex: 1 }} onPress={() => router.push(`/usage/overview?type=${svc}` as any)} />
          <Btn title={svc === 'opencode_go' ? t('go_usage_rows_action') : t('action_view_raw_data')} kind="primary" style={{ flex: 1 }} onPress={() => router.push(`/usage/data?type=${svc}` as any)} />
        </View>
        <Text style={{ fontSize: 11, color: colors.faint, textAlign: 'center', marginTop: 12, lineHeight: 16 }}>
          {scope && savedCountQ.data !== undefined ? `${t('usage_local_saved_count', savedCountQ.data)} ` : ''}{svc === 'commandcode' ? t('usage_ccgo_retention') : t('go_usage_retention')}
        </Text>
        {svc === 'commandcode' ? (
          <Text style={{ fontSize: 11, color: colors.faint, textAlign: 'center', marginTop: 6, lineHeight: 16 }}>{t('usage_sync_note')}</Text>
        ) : null}
      </ScrollView>

      <Modal visible={granOpen} transparent animationType="fade" onRequestClose={() => setGranOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' }} onPress={() => setGranOpen(false)}>
          <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 18, paddingBottom: sheetBottomPadding(insets.bottom), maxHeight: sheetMaxHeight(windowHeight, insets.top, insets.bottom) }} onTouchEnd={(e) => e.stopPropagation()}>
            <ScrollView keyboardShouldPersistTaps="handled">
            {GRANULARITIES.map((g) => (
              <Pressable
                key={g.value}
                accessibilityRole="button"
                accessibilityState={{ selected: g.value === granularity }}
                onPress={() => {
                  setGranOpen(false);
                  dismissTooltip();
                  setAllowFallback(false);
                  if (g.value === 'CUSTOM_DAY_HOURLY') { setPickerMode('day'); return; }
                  if (g.value === 'CUSTOM_MONTH_DAILY') { setPickerMode('month'); return; }
                  if (g.value === 'CUSTOM_RANGE_DAILY') { setPickerMode('rangeStart'); return; }
                  setGranularity(g.value);
                }}
                style={{ paddingVertical: 12, minHeight: 44, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: colors.hairline }}
              >
                <Text numberOfLines={1} ellipsizeMode="middle" style={{ flexShrink: 1, color: g.value === granularity ? colors.primaryDeep : colors.ink, fontSize: 14.5, fontWeight: g.value === granularity ? '600' : '400' }}>{t(g.labelKey)}</Text>
              </Pressable>
            ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      <ModelPicker
        visible={modelOpen}
        models={allModels}
        selected={selectedModels}
        onClose={() => setModelOpen(false)}
        onApply={(next) => { dismissTooltip(); setSelectedModels(next); setModelOpen(false); }}
      />

      <Modal visible={detailKind !== null} transparent animationType="fade" onRequestClose={() => setDetailKind(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', paddingHorizontal: 24 }} onPress={() => setDetailKind(null)}>
          <View style={{ backgroundColor: colors.surface, borderRadius: 20, padding: 20, paddingBottom: Math.max(20, sheetBottomPadding(insets.bottom, 20)), maxHeight: sheetMaxHeight(windowHeight, insets.top, insets.bottom, 48) }} onTouchEnd={(e) => e.stopPropagation()}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink, marginBottom: 12 }}>
              {detailKind === 'cost' ? t('chart_detail_cost') : detailKind === 'requests' ? t('chart_detail_requests') : t('chart_detail_tokens')}
            </Text>
            <ScrollView>
              {detailKind === 'tokens' ? (
                <>
                  {cacheAvail ? <DetailRow label={t('chart_stack_cache')} value={formatTokenComma(buckets.reduce((a, b) => a + b.cacheHitTokens, 0))} /> : null}
                  <DetailRow label={t('chart_stack_input')} value={formatTokenComma(buckets.reduce((a, b) => a + b.inputTokens, 0))} />
                  <DetailRow label={t('chart_stack_output')} value={formatTokenComma(buckets.reduce((a, b) => a + b.outputTokens, 0))} />
                </>
              ) : (
                rangeModels.map((m) => {
                  const v = detailKind === 'cost'
                    ? formatUsageUsd(buckets.reduce((a, b) => a + (b.byModel[m]?.cost ?? 0), 0))
                    : t('count_times', buckets.reduce((a, b) => a + (b.byModel[m]?.requests ?? 0), 0));
                  return <DetailRow key={m} label={m} value={v} />;
                })
              )}
            </ScrollView>
            <Btn title={t('action_close')} kind="primary" style={{ marginTop: 16 }} onPress={() => setDetailKind(null)} />
          </View>
        </Pressable>
      </Modal>

      {pickerMode ? (
        <DateTimePicker
          value={new Date()}
          mode="date"
          display="default"
          onChange={(_event: any, date?: Date) => {
            const mode = pickerMode;
            setPickerMode(null);
            if (!date) return;
            const start = Math.floor(date.getTime() / 86400000) * 86400000 - offsetHours * 3600000;
            if (mode === 'day') { setCustomDay(start); setGranularity('CUSTOM_DAY_HOURLY'); }
            if (mode === 'month') {
              const d = new Date(date.getTime());
              const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - offsetHours * 3600000;
              setCustomMonth(monthStart);
              setGranularity('CUSTOM_MONTH_DAILY');
            }
            if (mode === 'rangeStart') { setRangeStartDraft(start); setTimeout(() => setPickerMode('rangeEnd'), 50); }
            if (mode === 'rangeEnd' && rangeStartDraft !== undefined) {
              if (start >= rangeStartDraft) { setCustomRange({ from: rangeStartDraft, to: start }); setGranularity('CUSTOM_RANGE_DAILY'); }
            }
          }}
        />
      ) : null}
    </View>
  );
}

function ChartHeader({ title, value, onPress }: { title: string; value: string; onPress?: () => void }) {
  const { colors } = useTheme();
  // Whole header row is the jump target (1.0.5: tap the title OR the value
  // opens the per-model detail for this chart).
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={!onPress} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10, minHeight: 44 }}>
      <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, flexShrink: 1, fontSize: 12.5, fontWeight: '600', color: colors.muted, letterSpacing: 0.4 }}>{title}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ flexShrink: 0, color: colors.primaryDeep, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] as any }}>{value}</Text>
    </Pressable>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 7 }}>
      <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, flexShrink: 1, fontSize: 13, color: colors.ink }}>{label}</Text>
      <Text numberOfLines={1} style={{ flexShrink: 0, fontSize: 13, color: colors.primaryDeep, fontWeight: '600', fontVariant: ['tabular-nums'] as any }}>{value}</Text>
    </View>
  );
}
