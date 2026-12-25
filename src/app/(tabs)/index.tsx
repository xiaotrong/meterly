import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, useRouter } from 'expo-router';
import { ChevronRight, Lightbulb, RefreshCw, Settings } from 'lucide-react-native';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSpring, runOnJS } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useBalances, useCredentialStates, useResolvedLocale, useT } from '../../data/hooks';
import { useAppStore } from '../../data/store';
import { usePrefersReducedMotion, useTheme } from '../../ui/theme';
import { BigNumber, Card, Chip, EmptyState, IconBtn, Notice, Skeleton, WindowBar, haptic } from '../../ui/components';
import { SERVICE_META, ServiceIcon } from '../../ui/serviceMeta';
import type { ServiceBalanceView, ServiceId } from '../../domain/types';
import { SERVICE_IDS } from '../../domain/types';
import { formatAmount, formatResetInSec, formatTokenCount, ZH_DURATION, EN_DURATION } from '../../domain/format';
import { refreshBalance } from '../../data/refresh';
import { getRecords } from '../../data/local/usageDb';
import { credentialStore } from '../../data/local/secureCredentials';
import { openCodeScopeForKey, DEMO_OPENCODE_SCOPE, demoServices } from '../../domain/demo';
import { RepoError } from '../../domain/errors';
import { errorText } from '../../domain/errorText';
import Constants from 'expo-constants';

function useDurationText() {
  const locale = useResolvedLocale();
  return locale === 'en' ? EN_DURATION : ZH_DURATION;
}

export function windowLabel(t: (k: string, ...a: (string | number)[]) => string, raw: string): string {
  switch (raw.toLowerCase()) {
    case '5h': return t('window_5h_short');
    case 'rolling': return t('window_5h_short');
    case 'weekly': return t('window_weekly');
    case 'monthly': return t('window_monthly');
    case 'session': return t('window_session');
    case 'usage': return t('window_usage');
    default: return raw;
  }
}

function primaryWindow(b: ServiceBalanceView): ServiceBalanceView['windows'][number] | undefined {
  return b.windows.find((w) => w.key === b.primaryLabel) ?? b.windows[0];
}


export default function DashboardScreen() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { balances, cached, refresh } = useBalances();
  const statesQ = useCredentialStates();
  const prefs = useAppStore((s) => s.prefs);
  const setPref = useAppStore((s) => s.setPref);
  const demoActive = useAppStore((s) => s.demoActive);
  const demoSeeded = useAppStore((s) => s.demoSeeded);
  const [refreshing, setRefreshing] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<ServiceId, string>>>({});
  const [todayStats, setTodayStats] = useState<Record<string, { tokens: number; count: number }>>({});
  const [dragHintDismissed, setDragHintDismissed] = useState(prefs.dragHintSeen);
  const didInitRefresh = useRef(false);
  const duration = useDurationText();
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const [cardHeights, setCardHeights] = useState<Partial<Record<ServiceId, number>>>({});
  const configuredTargets = useCallback(async (): Promise<ServiceId[]> => {
    const visible = SERVICE_IDS.filter((x) => !prefs.hidden.includes(x));
    if (demoActive) return visible.filter((x) => demoServices().includes(x));
    const out: ServiceId[] = [];
    for (const svc of visible) {
      const cred = await credentialStore.get(svc);
      if (cred) out.push(svc);
    }
    return out;
  }, [demoActive, prefs.hidden]);
  const localeForFormat = useResolvedLocale();

  const order = useMemo(() => {
    const known = prefs.order.filter((s) => SERVICE_IDS.includes(s));
    const missing = SERVICE_IDS.filter((s) => !known.includes(s));
    return [...known, ...missing].filter((s) => !prefs.hidden.includes(s));
  }, [prefs.order, prefs.hidden]);

  const loadToday = useCallback(async () => {
    try {
      let ocScope: string | null = demoActive ? DEMO_OPENCODE_SCOPE : null;
      if (!demoActive) {
        const cred = await credentialStore.get('opencode_go');
        if (cred?.kind === 'session' && cred.apiKey) ocScope = openCodeScopeForKey(cred.apiKey);
      }
      const scopes: Record<string, string> = {};
      if (ocScope) scopes.opencode_go = ocScope;
      if (demoActive || (await credentialStore.get('commandcode'))) scopes.commandcode = 'commandcode';
      const now = Date.now();
      const dayStart = Math.floor(now / 86400000) * 86400000;
      const out: Record<string, { tokens: number; count: number }> = {};
      for (const [svc, scope] of Object.entries(scopes)) {
        const recs = await getRecords(scope, dayStart, now, 50000);
        out[svc] = {
          tokens: recs.reduce((a, r) => a + r.inputTokens + r.cacheReadTokens + r.outputTokens + r.reasoningTokens, 0),
          count: recs.reduce((a, r) => a + r.requestCount, 0),
        };
      }
      setTodayStats(out);
    } catch {
      // DB may be unavailable in some environments; stats row simply hides.
    }
  }, [demoActive]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reload stats after demo DB seeding completes
    if (demoSeeded) void loadToday();
  }, [demoSeeded, loadToday]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: see phase1 lint notes
    void loadToday();
    if (!didInitRefresh.current) {
      didInitRefresh.current = true;
      void (async () => {
        // Refresh configured services in parallel; failures are per-card.
        const targets = await configuredTargets();
        const results = await Promise.allSettled(targets.map((s) => refreshBalance(s).then(() => [s, null] as const).catch((e) => [s, e] as const)));
        const errs: Partial<Record<ServiceId, string>> = {};
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value[1]) {
            const e = r.value[1] as any;
            errs[r.value[0]] = e instanceof RepoError ? errorText(t, e) : t('common_unknown');
          }
        }
        setErrors(errs);
        await refresh(targets).catch(() => undefined);
        void loadToday();
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
      const targets = await configuredTargets();
      const results = await Promise.allSettled(targets.map((s) => refreshBalance(s).then(() => [s, null] as const).catch((e) => [s, e] as const)));
      const errs: Partial<Record<ServiceId, string>> = {};
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value[1]) {
          const e = r.value[1] as any;
          if (!(e instanceof RepoError) || e.kind !== 'credential-changed') errs[r.value[0]] = e instanceof RepoError ? errorText(t, e) : t('common_unknown');
        }
      }
      setErrors(errs);
      await refresh(targets).catch(() => undefined);
      void loadToday();
      haptic('success');
    } finally {
      setRefreshing(false);
    }
  }, [refresh, t, loadToday, configuredTargets]);

  // eslint-disable-next-line react-hooks/purity -- intentional: see phase1 lint notes
  const tipIndex = useMemo(() => Math.floor(Math.random() * 13) + 1, []);
  const states = statesQ.data;

  const handleMoveTo = useCallback((svc: ServiceId, targetVisibleIndex: number) => {
    const visible = order;
    const from = visible.indexOf(svc);
    if (from < 0) return;
    const to = Math.min(visible.length - 1, Math.max(0, targetVisibleIndex));
    if (to === from) return;
    const nextVisible = [...visible];
    nextVisible.splice(from, 1);
    nextVisible.splice(to, 0, svc);
    const rest = prefs.order.filter((x) => !nextVisible.includes(x));
    setPref('order', [...nextVisible, ...rest]);
    haptic('light');
  }, [order, prefs.order, setPref]);

  const showOnboarding = !demoActive && !prefs.onboardedSeen && statesQ.isFetched && !!statesQ.data && SERVICE_IDS.every((x) => statesQ.data![x]?.state === 'not-configured');
  if (showOnboarding) return <Redirect href="/onboarding" />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8, gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 21, fontWeight: '700', color: colors.ink }}>Meterly</Text>
          <Text style={{ fontSize: 11.5, color: colors.muted }}>{t('dashboard_subtitle')}</Text>
        </View>
        {demoActive ? (
          <View style={{ backgroundColor: colors.track, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
            <Text style={{ color: colors.primaryDeep, fontSize: 11, fontWeight: '600' }}>{t('demo_badge')}</Text>
          </View>
        ) : null}
        <IconBtn
          label={t('action_refresh')}
          onPress={() => void onRefresh()}
        >
          <RefreshCw size={19} color={colors.primary} strokeWidth={2} style={{ opacity: refreshing ? 0.4 : 1 }} />
        </IconBtn>
        <IconBtn label={t('action_settings')} onPress={() => router.push('/(tabs)/settings' as any)}>
          <Settings size={19} color={colors.primary} strokeWidth={1.9} />
        </IconBtn>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 130 + insets.bottom }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={colors.primary} colors={[colors.primary]} />}
      >
        {demoActive ? <Notice text={t('demo_notice')} tone="info" /> : null}
        <Pressable accessibilityRole="button" onPress={() => router.push('/tips' as any)} style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 4, paddingBottom: 10, alignItems: 'flex-start', minHeight: 40 }}>
          <Lightbulb size={15} color={colors.primary} style={{ marginTop: 1 }} />
          <Text style={{ flex: 1, fontSize: 12, color: colors.muted, lineHeight: 17 }}>
            <Text style={{ color: colors.primaryDeep, fontWeight: '600' }}>{t('title_tips')}</Text> · {t(`tip_${tipIndex}_hint`)}
          </Text>
        </Pressable>

        {order.length === 0 ? (
          <EmptyState title={t('dashboard_all_hidden_hint')} body={t('settings_hide_hint')} actionTitle={t('action_settings')} onAction={() => router.push('/(tabs)/settings' as any)} />
        ) : statesQ.isLoading && Object.keys(balances).length === 0 ? (
          <View>
            <Skeleton height={118} style={{ marginBottom: 12, borderRadius: 20 }} />
            <Skeleton height={188} style={{ marginBottom: 12, borderRadius: 16 }} />
            <Skeleton height={118} style={{ borderRadius: 16 }} />
          </View>
        ) : (
          order.map((svc) => {
            const b = balances[svc];
            const st = states?.[svc];
            const fetchedAt = cached[svc]?.fetchedAt;
            return (
              <DraggableCard
                key={svc}
                svc={svc}
                index={order.indexOf(svc)}
                visibleOrder={order}
                heights={cardHeights}
                onLayoutHeight={(h) => setCardHeights((prev) => (prev[svc] === h ? prev : { ...prev, [svc]: h }))}
                onMoveTo={(s2, target) => handleMoveTo(s2, target)}
                onOpen={() => router.push(`/service/${svc}` as any)}
              >
                <ServiceCard
                  svc={svc}
                  balance={b}
                  state={st?.state}
                  fetchedAt={fetchedAt}
                  errorText={errors[svc]}
                  today={todayStats[svc]}
                  nowTick={nowTick}
                  duration={duration}
                  locale={localeForFormat}
                  onConfigure={() => router.push(`/credential/${svc}` as any)}
                  onOpen={() => router.push(`/service/${svc}` as any)}
                  onOpenUsage={() => router.navigate({ pathname: '/usage', params: { type: svc } } as any)}
                />
              </DraggableCard>
            );
          })
        )}

        {!dragHintDismissed && order.length > 1 ? (
          <View
            accessibilityRole="button"
            onTouchEnd={() => { setDragHintDismissed(true); setPref('dragHintSeen', true); }}
            style={{ backgroundColor: colors.track, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}
          >
            <Text style={{ flex: 1, fontSize: 12, color: colors.primaryDeep }}>{t('dashboard_drag_hint')}</Text>
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.primaryDeep }}>{t('action_got_it')}</Text>
          </View>
        ) : null}

        <Text style={{ textAlign: 'center', color: colors.faint, fontSize: 11, marginTop: 6 }}>
          {t('dashboard_footer_version', Constants.expoConfig?.version ?? '1.0.5')} · {t('dashboard_footer_privacy')}
        </Text>
        <View style={{ height: 8 }} />
      </ScrollView>
    </View>
  );
}

function DraggableCard({ svc, children, onMoveTo, onOpen, index, visibleOrder, heights, onLayoutHeight }: {
  svc: ServiceId;
  children: React.ReactNode;
  onMoveTo: (svc: ServiceId, targetIndex: number) => void;
  onOpen: () => void;
  index: number;
  visibleOrder: ServiceId[];
  heights: Partial<Record<ServiceId, number>>;
  onLayoutHeight: (h: number) => void;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const translateY = useSharedValue(0);
  const dragging = useSharedValue(false);
  const draggedFlag = useSharedValue(false);

  const finishDrag = (dy: number) => {
    draggedFlag.value = true;
    setTimeout(() => { draggedFlag.value = false; }, 350);
    const orderNow = visibleOrder;
    const hs = heights;
    const from = index;
    const myH = hs[svc] ?? 180;
    let top = 0;
    for (let i = 0; i < from; i++) top += (hs[orderNow[i]] ?? 180) + 12;
    const center = top + myH / 2 + dy;
    let acc = 0;
    let target = from;
    for (let i = 0; i < orderNow.length; i++) {
      const h = hs[orderNow[i]] ?? 180;
      if (center >= acc && center < acc + h + 12) { target = i; break; }
      if (i === orderNow.length - 1) target = i;
      acc += h + 12;
    }
    if (target !== from) onMoveTo(svc, target);
  };

  const gesture = Gesture.Pan()
    .activateAfterLongPress(250)
    .onStart(() => {
      'worklet';
      dragging.value = true;
      draggedFlag.value = true;
      runOnJS(haptic)('medium');
    })
    .onUpdate((e: any) => {
      'worklet';
      translateY.value = e.translationY;
    })
    .onEnd(() => {
      'worklet';
      const dy = translateY.value;
      dragging.value = false;
      translateY.value = withSpring(0, { stiffness: 320, damping: 26 });
      runOnJS(finishDrag)(dy);
      runOnJS(haptic)('light');
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }, { scale: dragging.value ? 1.02 : 1 }],
    zIndex: dragging.value ? 10 : 0,
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View entering={FadeIn.duration(reducedMotion ? 0 : 300).delay(reducedMotion ? 0 : index * 60)} style={style} onLayout={(e) => onLayoutHeight(e.nativeEvent.layout.height)}>
        <Pressable
          testID={`card-${svc}`}
          accessibilityRole="button"
          accessibilityLabel={SERVICE_META[svc].name}
          onPress={() => {
            if (draggedFlag.value) return;
            onOpen();
          }}
          style={({ pressed }) => [{ transform: [{ scale: pressed ? 0.985 : 1 }] }]}
        >
          {children}
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

function ServiceCard({
  svc, balance, state, fetchedAt, errorText: err, today, duration, locale, onConfigure, onOpen, onOpenUsage, nowTick,
}: {
  svc: ServiceId;
  balance?: ServiceBalanceView;
  state?: string;
  fetchedAt?: number;
  errorText?: string;
  today?: { tokens: number; count: number };
  duration: typeof ZH_DURATION;
  locale: string;
  onConfigure: () => void;
  onOpen: () => void;
  /** Card-body "view detail" for usage services goes to that service's Usage page (1.0.5). */
  onOpenUsage: () => void;
  nowTick?: number;
}) {
  const { colors } = useTheme();
  const t = useT();
  const meta = SERVICE_META[svc];
  const configured = state === 'ok' || state === 'warning' || state === 'expired' || !!balance;
  const chipTone = state === 'ok' ? 'ok' : state === 'warning' ? 'warn' : state === 'expired' ? 'err' : 'muted';
  const chipText = state === 'ok' ? t('status_configured') : state === 'warning' ? t('status_relogin') : state === 'expired' ? t('status_expired') : t('status_not_configured');

  const resetTextFor = (w: ServiceBalanceView['windows'][number]) => {
    if (w.resetAtMillis === null || w.resetAtMillis === undefined) return undefined;
    // eslint-disable-next-line react-hooks/purity -- intentional: see phase1 lint notes
    const sec = Math.max(0, Math.floor((w.resetAtMillis - (nowTick ?? Date.now())) / 1000));
    return sec === 0 ? t('quota_limit_reached_short') : `${formatResetInSec(sec, duration)}`;
  };

  return (
    <Card style={{ marginBottom: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <ServiceIcon service={svc} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 15, fontWeight: '600', color: colors.ink }}>{meta.name}</Text>
          <Text style={{ fontSize: 11.5, color: colors.muted, marginTop: 1 }} numberOfLines={2}>
            {balance || configured ? t(meta.descKey) : t('status_not_configured_add')}
          </Text>
        </View>
        <Chip text={chipText} tone={chipTone as any} />
        <ChevronRight size={16} color={colors.faint} />
      </View>

      {balance ? (
        <View style={{ marginTop: 12 }}>
          {svc === 'deepseek' ? (
            <>
              <BigNumber value={`¥${formatAmount(balance.amount)}`} label={balance.isAvailable ? t('service_available') : t('service_unavailable')} />
              <Text style={{ fontSize: 11.5, color: colors.muted, marginTop: 6 }}>
                {t('msg_granted_balance')} ¥{formatAmount(Number(balance.extras.grantedBalance ?? 0))} · {t('msg_topped_up_balance')} ¥{formatAmount(Number(balance.extras.toppedUpBalance ?? 0))}
              </Text>
            </>
          ) : svc === 'commandcode' ? (
            <>
              <BigNumber value={`$${formatAmount(balance.amount)}`} label={t('service_remaining')} />
              {balance.totalQuota ? (
                <Text style={{ fontSize: 11.5, color: colors.muted, marginTop: 4 }}>
                  {t('service_used_total', `$${formatAmount(balance.monthlySpent ?? 0)}`, `$${formatAmount(balance.totalQuota)}`)}
                </Text>
              ) : null}
              {balance.windows.map((w) => (
                <WindowBar key={w.key} label={windowLabel(t, w.label)} pct={w.usedPct} color={colors.service[svc]} resetText={resetTextFor(w) ? `${resetTextFor(w)}` : w.usedPct === null ? '—' : undefined} />
              ))}
            </>
          ) : (
            <>
              <BigNumber value={`${formatAmount(balance.amount)}%`} label={windowLabel(t, primaryWindow(balance)?.label ?? '')} />
              {balance.windows.map((w) => (
                <WindowBar
                  key={w.key}
                  label={windowLabel(t, w.label)}
                  pct={w.usedPct}
                  color={colors.service[svc]}
                  valueText={w.usedPct === null ? '—' : `${Math.round(w.usedPct)}%`}
                  resetText={resetTextFor(w)}
                />
              ))}
              {svc === 'codex' && balance.windows.some((w) => w.group === 'spark') ? (
                <Text style={{ fontSize: 11.5, color: colors.muted, marginTop: 8 }}>{t('window_spark')}：{balance.windows.filter((w) => w.group === 'spark').map((w) => `${windowLabel(t, w.label)} ${Math.round(w.usedPct ?? 0)}%`).join(' · ')}</Text>
              ) : null}
            </>
          )}

          {today && (svc === 'opencode_go' || svc === 'commandcode') ? (
            <View style={{ flexDirection: 'row', marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.hairline, gap: 8, alignItems: 'center' }}>
              <Text style={{ fontSize: 12, color: colors.muted, flex: 1 }}>{t('common_today_tokens')}</Text>
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] as any }}>{formatTokenCount(today.tokens, locale)}</Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>· {t('common_requests')} {today.count}</Text>
              <Pressable accessibilityRole="button" onPress={onOpenUsage} hitSlop={6} style={{ paddingVertical: 4, paddingHorizontal: 4, minHeight: 40, justifyContent: 'center' }}>
                <Text style={{ fontSize: 12, color: colors.primaryDeep, fontWeight: '600' }}>{t('view_detail')} ›</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : (
        <View style={{ marginTop: 12 }}>
          <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>
            {configured ? t('common_loading') : t(meta.descKey)}
          </Text>
          {!configured ? (
            <Pressable accessibilityRole="button" onPress={onConfigure} style={{ marginTop: 10, alignSelf: 'flex-start', backgroundColor: colors.track, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10 }}>
              <Text style={{ color: colors.primaryDeep, fontSize: 13, fontWeight: '600' }}>{state === 'expired' ? t('common_reconfigure') : t('common_configure')} +</Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {err ? <Text style={{ fontSize: 11.5, color: colors.err, marginTop: 8 }}>{err}</Text> : null}
      <View style={{ flexDirection: 'row', marginTop: 10 }}>
        <Text style={{ fontSize: 11, color: colors.faint }}>
          {fetchedAt ? t('common_updated_at', new Date(fetchedAt).toLocaleTimeString(locale === 'zh-Hans' ? 'zh-CN' : locale === 'zh-Hant' ? 'zh-TW' : 'en-US', { hour: '2-digit', minute: '2-digit' })) : ''}
        </Text>
        <View />
      </View>
    </Card>
  );
}
