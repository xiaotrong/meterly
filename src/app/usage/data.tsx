import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown } from 'lucide-react-native';
import { useTheme } from '../../ui/theme';
import { Btn, EmptyState, Skeleton } from '../../ui/components';
import { ScreenHeader } from '../../ui/ScreenHeader';
import { useAppStore } from '../../data/store';
import { useT, useUsageScopeService, resolveUsageScope } from '../../data/hooks';
import { SERVICE_META } from '../../ui/serviceMeta';
import { getDistinctModels, getGoRecordPageSnapshot, getRecordPage, countRecords } from '../../data/local/usageDb';
import type { UsageRecord } from '../../domain/types';
import { formatUsageUsd } from '../../domain/format';
import DateTimePicker from '@react-native-community/datetimepicker';
import { ModelPicker } from '../../ui/ModelPicker';
import { sheetBottomPadding, sheetMaxHeight } from '../../domain/modelSelection';

const PAGE_SIZE = 20;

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
  { key: 'CUSTOM', labelKey: 'time_custom_range' },
];

function rangeFor(key: FilterKey, now: number, zoneOffsetHours: number, customRange?: { from: number; to: number }): [number | null, number | null] {
  const off = zoneOffsetHours * 3600000;
  const dayStart = Math.floor((now + off) / 86400000) * 86400000 - off;
  const d = new Date(now + off);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - off;
  switch (key) {
    case 'ALL': return [null, null];
    case 'LAST_5H': return [now - 5 * 3600000, null];
    case 'LAST_24H': return [now - 24 * 3600000, null];
    case 'TODAY': return [dayStart, dayStart + 86400000 - 1];
    case 'YESTERDAY': return [dayStart - 86400000, dayStart - 1];
    case 'LAST_7D': return [dayStart - 6 * 86400000, dayStart + 86400000 - 1];
    case 'LAST_30D': return [dayStart - 29 * 86400000, dayStart + 86400000 - 1];
    case 'THIS_MONTH': return [monthStart, dayStart + 86400000 - 1];
    case 'CUSTOM': return customRange ? [customRange.from, customRange.to] : [null, null];
  }
}

export default function UsageDataScreen() {
  const { type } = useLocalSearchParams<{ type?: string }>();
  const [svc] = useUsageScopeService(type);
  const isGo = svc === 'opencode_go';
  const router = useRouter();
  const { colors } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const demoActive = useAppStore((s) => s.demoActive);
  const useUtc8 = useAppStore((s) => s.prefs.useUtc8);
  const setPref = useAppStore((s) => s.setPref);

  const [scope, setScope] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [filterOpen, setFilterOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [allModels, setAllModels] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [records, setRecords] = useState<UsageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<UsageRecord | null>(null);
  const [pageInput, setPageInput] = useState('');
  const [customRange, setCustomRange] = useState<{ from: number; to: number } | undefined>(undefined);
  const [pickerMode, setPickerMode] = useState<'from' | 'to' | null>(null);
  const [rangeDraft, setRangeDraft] = useState<number | undefined>(undefined);
  const goSession = useRef<{ scopeCount: number; bounds: [number | null, number | null] } | null>(null);

  useEffect(() => {
    (async () => {
      const s = await resolveUsageScope(svc, demoActive);
      setScope(s);
      goSession.current = null;
      setPage(1);
    })();
  }, [svc, demoActive]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: see phase1 lint notes
    if (!scope) { setLoading(false); return; }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const zone = isGo && useUtc8 ? 8 : 0;
        const prev = isGo ? goSession.current : null;
        const bounds = prev?.bounds ?? rangeFor(filter, Date.now(), zone, customRange);
        const [from, to] = bounds;
        if (isGo) {
          const snap = await getGoRecordPageSnapshot(scope, from, to, selectedModels, PAGE_SIZE, page, prev?.scopeCount ?? null);
          if (cancelled) return;
          goSession.current = { scopeCount: snap.scopeCount, bounds };
          setRecords(snap.records);
          setTotal(snap.filteredCount);
          setTotalPages(Math.max(1, Math.ceil(snap.filteredCount / PAGE_SIZE)));
          setPage(snap.page);
          setAllModels(snap.models);
        } else {
          const totalCount = await countRecords(scope, from, to, selectedModels);
          const pages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
          const clamped = Math.min(Math.max(1, page), pages);
          const rows = await getRecordPage(scope, from, to, selectedModels, PAGE_SIZE, (clamped - 1) * PAGE_SIZE);
          if (cancelled) return;
          setRecords(rows);
          setTotal(totalCount);
          setTotalPages(pages);
          setPage(clamped);
          setAllModels(await getDistinctModels(scope));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [scope, filter, selectedModels, page, isGo, useUtc8, customRange]);

  const resetPage = () => { goSession.current = null; setPage(1); };
  const zoneLabel = useUtc8 ? 'UTC+8' : 'UTC+0';
  const zoneOffset = useUtc8 && isGo ? 8 : 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScreenHeader
        title={isGo ? t('go_usage_rows_title') : t('title_raw_data')}
        subtitle={isGo ? t('go_usage_retention') : SERVICE_META.commandcode.name}
        right={isGo ? (
          <Pressable accessibilityRole="button" onPress={() => setPref('useUtc8', !useUtc8)} style={{ paddingHorizontal: 8, paddingVertical: 10 }}>
            <Text style={{ color: colors.primaryDeep, fontSize: 12.5, fontWeight: '600' }}>{zoneLabel} ▾</Text>
          </Pressable>
        ) : undefined}
      />

      <View style={{ paddingHorizontal: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Pressable accessibilityRole="button" onPress={() => setFilterOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44, gap: 3, paddingVertical: 8 }}>
            <Text style={{ color: colors.primaryDeep, fontWeight: '600', fontSize: 13 }}>{t(FILTERS.find((f) => f.key === filter)?.labelKey ?? 'time_all')}</Text>
            <ChevronDown size={15} color={colors.primaryDeep} />
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" onPress={() => setModelOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44, gap: 3, paddingVertical: 8 }}>
            <Text style={{ color: colors.primaryDeep, fontSize: 13 }}>{selectedModels.length === 0 ? t('common_all_models') : t('model_count_short', selectedModels.length)}</Text>
            <ChevronDown size={15} color={colors.primaryDeep} />
          </Pressable>
        </View>

        <Text style={{ fontSize: 11.5, color: colors.muted, marginBottom: 8 }}>
          {isGo ? t('go_usage_row_count', total) : t('usage_record_count', total)}
        </Text>
        {scope && records.length > 0 ? (
          <Text style={{ fontSize: 11, color: colors.faint, marginBottom: 8, lineHeight: 16 }}>
            {t('usage_local_saved_count', total)}{isGo ? '' : ` ${t('usage_ccgo_retention')}`}
          </Text>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
          <Text style={{ fontSize: 12, color: colors.muted }}>{page} / {totalPages}</Text>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" disabled={page <= 1} onPress={() => setPage((p) => Math.max(1, p - 1))} style={{ padding: 8, opacity: page <= 1 ? 0.4 : 1 }}>
            <Text style={{ color: colors.primaryDeep, fontSize: 14 }}>‹</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={page >= totalPages} onPress={() => setPage((p) => Math.min(totalPages, p + 1))} style={{ padding: 8, opacity: page >= totalPages ? 0.4 : 1 }}>
            <Text style={{ color: colors.primaryDeep, fontSize: 14 }}>›</Text>
          </Pressable>
          <TextInput
            value={pageInput}
            onChangeText={(v) => setPageInput(v.replace(/[^0-9]/g, ''))}
            keyboardType="number-pad"
            placeholder={String(page)}
            placeholderTextColor={colors.faint}
            style={{ width: 52, borderWidth: 1, borderColor: colors.hairline, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, color: colors.ink, backgroundColor: colors.surface, fontSize: 12, textAlign: 'center' }}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const p = parseInt(pageInput, 10);
              if (Number.isFinite(p)) setPage(Math.min(totalPages, Math.max(1, p)));
              setPageInput('');
            }}
            style={{ padding: 8 }}
          >
            <Text style={{ color: colors.primaryDeep, fontSize: 12, fontWeight: '600' }}>{t('action_jump')}</Text>
          </Pressable>
        </View>

        {filterOpen ? (
          <View style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, paddingHorizontal: 14, marginBottom: 10 }}>
            {FILTERS.map((f) => (
              <Pressable
                key={f.key}
                onPress={() => {
                  setFilterOpen(false);
                  if (f.key === 'CUSTOM') { setPickerMode('from'); }
                  else { setFilter(f.key); resetPage(); }
                }}
                style={{ paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.hairline }}
              >
                <Text style={{ color: f.key === filter ? colors.primaryDeep : colors.ink, fontSize: 14 }}>{t(f.labelKey)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      {loading ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
          <Skeleton height={74} style={{ borderRadius: 14, marginBottom: 8 }} />
          <Skeleton height={74} style={{ borderRadius: 14, marginBottom: 8 }} />
          <Skeleton height={74} style={{ borderRadius: 14 }} />
        </View>
      ) : !scope || records.length === 0 ? (
        <EmptyState
          title={!scope ? (isGo ? t('go_usage_configure_key') : t('usage_configure_ccgo')) : t('common_no_data')}
          body={!scope ? t(SERVICE_META[svc].hintKey) : isGo ? t('go_usage_synced_empty') : t('usage_ccgo_empty_body')}
          actionTitle={!scope ? t('action_configure_credential') : undefined}
          onAction={!scope ? () => router.push(`/credential/${svc}` as any) : undefined}
        />
      ) : (
        <FlatList
          data={records}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 + insets.bottom }}
          renderItem={({ item }) => <RequestRow record={item} isGo={isGo} zoneOffset={zoneOffset} onPress={() => setDetail(item)} />}
        />
      )}

      <ModelPicker
        visible={modelOpen}
        models={allModels}
        selected={selectedModels}
        onClose={() => setModelOpen(false)}
        onApply={(next) => { setSelectedModels(next); setModelOpen(false); resetPage(); }}
      />

      {pickerMode ? (
        <DateTimePicker
          value={new Date()}
          mode="date"
          display="default"
          onChange={(_e: any, date?: Date) => {
            const mode = pickerMode;
            setPickerMode(null);
            if (!date) return;
            const start = Math.floor(date.getTime() / 86400000) * 86400000;
            if (mode === 'from') { setRangeDraft(start); setTimeout(() => setPickerMode('to'), 50); }
            else if (rangeDraft !== undefined && start >= rangeDraft) {
              setCustomRange({ from: rangeDraft, to: start + 86400000 - 1 });
              setFilter('CUSTOM');
              resetPage();
            }
          }}
        />
      ) : null}

      <Modal visible={!!detail} transparent animationType="fade" onRequestClose={() => setDetail(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', paddingHorizontal: 24 }} onPress={() => setDetail(null)}>
          <View style={{ backgroundColor: colors.surface, borderRadius: 20, padding: 20, paddingBottom: Math.max(20, sheetBottomPadding(insets.bottom, 20)), maxHeight: sheetMaxHeight(windowHeight, insets.top, insets.bottom, 48) }} onTouchEnd={(e) => e.stopPropagation()}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink, marginBottom: 12 }}>{t('raw_record_title')}</Text>
            {detail ? <RecordDetail record={detail} zoneOffset={zoneOffset} isGo={isGo} /> : null}
            <Btn title={t('action_close')} kind="primary" style={{ marginTop: 16 }} onPress={() => setDetail(null)} />
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

function fmtTime(ts: number, zoneOffsetHours: number): string {
  const d = new Date(ts + zoneOffsetHours * 3600000);
  return d.toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' });
}

function outcomeText(t: (k: string, ...a: (string | number)[]) => string, outcome: string | null | undefined): string {
  switch ((outcome ?? '').toLowerCase()) {
    case 'success': return t('common_success');
    case 'error': return t('common_error');
    case 'timeout': return t('common_timeout');
    default: return outcome ?? '—';
  }
}

function RequestRow({ record, isGo, zoneOffset, onPress }: { record: UsageRecord; isGo: boolean; zoneOffset: number; onPress: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  const ok = !record.outcome || record.outcome.toLowerCase() === 'success';
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, padding: 12, marginBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ flex: 1, flexShrink: 1, fontSize: 13.5, fontWeight: '600', color: colors.ink }} numberOfLines={1} ellipsizeMode="middle">{record.model || '—'}</Text>
        <Text numberOfLines={1} style={{ flexShrink: 0, marginLeft: 8, fontSize: 11, color: ok ? colors.ok : colors.err, fontWeight: '600' }}>● {outcomeText(t, record.outcome ?? (record.statusCode && record.statusCode >= 400 ? 'error' : 'success'))}</Text>
      </View>
      <View style={{ flexDirection: 'row', marginTop: 7, gap: 12, alignItems: 'center' }}>
        <Text style={{ fontSize: 11.5, color: colors.muted, fontVariant: ['tabular-nums'] as any }}>{fmtTime(record.timeCreated, zoneOffset)}</Text>
        {record.durationMs != null ? (
          <Text style={{ fontSize: 11.5, color: colors.muted, fontVariant: ['tabular-nums'] as any }}>
            {(record.durationMs / 1000).toFixed(1)}s
          </Text>
        ) : null}
        <Text style={{ marginLeft: 'auto', fontSize: 12.5, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] as any }}>
          {record.cost !== null ? formatUsageUsd(record.cost) : '—'}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
        <Metric label={t('chart_stack_input')} value={(record.inputTokens + record.cacheReadTokens).toLocaleString()} />
        <Metric label={t('chart_stack_cache')} value={cacheValueLabel(record, isGo)} />
        <Metric label={t('chart_stack_output')} value={record.outputTokens.toLocaleString()} />
        {isGo && record.reasoningTokens > 0 ? <Metric label={t('usage_reasoning_tokens')} value={record.reasoningTokens.toLocaleString()} /> : null}
      </View>
    </Pressable>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <Text style={{ fontSize: 11.5, color: colors.muted, fontVariant: ['tabular-nums'] as any }}>{label} <Text style={{ color: colors.ink, fontWeight: '600' }}>{value}</Text></Text>
  );
}

function cacheValueLabel(record: UsageRecord, isGo: boolean): string {
  // Unreported cache (CommandCode new API / legacy rows without the field)
  // must not render as a verified 0.
  if (record.cacheReadReported === false) return '—';
  if (!isGo && record.cacheReadReported !== true && record.cacheReadTokens === 0) return '—';
  return record.cacheReadTokens.toLocaleString();
}

function RecordDetail({ record, zoneOffset, isGo }: { record: UsageRecord; zoneOffset: number; isGo: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  const fields: [string, string | null | undefined][] = [
    [t('header_time'), fmtTime(record.timeCreated, zoneOffset)],
    [t('header_model'), record.model],
    [t('provider'), record.provider],
    [t('raw_cost_usd'), record.cost !== null ? formatUsageUsd(record.cost) : '—'],
    [t('usage_input_tokens'), record.inputTokens.toLocaleString()],
    [t('stat_cache_read'), cacheValueLabel(record, isGo)],
    [t('chart_stack_output'), record.outputTokens.toLocaleString()],
    [t('usage_reasoning_tokens'), record.reasoningTokens.toLocaleString()],
    [t('cache_write_tokens'), (record.cacheWrite5mTokens + record.cacheWrite1hTokens + (record.cacheWriteTokensUnspecified ?? 0)).toLocaleString()],
    [t('request_duration'), record.durationMs != null ? `${record.durationMs} ms` : '—'],
    ['TTFT', record.timeToFirstTokenMs != null ? `${record.timeToFirstTokenMs} ms` : '—'],
    [t('outcome'), record.outcome ?? (record.statusCode ? String(record.statusCode) : '—')],
    [t('session_id'), record.sessionId || '—'],
    [t('requested_model'), record.requestedModel ?? '—'],
  ];
  return (
    <View>
      {fields.map(([label, value]) => (
        <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.hairline }}>
          <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, flexShrink: 1, fontSize: 12.5, color: colors.muted }}>{label}</Text>
          <Text style={{ fontSize: 12.5, color: colors.ink, fontWeight: '500', fontVariant: ['tabular-nums'] as any, flex: 1, flexShrink: 1, textAlign: 'right' }} numberOfLines={2}>{value ?? '—'}</Text>
        </View>
      ))}
    </View>
  );
}
