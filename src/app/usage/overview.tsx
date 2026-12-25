import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown } from 'lucide-react-native';
import { useTheme } from '../../ui/theme';
import { Card, EmptyState, SectionTitle, Skeleton } from '../../ui/components';
import { ScreenHeader } from '../../ui/ScreenHeader';
import { useAppStore } from '../../data/store';
import { useResolvedLocale, useT, useUsageScopeService, resolveUsageScope } from '../../data/hooks';
import { SERVICE_META } from '../../ui/serviceMeta';
import { useQuery } from '@tanstack/react-query';
import { getRecords } from '../../data/local/usageDb';
import { computeOverview, computeModelStats, computeDailyStats, cacheDataAvailable } from '../../domain/aggregate';
import { formatUsageUsd, formatTokenCount } from '../../domain/format';
import DateTimePicker from '@react-native-community/datetimepicker';

type FilterKey = 'ALL' | 'LAST_5H' | 'LAST_24H' | 'TODAY' | 'YESTERDAY' | 'LAST_7D' | 'LAST_30D' | 'THIS_MONTH' | 'CUSTOM';
const FILTERS: { key: FilterKey; labelKey: string }[] = [
  { key: 'ALL', labelKey: 'time_all' },
  { key: 'LAST_5H', labelKey: 'time_last_5h' },
  { key: 'LAST_24H', labelKey: 'time_last_24h' },
  { key: 'TODAY', labelKey: 'time_today' },
  { key: 'YESTERDAY', labelKey: 'time_yesterday' },
  { key: 'LAST_7D', labelKey: 'time_last_7d' },
  { key: 'LAST_30D', labelKey: 'time_last_30d' },
  { key: 'THIS_MONTH', labelKey: 'time_this_month' },
  { key: 'CUSTOM', labelKey: 'time_custom' },
];

function rangeFor(key: FilterKey, now: number, custom?: { from: number; to: number }): [number | null, number | null] {
  const dayStart = Math.floor(now / 86400000) * 86400000;
  const d = new Date(now);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  switch (key) {
    case 'ALL': return [null, null];
    case 'LAST_5H': return [now - 5 * 3600000, null];
    case 'LAST_24H': return [now - 24 * 3600000, null];
    case 'TODAY': return [dayStart, dayStart + 86400000 - 1];
    case 'YESTERDAY': return [dayStart - 86400000, dayStart - 1];
    case 'LAST_7D': return [dayStart - 6 * 86400000, dayStart + 86400000 - 1];
    case 'LAST_30D': return [dayStart - 29 * 86400000, dayStart + 86400000 - 1];
    case 'THIS_MONTH': return [monthStart, dayStart + 86400000 - 1];
    case 'CUSTOM': return custom ? [custom.from, custom.to] : [null, null];
  }
}

export default function OverviewScreen() {
  const { type } = useLocalSearchParams<{ type?: string }>();
  const [svc] = useUsageScopeService(type);
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const demoActive = useAppStore((s) => s.demoActive);
  const locale = useResolvedLocale();
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [custom, setCustom] = useState<{ from: number; to: number } | undefined>(undefined);
  const [filterOpen, setFilterOpen] = useState(false);
  const [picker, setPicker] = useState<'from' | 'to' | null>(null);
  const [rangeDraft, setRangeDraft] = useState<number | undefined>(undefined);
  const [dailyPage, setDailyPage] = useState(1);

  const scopeQ = useQuery({
    queryKey: ['overview-scope', svc, demoActive],
    queryFn: () => resolveUsageScope(svc, demoActive),
  });
  const scope = scopeQ.data ?? null;

  const recordsQ = useQuery({
    queryKey: ['overview-records', scope, filter, custom],
    queryFn: async () => {
      if (!scope) return [];
      const [from, to] = rangeFor(filter, Date.now(), custom);
      return getRecords(scope, from, to, 200000);
    },
    enabled: !!scope,
  });

  const recs = useMemo(() => recordsQ.data ?? [], [recordsQ.data]);
  const overview = useMemo(() => (scope ? computeOverview(recs, scope) : null), [recs, scope]);
  const modelStats = useMemo(() => computeModelStats(recs), [recs]);
  const dailyStats = useMemo(() => computeDailyStats(recs, 365), [recs]);
  const DAILY_PAGE = 5;
  const dailyPages = Math.max(1, Math.ceil(dailyStats.length / DAILY_PAGE));
  const shownDaily = dailyStats.slice((dailyPage - 1) * DAILY_PAGE, dailyPage * DAILY_PAGE);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScreenHeader title={t('title_overview')} subtitle={SERVICE_META[svc].name} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 + insets.bottom }}>
        <View style={{ marginBottom: 12 }}>
          <Pressable accessibilityRole="button" onPress={() => setFilterOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44, gap: 3, paddingVertical: 8 }}>
            <Text style={{ color: colors.primaryDeep, fontWeight: '600', fontSize: 14 }}>{t(FILTERS.find((f) => f.key === filter)?.labelKey ?? 'time_all')}</Text>
            <ChevronDown size={15} color={colors.primaryDeep} />
            <Text style={{ color: colors.muted, fontSize: 12, marginLeft: 6 }}>UTC+0</Text>
          </Pressable>
          {filterOpen ? (
            <View style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, paddingHorizontal: 14, marginBottom: 10 }}>
              {FILTERS.map((f) => (
                <Pressable
                  key={f.key}
                  onPress={() => {
                    setFilterOpen(false);
                    setDailyPage(1);
                    if (f.key === 'CUSTOM') { setPicker('from'); }
                    else setFilter(f.key);
                  }}
                  style={{ paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.hairline }}
                >
                  <Text style={{ color: f.key === filter ? colors.primaryDeep : colors.ink, fontSize: 14 }}>{t(f.labelKey)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        {scopeQ.isLoading || (scope && recordsQ.isLoading) ? (
          <View>
            <Skeleton height={150} style={{ borderRadius: 20, marginBottom: 12 }} />
            <Skeleton height={110} style={{ borderRadius: 16 }} />
          </View>
        ) : !scope ? (
          <EmptyState
            title={svc === 'commandcode' ? t('usage_configure_ccgo') : t('go_usage_configure_key')}
            body={t(SERVICE_META[svc].hintKey)}
            actionTitle={t('action_configure_credential')}
            onAction={() => router.push(`/credential/${svc}` as any)}
          />
        ) : !overview ? (
          <EmptyState title={t('common_no_data')} body={svc === 'commandcode' ? t('usage_ccgo_empty_body') : t('go_usage_synced_empty')} />
        ) : (
          <>
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <StatCol v={formatTokenCount(overview.inputTokens + overview.cacheReadTokens, locale)} l={t('usage_input_tokens')} />
                <StatCol v={formatTokenCount(overview.outputTokens, locale)} l={t('usage_output_tokens')} />
                <StatCol v={formatTokenCount(overview.reasoningTokens, locale)} l={t('usage_reasoning_tokens')} />
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 }}>
                <StatCol v={formatTokenCount(overview.totalTokens, locale)} l={t('usage_total')} />
                <StatCol v={overview.pricedRequests > 0 ? formatUsageUsd(overview.totalCost) : t('common_not_reported')} l={t('usage_total_cost')} />
                <StatCol v={String(svc === 'opencode_go' ? overview.totalCount : overview.totalCount)} l={svc === 'opencode_go' ? t('chart_requests') : t('usage_records')} />
              </View>
              {overview.pricedRequests < overview.totalCount ? (
                <Text style={{ fontSize: 11, color: colors.muted, marginTop: 10 }}>{t('go_usage_partial_cost')}</Text>
              ) : null}
            </Card>

            {(overview.cacheReadTokens > 0 || overview.cacheWriteTokens > 0) ? (
              <Card>
                <Text style={{ fontSize: 12, color: colors.muted, fontWeight: '600', marginBottom: 10 }}>{t('usage_cache_breakdown')}</Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <StatCol v={formatTokenCount(overview.cacheReadTokens, locale)} l={t('stat_cache_read')} />
                  <StatCol v={formatTokenCount(overview.cacheWriteTokens, locale)} l={t('stat_cache_write')} />
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 }}>
                  <StatCol v={formatTokenCount(overview.cacheWrite5mTokens, locale)} l={t('stat_cache_write_5m')} />
                  <StatCol v={formatTokenCount(overview.cacheWrite1hTokens, locale)} l={t('stat_cache_write_1h')} />
                  <StatCol v={formatTokenCount(overview.cacheWriteTokensUnspecified, locale)} l={t('cache_write_tokens')} />
                </View>
                <Text style={{ fontSize: 11, color: colors.muted, marginTop: 8 }}>{t('usage_cache_read_note')}</Text>
              </Card>
            ) : null}

            {svc === 'commandcode' && !cacheDataAvailable(recs, true) ? (
              <Card>
                <Text style={{ fontSize: 12, color: colors.muted, lineHeight: 17 }}>{t('usage_cache_not_reported_ccgo')}</Text>
              </Card>
            ) : null}

            {modelStats.length > 0 ? (
              <>
                <SectionTitle>{t('section_by_model')}</SectionTitle>
                {modelStats.map((m) => (
                  <View key={m.model} style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, padding: 12, marginBottom: 8, flexDirection: 'row', alignItems: 'center' }}>
                    <View style={{ flex: 1, flexShrink: 1, marginRight: 12 }}>
                      <Text numberOfLines={1} ellipsizeMode="middle" style={{ flexShrink: 1, fontSize: 13.5, fontWeight: '600', color: colors.ink }}>{m.model}</Text>
                      <Text numberOfLines={1} style={{ fontSize: 11.5, color: colors.muted, marginTop: 2 }}>{t('usage_calls', m.count)}</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                      <Text numberOfLines={1} style={{ flexShrink: 0, fontSize: 13.5, fontWeight: '700', color: colors.primaryDeep, fontVariant: ['tabular-nums'] as any }}>{formatTokenCount(m.totalTokens, locale)}</Text>
                      <Text numberOfLines={1} style={{ flexShrink: 0, fontSize: 11.5, color: colors.muted }}>{m.pricedRequests > 0 ? formatUsageUsd(m.totalCost) : t('common_not_reported')}</Text>
                    </View>
                  </View>
                ))}
              </>
            ) : null}

            {dailyStats.length > 0 ? (
              <>
                <SectionTitle>{t('section_by_day')}</SectionTitle>
                {shownDaily.map((d) => (
                  <View key={d.dayTs} style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, padding: 12, marginBottom: 8, flexDirection: 'row', alignItems: 'center' }}>
                    <Text style={{ flex: 1, fontSize: 13.5, fontWeight: '600', color: colors.ink }}>
                      {new Date(d.dayTs).toLocaleDateString(locale === 'en' ? 'en-US' : locale, { month: 'numeric', day: 'numeric', timeZone: 'UTC' })}
                    </Text>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.primaryDeep, fontVariant: ['tabular-nums'] as any }}>{formatTokenCount(d.totalTokens, locale)}</Text>
                      <Text style={{ fontSize: 11.5, color: colors.muted }}>{t('daily_count_cost', d.count, d.pricedRequests > 0 ? formatUsageUsd(d.totalCost) : t('common_not_reported'))}</Text>
                    </View>
                  </View>
                ))}
                {dailyPages > 1 ? (
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                    <Pressable accessibilityRole="button" disabled={dailyPage <= 1} onPress={() => setDailyPage((p) => Math.max(1, p - 1))} style={{ padding: 8, opacity: dailyPage <= 1 ? 0.4 : 1 }}>
                      <Text style={{ color: colors.primaryDeep, fontSize: 13 }}>{t('action_prev_page')}</Text>
                    </Pressable>
                    <Text style={{ color: colors.muted, fontSize: 12 }}>{dailyPage} / {dailyPages}</Text>
                    <Pressable accessibilityRole="button" disabled={dailyPage >= dailyPages} onPress={() => setDailyPage((p) => Math.min(dailyPages, p + 1))} style={{ padding: 8, opacity: dailyPage >= dailyPages ? 0.4 : 1 }}>
                      <Text style={{ color: colors.primaryDeep, fontSize: 13 }}>{t('action_next_page')}</Text>
                    </Pressable>
                  </View>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </ScrollView>

      {picker ? (
        <DateTimePicker
          value={new Date()}
          mode="date"
          display="default"
          onChange={(_e: any, date?: Date) => {
            const mode = picker;
            setPicker(null);
            if (!date) return;
            const start = Math.floor(date.getTime() / 86400000) * 86400000;
            if (mode === 'from') { setRangeDraft(start); setTimeout(() => setPicker('to'), 50); }
            else if (rangeDraft !== undefined && start >= rangeDraft) {
              setCustom({ from: rangeDraft, to: start + 86400000 - 1 });
              setFilter('CUSTOM');
              setDailyPage(1);
            }
          }}
        />
      ) : null}
    </View>
  );
}

function StatCol({ v, l }: { v: string; l: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', minWidth: 72, flexShrink: 1 }}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ flexShrink: 1, fontSize: 15, fontWeight: '700', color: colors.primaryDeep, fontVariant: ['tabular-nums'] as any }}>{v}</Text>
      <Text numberOfLines={2} style={{ flexShrink: 1, fontSize: 11, color: colors.muted, marginTop: 2, textAlign: 'center' }}>{l}</Text>
    </View>
  );
}
