import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { Check, Copy, RefreshCw, Shield, Zap } from 'lucide-react-native';
import { useTheme } from '../../ui/theme';
import { BigNumber, Btn, Card, Chip, EmptyState, Notice, Skeleton, WindowBar, haptic } from '../../ui/components';
import { ScreenHeader } from '../../ui/ScreenHeader';
import { SERVICE_META, ServiceIcon } from '../../ui/serviceMeta';
import { useBalances, useCredentialStates, useResolvedLocale, useT } from '../../data/hooks';
import { SERVICE_IDS, type ServiceBalanceView, type ServiceId } from '../../domain/types';
import { formatAmount, formatResetInSec, formatUsageUsd, ZH_DURATION, EN_DURATION } from '../../domain/format';
import { refreshBalance, withCredentialSession } from '../../data/refresh';
import { fetchModels, modelsProviderFor, triggerUsage } from '../../data/repositories';
import { windowLabel } from '../(tabs)/index';
import { errorText } from '../../domain/errorText';
import { RepoError } from '../../domain/errors';
import { redactText } from '../../domain/redact';
import { getJson, setJson } from '../../data/local/prefs';
import { useAppStore } from '../../data/store';
import { getRecords } from '../../data/local/usageDb';
import { openCodeScopeForKey, DEMO_OPENCODE_SCOPE } from '../../domain/demo';
import { credentialStore } from '../../data/local/secureCredentials';
import { aggregateDaily, cacheDataAvailable } from '../../domain/aggregate';
import { StackedBars } from '../../ui/charts';
import { sheetBottomPadding, sheetMaxHeight } from '../../domain/modelSelection';

const TRIGGER_SERVICES: ServiceId[] = ['codex', 'opencode_go', 'ollama'];

export default function ServiceDetailScreen() {
  const { type } = useLocalSearchParams<{ type: string }>();
  const svc: ServiceId = (SERVICE_IDS.includes(type as ServiceId) ? type : 'deepseek') as ServiceId;
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { balances, cached, refresh } = useBalances();
  const statesQ = useCredentialStates();
  const demoActive = useAppStore((s) => s.demoActive);
  const locale = useResolvedLocale();
  const balance = balances[svc];
  const fetchedAt = cached[svc]?.fetchedAt;
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [triggerResult, setTriggerResult] = useState<{ title: string; body: string } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [miniBuckets, setMiniBuckets] = useState<any[]>([]);
  const [miniCacheAvail, setMiniCacheAvail] = useState(true);

  const duration = locale === 'en' ? EN_DURATION : ZH_DURATION;
  const st = statesQ.data?.[svc];
  const configured = demoActive || st?.state === 'ok' || st?.state === 'warning' || st?.state === 'expired' || !!balance;

  const loadModels = useCallback(async (force = false) => {
    const provider = modelsProviderFor(svc);
    if (!provider || !TRIGGER_SERVICES.includes(svc)) return;
    setModelsLoading(true);
    try {
      const cachedModels = await getJson<string[]>(`models_cache:${svc}`, []);
      const saved = await getJson<string | null>(`selected_model:${svc}`, null);
      if (!force && cachedModels.length > 0) {
        setModels(cachedModels);
        setSelectedModel(saved && cachedModels.includes(saved) ? saved : cachedModels[0]);
        return;
      }
      const list = await fetchModels(provider, svc);
      setModels(list);
      const sel = saved && list.includes(saved) ? saved : list[0];
      setSelectedModel(sel);
      if (sel) await setJson(`selected_model:${svc}`, sel);
    } catch {
      const cachedModels = await getJson<string[]>(`models_cache:${svc}`, []);
      if (demoActive && cachedModels.length === 0) {
        const demoModels = svc === 'codex' ? ['gpt-5.2-codex', 'gpt-5.2'] : svc === 'ollama' ? ['gpt-oss:120b', 'kimi-k2'] : ['gpt-5.2-codex', 'claude-sonnet-4.5', 'glm-4.6'];
        setModels(demoModels);
        setSelectedModel(demoModels[0]);
      } else if (cachedModels.length) {
        setModels(cachedModels);
        setSelectedModel((await getJson<string | null>(`selected_model:${svc}`, null)) ?? cachedModels[0]);
      }
    } finally {
      setModelsLoading(false);
    }
  }, [svc, demoActive]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: see phase1 lint notes
    void loadModels();
    (async () => {
      try {
        let scope: string | null = null;
        if (svc === 'opencode_go') {
          if (demoActive) scope = DEMO_OPENCODE_SCOPE;
          else {
            const cred = await credentialStore.get('opencode_go');
            if (cred?.kind === 'session' && cred.apiKey) scope = openCodeScopeForKey(cred.apiKey);
          }
        } else if (svc === 'commandcode') {
          if (demoActive) scope = 'commandcode';
          else {
            const cred = await credentialStore.get('commandcode');
            if (cred) scope = 'commandcode';
          }
        }
        if (!scope) return;
        const now = Date.now();
        const recs = await getRecords(scope, now - 7 * 86400000, now, 50000);
        setMiniCacheAvail(cacheDataAvailable(recs, svc === 'commandcode'));
        setMiniBuckets(aggregateDaily(recs, 0));
      } catch { /* hide mini chart */ }
    })();
  }, [svc, demoActive, loadModels]);

  const doRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await refreshBalance(svc);
      await refresh([svc]);
      haptic('success');
    } catch (e: any) {
      setError(e instanceof RepoError ? errorText(t, e) : t('common_unknown'));
      haptic('error');
    } finally {
      setRefreshing(false);
    }
  };

  const doTrigger = () => {
    if (!selectedModel) {
      setTriggerResult({ title: t('trigger_error_title'), body: t('msg_please_select_model') });
      return;
    }
    Alert.alert(t('trigger_confirm_title'), t('trigger_confirm_body'), [
      { text: t('action_cancel'), style: 'cancel' },
      {
        text: t('action_trigger_usage') || t('trigger_confirm_title'),
        onPress: async () => {
          setTriggering(true);
          try {
            const summary = await withCredentialSession(svc, (ctx) => triggerUsage(ctx, svc, selectedModel));
            const body = [
              summary.reply ?? '',
              '',
              `${t('label_input_tokens') ?? 'Input'}: ${summary.inputTokens ?? '—'}`,
              `${t('label_output_tokens') ?? 'Output'}: ${summary.outputTokens ?? '—'}`,
              summary.totalTokens ? `${t('usage_total')}: ${summary.totalTokens}` : '',
              summary.responseId ? `id: ${summary.responseId}` : '',
            ].filter(Boolean).join('\n');
            setTriggerResult({ title: t('trigger_success_title'), body: body || t('trigger_empty_reply') });
            haptic('success');
            setTimeout(() => void doRefresh(), 2000);
          } catch (e: any) {
            const detail = e?.responseBody ? `\n\n${t('trigger_response_body', redactText(String(e.responseBody)))}` : '';
            const msg = e instanceof RepoError ? errorText(t, e) : String(e?.message ?? t('common_unknown'));
            setTriggerResult({ title: t('trigger_error_title'), body: `${msg}${detail}` });
            haptic('error');
          } finally {
            setTriggering(false);
          }
        },
      },
    ]);
  };

  const resetText = (ms: number | null | undefined) => {
    if (ms === null || ms === undefined) return undefined;
    const sec = Math.max(0, Math.floor((ms - Date.now()) / 1000));
    return formatResetInSec(sec, duration);
  };

  const isTriggerSvc = TRIGGER_SERVICES.includes(svc);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScreenHeader title={t('service_detail')} subtitle={SERVICE_META[svc].name} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 + insets.bottom }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <ServiceIcon service={svc} size={46} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.ink }}>{SERVICE_META[svc].name}</Text>
            <Text style={{ fontSize: 12, color: colors.muted }}>{t(SERVICE_META[svc].descKey)}</Text>
          </View>
          <Chip text={st?.state === 'ok' || demoActive ? t('status_configured') : st?.state === 'warning' ? t('status_relogin') : st?.state === 'expired' ? t('status_expired') : t('status_not_configured')} tone={st?.state === 'ok' || demoActive ? 'ok' : st?.state === 'expired' ? 'err' : st?.state === 'warning' ? 'warn' : 'muted'} />
        </View>

        {error ? <Notice text={error} tone="err" /> : null}

        {!balance && !configured ? (
          <EmptyState
            title={t('status_not_configured_add')}
            body={t(SERVICE_META[svc].descKey)}
            actionTitle={t('action_configure_credential')}
            onAction={() => router.push(`/credential/${svc}` as any)}
          />
        ) : !balance ? (
          <View>
            <Skeleton height={140} style={{ borderRadius: 20, marginBottom: 12 }} />
            <Skeleton height={120} style={{ borderRadius: 20 }} />
          </View>
        ) : (
          <MainCard svc={svc} balance={balance} t={t} resetText={resetText} fetchedAt={fetchedAt} />
        )}

        {balance && (svc === 'opencode_go' || svc === 'commandcode') && miniBuckets.length > 0 ? (
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: colors.ink }}>{t('go_usage_chart_tokens')}</Text>
              <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.navigate({ pathname: '/usage', params: { type: svc } } as any)} style={{ marginLeft: 'auto', paddingVertical: 4, paddingHorizontal: 4, minHeight: 40, justifyContent: 'center' }}>
                <Text style={{ color: colors.primaryDeep, fontWeight: '600', fontSize: 12 }}>{t('view_detail')} ›</Text>
              </Pressable>
            </View>
            <View style={{ marginTop: 10 }} pointerEvents="none">
              <StackedBars
                buckets={miniBuckets}
                height={110}
                formatValue={(v) => String(Math.round(v))}
                series={[
                  { key: 'in', label: t('chart_stack_input'), color: colors.chartSeq[1], value: (b) => b.inputTokens },
                  ...(miniCacheAvail ? [{ key: 'cache', label: t('chart_stack_cache'), color: colors.chartSeq[2], value: (b: any) => b.cacheHitTokens }] : []),
                  { key: 'out', label: t('chart_stack_output'), color: colors.chartSeq[0], value: (b) => b.outputTokens },
                ]}
              />
            </View>
            <Pressable accessibilityRole="button" onPress={() => router.push(`/usage/overview?type=${svc}` as any)} style={{ marginTop: 6 }}>
              <Text style={{ color: colors.primaryDeep, fontSize: 12, fontWeight: '600', textAlign: 'right' }}>{t('chart_requests')} · {t('title_overview')} ›</Text>
            </Pressable>
          </Card>
        ) : null}

        <Card style={{ paddingVertical: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Shield size={18} color={colors.ok} />
            <Text style={{ fontSize: 13, color: colors.ink, flex: 1 }}>{t('credential_status_title') ?? t('status_ok_valid')}</Text>
            <Text style={{ fontSize: 11.5, color: colors.muted }}>
              {st?.lastVerifiedAt ? `${t('common_updated_at', new Date(st.lastVerifiedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}` : ''}
            </Text>
          </View>
        </Card>

        {isTriggerSvc && configured ? (
          <Card>
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.ink, marginBottom: 10 }}>{(t('action_trigger_usage') || '').replace(/^[⚡\s]+/, '')}</Text>
            <Pressable accessibilityRole="button" onPress={() => setPickerOpen(true)} style={{ borderWidth: 1, borderColor: colors.hairline, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: colors.surface2, marginBottom: 10 }}>
              <Text style={{ color: colors.ink, fontSize: 14 }} numberOfLines={1}>{modelsLoading ? t('msg_loading_models') : selectedModel ?? t('msg_select_model')}</Text>
            </Pressable>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Btn title={t('action_refresh_models')} style={{ flex: 1 }} onPress={() => void loadModels(true)} loading={modelsLoading} />
              <Btn title={(t('action_trigger_usage') || '').replace(/^[⚡\s]+/, '')} kind="primary" icon={<Zap size={17} color={colors.onPrimary} />} style={{ flex: 1.3 }} onPress={doTrigger} loading={triggering} disabled={!selectedModel} />
            </View>
            <Text style={{ fontSize: 11.5, color: colors.muted, marginTop: 8, lineHeight: 16 }}>{t('trigger_confirm_body')}</Text>
          </Card>
        ) : null}

        <View style={{ gap: 10, marginTop: 4 }}>
          <Btn title={t('action_refresh_balance')} icon={<RefreshCw size={17} color={colors.ink} />} onPress={() => void doRefresh()} loading={refreshing} />
          {svc === 'codex' ? (
            <Btn title={t('action_oauth_login')} kind="primary" onPress={() => router.push('/codex-oauth' as any)} />
          ) : null}
          <Btn title={t('action_configure_credential')} onPress={() => router.push(`/credential/${svc}` as any)} />
        </View>
      </ScrollView>

      <Modal visible={pickerOpen} transparent animationType="slide" onRequestClose={() => setPickerOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' }} onPress={() => setPickerOpen(false)}>
          <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 18, paddingBottom: sheetBottomPadding(insets.bottom), maxHeight: sheetMaxHeight(windowHeight, insets.top, insets.bottom) }} onTouchEnd={(e) => e.stopPropagation()}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink, marginBottom: 12 }} numberOfLines={1}>{t('msg_select_model')}</Text>
            <ScrollView>
              {models.map((m) => (
                <Pressable
                  key={m}
                  accessibilityRole="button"
                  accessibilityState={{ selected: m === selectedModel }}
                  onPress={async () => { setSelectedModel(m); await setJson(`selected_model:${svc}`, m); setPickerOpen(false); }}
                  style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.hairline }}
                >
                  <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, flexShrink: 1, color: colors.ink, fontSize: 14 }}>{m}</Text>
                  {m === selectedModel ? <Check size={17} color={colors.primary} /> : null}
                </Pressable>
              ))}
              {models.length === 0 ? <Text style={{ color: colors.muted, paddingVertical: 16 }}>{t('error_parse_no_models')}</Text> : null}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      <Modal visible={!!triggerResult} transparent animationType="fade" onRequestClose={() => setTriggerResult(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', paddingHorizontal: 24 }} onPress={() => setTriggerResult(null)}>
          <View style={{ backgroundColor: colors.surface, borderRadius: 20, padding: 20, paddingBottom: Math.max(20, sheetBottomPadding(insets.bottom, 20)), maxHeight: sheetMaxHeight(windowHeight, insets.top, insets.bottom, 48) }} onTouchEnd={(e) => e.stopPropagation()}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink, marginBottom: 12 }} numberOfLines={2}>{triggerResult?.title}</Text>
            <ScrollView style={{ maxHeight: 320 }}>
              <Text style={{ fontSize: 13.5, color: colors.ink, lineHeight: 20 }}>{triggerResult?.body}</Text>
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
              <Btn title={t('action_copy')} icon={<Copy size={15} color={colors.ink} />} style={{ flex: 1 }} onPress={async () => { await Clipboard.setStringAsync(triggerResult?.body ?? '', { android: { isSensitive: true }, ios: { localOnly: true, expiresAt: new Date(Date.now() + 2 * 60000) } }); haptic('success'); }} />
              <Btn title={t('action_close')} kind="primary" style={{ flex: 1 }} onPress={() => setTriggerResult(null)} />
            </View>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

function MainCard({ svc, balance, t, resetText, fetchedAt }: {
  svc: ServiceId;
  balance: ServiceBalanceView;
  t: (k: string, ...a: (string | number)[]) => string;
  resetText: (ms: number | null | undefined) => string | undefined;
  fetchedAt?: number;
}) {
  const { colors } = useTheme();
  return (
    <>
      <Card>
        {svc === 'deepseek' ? (
          <>
            <BigNumber value={`¥${formatAmount(balance.amount)}`} label={balance.isAvailable ? t('service_available') : ''} />
            <View style={{ marginTop: 12, gap: 8 }}>
              <BreakdownRow label={t('msg_total')} value={`¥${formatAmount(balance.amount)}`} />
              <BreakdownRow label={t('msg_granted_balance')} value={`¥${formatAmount(Number(balance.extras.grantedBalance ?? 0))}`} />
              <BreakdownRow label={t('msg_topped_up_balance')} value={`¥${formatAmount(Number(balance.extras.toppedUpBalance ?? 0))}`} />
            </View>
          </>
        ) : svc === 'commandcode' ? (
          <>
            <BigNumber value={`$${formatAmount(balance.amount)}`} label={t('service_remaining')} />
            {balance.totalQuota ? (
              <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>
                {t('service_used_total', `$${formatAmount(balance.monthlySpent ?? 0)}`, `$${formatAmount(balance.totalQuota)}`)}
                {balance.extras.planName ? ` · ${balance.extras.planName}` : ''}
              </Text>
            ) : null}
            <View style={{ marginTop: 10 }}>
              {[...balance.windows].reverse().map((w) => (
                <WindowBar key={w.key} label={windowLabel(t, w.label)} pct={w.usedPct} color={colors.service[svc]} resetText={resetText(w.resetAtMillis)} />
              ))}
            </View>
          </>
        ) : svc === 'ollama' ? (
          <>
            <BigNumber value={`${formatAmount(balance.amount)}%`} label={t('main_card_session_usage')} />
            <View style={{ marginTop: 10 }}>
              {balance.windows.map((w) => (
                <WindowBar key={w.key} label={windowLabel(t, w.label)} pct={w.usedPct} color={colors.service[svc]} resetText={resetText(w.resetAtMillis)} />
              ))}
            </View>
            {balance.extras.plan ? (
              <Text style={{ fontSize: 12, color: colors.muted, marginTop: 10 }}>{t('credential_title_ollama')} · {balance.extras.plan} {t('quota_limit_reached') === t('quota_limit_reached') ? '' : ''}</Text>
            ) : null}
            <ModelRequests raw={balance.extras['session.models']} t={t} />
          </>
        ) : (
          <>
            <BigNumber value={`${formatAmount(balance.amount)}%`} label={windowLabel(t, balance.primaryLabel)} />
            <View style={{ marginTop: 10 }}>
              {balance.windows.map((w) => (
                <WindowBar
                  key={w.key}
                  label={`${windowLabel(t, w.label)}${w.group === 'spark' ? ` · ${t('window_spark')}` : ''}`}
                  pct={w.usedPct}
                  color={colors.service[svc]}
                  resetText={resetText(w.resetAtMillis)}
                />
              ))}
            </View>
            {balance.extras.plan ? <Text style={{ fontSize: 12, color: colors.muted, marginTop: 10 }}>{balance.extras.plan}</Text> : null}
            {balance.extras.usageCredits ? <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4 }}>{t('usage_total_cost')}: ${formatAmount(Number(balance.extras.usageCredits))}</Text> : null}
          </>
        )}
        {fetchedAt ? (
          <Text style={{ fontSize: 11, color: colors.faint, marginTop: 12 }}>
            {t('common_updated_at', new Date(fetchedAt).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}
          </Text>
        ) : null}
      </Card>
      {svc === 'opencode_go' || svc === 'commandcode' ? (
        <Text style={{ fontSize: 11, color: colors.faint, textAlign: 'center', marginBottom: 12 }}>
          {formatUsageUsd(0) === '$0.00' ? '' : ''}{t('go_usage_partial_cost') ?? ''}
        </Text>
      ) : null}
    </>
  );
}

function BreakdownRow({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, color: colors.muted }}>{label}</Text>
      <Text numberOfLines={1} style={{ flexShrink: 0, fontSize: 13, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] as any }}>{value}</Text>
    </View>
  );
}

function ModelRequests({ raw, t }: { raw?: string; t: (k: string, ...a: (string | number)[]) => string }) {
  const { colors } = useTheme();
  if (!raw) return null;
  const items = raw.split(';').map((s) => {
    const [m, n] = s.split(',');
    return { m, n };
  }).filter((x) => x.m);
  if (!items.length) return null;
  return (
    <View style={{ marginTop: 10 }}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: colors.muted, marginBottom: 6 }}>{t('msg_model_call_count')}</Text>
      {items.map((it) => (
        <View key={it.m} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 3 }}>
          <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, flexShrink: 1, fontSize: 13, color: colors.ink }}>{it.m}</Text>
          <Text numberOfLines={1} style={{ flexShrink: 0, fontSize: 13, color: colors.muted, fontVariant: ['tabular-nums'] as any }}>{it.n}</Text>
        </View>
      ))}
    </View>
  );
}
