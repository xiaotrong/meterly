import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Canvas, Circle, Group, Line, Path, Rect, RoundedRect, Skia, vec } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, runOnJS, useDerivedValue, useSharedValue, withSpring } from 'react-native-reanimated';
import type { ChartBucket } from '../domain/aggregate';
import type { HeatmapDayData, HeatmapWeekData } from '../domain/heatmap';
import { usePrefersReducedMotion, useTheme } from './theme';
import { formatTokenCount } from '../domain/format';
import { resolveTapSelect } from '../domain/selection';
import { chartDataSignature, shouldReplayGrowth } from '../domain/chartGrowth';
import { TOOLTIP_PREFERRED_W, clampCaretLeft, clampTipLeft, computeTipWidth } from '../domain/tooltipLayout';
import { useT } from '../data/hooks';

export interface StackSeries {
  key: string;
  label: string;
  color: string;
  value: (b: ChartBucket) => number;
}

export interface ChartTooltipRow {
  label: string;
  value: string;
  color?: string;
}

export interface ChartTooltip {
  title: string;
  /** Bold total shown at the right of the title row (e.g. bucket total tokens). */
  total?: string;
  /** Structured breakdown rows (dot + label + tabular value). Preferred over lines. */
  rows?: ChartTooltipRow[];
  /** Footer lines under a divider (e.g. request count, cost). */
  lines?: string[];
}

/** Preferred tooltip width; shrinks on narrow charts via computeTipWidth (1.0.4). */
const TIP_W = TOOLTIP_PREFERRED_W;
/** Max breakdown rows shown in the tooltip before a "+N" overflow footer. */
const TIP_MAX_ROWS = 6;

function tooltipShadow(dark: boolean) {
  return dark
    ? { shadowColor: '#000000', shadowOpacity: 0.45, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8 }
    : { shadowColor: '#000000', shadowOpacity: 0.10, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8 };
}

export function StackedBars({
  buckets, series, height = 150, formatValue, selectedTs, onSelect, xLabels, formatTooltip, unitLabel,
}: {
  buckets: ChartBucket[];
  series: StackSeries[];
  height?: number;
  formatValue: (v: number) => string;
  selectedTs?: number | null;
  /** Fired with a bucket ts on tap/scrub, or null when a tap toggles the selected bucket off. */
  onSelect?: (ts: number | null) => void;
  xLabels?: string[];
  formatTooltip?: (b: ChartBucket) => ChartTooltip;
  unitLabel?: string;
}) {
  const { colors, scheme } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const t = useT();
  const widthRef = useRef(320);
  const [w, setW] = useState(320);
  const max = useMemo(() => Math.max(1, ...buckets.map((b) => series.reduce((a, s) => a + s.value(b), 0))), [buckets, series]);
  const maxLabel = formatValue(max);

  // Bar growth: whole stack scales from the baseline (UI thread, no setState
  // per frame). Replay ONLY on first load or a genuine data/range change
  // (1.0.5): selection-only re-renders (tap/scrub/tooltip) rebuild `series`
  // identities every time, so the guard compares a value signature of the
  // buckets + per-series values instead of object identities.
  const dataSignature = useMemo(
    () => chartDataSignature(buckets, series.map((s) => s.key), series.map((s) => buckets.map((b) => s.value(b)))),
    [buckets, series],
  );
  const prevSignatureRef = useRef<string | null>(null);
  const grow = useSharedValue(0);
  useEffect(() => {
    if (!shouldReplayGrowth(prevSignatureRef.current, dataSignature)) return;
    prevSignatureRef.current = dataSignature;
    if (reducedMotion) { grow.value = 1; return; }
    grow.value = 0;
    grow.value = withSpring(1, { damping: 20, stiffness: 140 });
  }, [dataSignature, grow, reducedMotion]);
  const growTransform = useDerivedValue(() => [{ scaleY: grow.value }]);

  const lastIdx = useSharedValue(-1);
  // JS-side tap resolution: tapping the selected bar again toggles it off
  // (tooltip closes); tapping another bar selects it. Captures the selectedTs
  // of this render, so a same-touch outside-dismiss (root capture) that fires
  // just before does not turn the toggle into a re-select.
  const handleTapTs = (ts: number) => {
    lastIdx.value = -1;
    onSelect?.(resolveTapSelect(selectedTs ?? null, ts));
  };
  const pickWorklet = (x: number, viaTap: boolean) => {
    'worklet';
    if (!onSelect || buckets.length === 0) return;
    const barW = Math.max(1, w / buckets.length);
    const idx = Math.min(buckets.length - 1, Math.max(0, Math.floor(x / barW)));
    if (viaTap) {
      runOnJS(handleTapTs)(buckets[idx].ts);
    } else if (idx !== lastIdx.value) {
      lastIdx.value = idx;
      runOnJS(onSelect)(buckets[idx].ts);
    }
  };
  const tap = Gesture.Tap().onEnd((e) => { 'worklet'; pickWorklet(e.x, true); });
  const pan = Gesture.Pan()
    .activateAfterLongPress(300)
    .onUpdate((e) => { 'worklet'; pickWorklet(e.x, false); });
  const gesture = Gesture.Simultaneous(tap, pan);

  if (buckets.length === 0) {
    return <Text style={{ color: colors.muted, fontSize: 12 }}>{t('common_no_data')}</Text>;
  }

  const barAreaW = w;
  const gap = buckets.length > 40 ? 1 : 4;
  const barW = Math.max(2, barAreaW / buckets.length - gap);
  const selIdx = selectedTs != null ? buckets.findIndex((b) => b.ts === selectedTs) : -1;
  const selBucket = selIdx >= 0 ? buckets[selIdx] : null;
  const tooltip = selBucket && formatTooltip ? formatTooltip(selBucket) : null;
  const selCenterX = selIdx >= 0 ? selIdx * (barAreaW / buckets.length) + gap / 2 + barW / 2 : 0;
  const tipW = computeTipWidth(w, TIP_W);
  const tipLeft = selIdx >= 0 ? clampTipLeft(w, tipW, selCenterX) : 8;
  const caretLeft = clampCaretLeft(tipW, selCenterX - tipLeft - 5);

  return (
    <Animated.View entering={FadeIn.duration(reducedMotion ? 0 : 280)} accessibilityRole="summary" accessibilityLabel={tooltip ? `${tooltip.title} ${tooltip.total ?? ''} ${(tooltip.rows ?? []).map((r) => `${r.label} ${r.value}`).join(', ')} ${(tooltip.lines ?? []).join(', ')}` : `${t('chart_max_value', maxLabel)}${unitLabel ? ` ${unitLabel}` : ''}`} onLayout={(e) => { widthRef.current = e.nativeEvent.layout.width; setW(e.nativeEvent.layout.width); }}>
      <Text style={{ color: colors.muted, fontSize: 11, marginBottom: 6, fontVariant: ['tabular-nums'] as any }}>
        {t('chart_max_value', maxLabel)}{unitLabel ? ` · ${unitLabel}` : ''}
      </Text>
      <View style={{ position: 'relative' }}>
        <GestureDetector gesture={gesture}>
          <Canvas style={{ width: '100%', height }}>
            <>
              <Line p1={vec(0, height - (height - 8) * 0.34)} p2={vec(w, height - (height - 8) * 0.34)} color={colors.hairline} strokeWidth={1} />
              <Line p1={vec(0, height - (height - 8) * 0.67)} p2={vec(w, height - (height - 8) * 0.67)} color={colors.hairline} strokeWidth={1} />
              <Group origin={{ x: 0, y: height }} transform={growTransform}>
                {buckets.map((b, i) => {
                  let yOff = 0;
                  const x = i * (barAreaW / buckets.length) + gap / 2;
                  const isSel = selectedTs === b.ts;
                  const totalH = max > 0 ? (series.reduce((a, s) => a + s.value(b), 0) / max) * (height - 8) : 0;
                  return (
                    <Group key={b.ts}>
                      {isSel ? <Rect x={x - 2} y={0} width={barW + 4} height={height} color={colors.track} /> : null}
                      {isSel && totalH > 0 ? <Circle cx={x + barW / 2} cy={height - totalH} r={3.5} color={colors.accent} /> : null}
                      {series.map((s) => {
                        const v = s.value(b);
                        const h = max > 0 ? (v / max) * (height - 8) : 0;
                        if (h <= 0) return null;
                        const y = height - yOff - h;
                        yOff += h;
                        return <Rect key={s.key} x={x} y={y} width={barW} height={h} color={s.color} />;
                      })}
                    </Group>
                  );
                })}
              </Group>
              <Line p1={vec(0, height - 0.5)} p2={vec(w, height - 0.5)} color={colors.hairline} strokeWidth={1} />
            </>
          </Canvas>
        </GestureDetector>
        {tooltip ? (
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute', top: 2, left: tipLeft, width: tipW, maxWidth: tipW, zIndex: 10, elevation: 10,
            }}
          >
            <View
              style={[{
                backgroundColor: colors.tooltipBg, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14,
                paddingHorizontal: 12, paddingVertical: 10,
              }, tooltipShadow(scheme === 'dark')]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] as any, flex: 1, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="middle" adjustsFontSizeToFit minimumFontScale={0.7}>{tooltip.title}</Text>
                {tooltip.total ? (
                  <Text style={{ marginLeft: 'auto', flexShrink: 0, fontSize: 13, fontWeight: '700', color: colors.accent, fontVariant: ['tabular-nums'] as any }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{tooltip.total}</Text>
                ) : null}
              </View>
              {tooltip.rows && tooltip.rows.length > 0 ? (
                <View style={{ marginTop: 7 }}>
                  {tooltip.rows.slice(0, TIP_MAX_ROWS).map((r, i) => (
                    <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 2 }}>
                      <View style={{ flexShrink: 0, width: 8, height: 8, borderRadius: 2, backgroundColor: r.color ?? colors.faint }} />
                      <Text style={{ flex: 1, flexShrink: 1, fontSize: 12, color: colors.muted }} numberOfLines={1} ellipsizeMode="middle">{r.label}</Text>
                      <Text style={{ flexShrink: 0, fontSize: 12.5, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] as any }} numberOfLines={1}>{r.value}</Text>
                    </View>
                  ))}
                  {tooltip.rows.length > TIP_MAX_ROWS ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 2 }}>
                      <View style={{ flexShrink: 0, width: 8, height: 8, borderRadius: 2, backgroundColor: colors.faint }} />
                      <Text style={{ flex: 1, flexShrink: 1, fontSize: 12, color: colors.muted }} numberOfLines={1}>…</Text>
                      <Text style={{ flexShrink: 0, fontSize: 12.5, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] as any }} numberOfLines={1}>+{tooltip.rows.length - TIP_MAX_ROWS}</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
              {tooltip.lines && tooltip.lines.length > 0 ? (
                <View style={{ marginTop: 7, borderTopWidth: 1, borderTopColor: colors.hairline, paddingTop: 7, gap: 2 }}>
                  {tooltip.lines.map((l, i) => (
                    <Text key={i} numberOfLines={2} style={{ fontSize: 11.5, color: colors.muted, lineHeight: 16, fontVariant: ['tabular-nums'] as any, flexShrink: 1 }}>{l}</Text>
                  ))}
                </View>
              ) : null}
            </View>
            <View
              style={{
                position: 'absolute', bottom: -5, left: caretLeft, width: 10, height: 10,
                backgroundColor: colors.tooltipBg, borderRightWidth: 1, borderBottomWidth: 1, borderColor: colors.hairline,
                transform: [{ rotate: '45deg' }],
              }}
            />
          </Animated.View>
        ) : null}
      </View>
      {xLabels && xLabels.length > 0 ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
          {xLabels.map((l, i) => (
            <Text key={i} numberOfLines={1} style={{ flexShrink: 1, fontSize: 11, color: colors.faint, fontVariant: ['tabular-nums'] as any }}>{l}</Text>
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
        {series.map((s) => (
          <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%', flexShrink: 1 }}>
            <View style={{ flexShrink: 0, width: 9, height: 9, borderRadius: 2, backgroundColor: s.color }} />
            <Text numberOfLines={1} ellipsizeMode="middle" style={{ flexShrink: 1, fontSize: 11.5, color: colors.muted }}>{s.label}</Text>
          </View>
        ))}
      </View>
    </Animated.View>
  );
}

export function LineChart({
  buckets, height = 130, color, formatValue,
}: {
  buckets: ChartBucket[]; height?: number; color: string; formatValue: (v: number) => string;
}) {
  const { colors } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const t = useT();
  const [w, setW] = useState(320);
  const max = useMemo(() => Math.max(1, ...buckets.map((b) => b.totalRequests)), [buckets]);
  const path = useMemo(() => {
    if (buckets.length === 0 || w === 0) return null;
    const builder = Skia.PathBuilder.Make(); const p = builder;
    buckets.forEach((b, i) => {
      const x = buckets.length === 1 ? w / 2 : (i / (buckets.length - 1)) * (w - 8) + 4;
      const y = height - 6 - (b.totalRequests / max) * (height - 16);
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
    });
    return builder.build();
  }, [buckets, w, max, height]);

  if (buckets.length === 0) return <Text style={{ color: colors.muted, fontSize: 12 }}>{t('common_no_data')}</Text>;
  return (
    <Animated.View entering={FadeIn.duration(reducedMotion ? 0 : 280)} accessibilityRole="summary" accessibilityLabel={`${t('chart_peak_value', formatValue(max))}`} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      <Text style={{ color: colors.muted, fontSize: 11, marginBottom: 6 }}>{t('chart_peak_value', formatValue(max))}</Text>
      <Canvas style={{ width: '100%', height }}>
        <>
          <Line p1={vec(0, 10)} p2={vec(w, 10)} color={colors.hairline} strokeWidth={1} />
          <Line p1={vec(0, height / 2)} p2={vec(w, height / 2)} color={colors.hairline} strokeWidth={1} />
          {path ? <Path path={path} color={color} style="stroke" strokeWidth={2.5} /> : null}
          {buckets.map((b, i) => {
            const x = buckets.length === 1 ? w / 2 : (i / (buckets.length - 1)) * (w - 8) + 4;
            const y = height - 6 - (b.totalRequests / max) * (height - 16);
            return <Circle key={b.ts} cx={x} cy={y} r={2.5} color={color} />;
          })}
          <Line p1={vec(0, height - 0.5)} p2={vec(w, height - 0.5)} color={colors.hairline} strokeWidth={1} />
        </>
      </Canvas>
    </Animated.View>
  );
}

const CELL = 10;
const GAP = 3;
const STEP = CELL + GAP;

export function HeatmapGrid({
  daily, weekly, mode, onSelectDay, onSelectWeek, selectedDayTs, selectedWeekStart,
}: {
  daily: HeatmapDayData[];
  weekly: HeatmapWeekData[];
  mode: 'daily' | 'weekly' | 'cumulative';
  onSelectDay?: (d: HeatmapDayData | null) => void;
  onSelectWeek?: (w: HeatmapWeekData | null) => void;
  selectedDayTs?: number | null;
  selectedWeekStart?: number | null;
}) {
  const { colors } = useTheme();
  const t = useT();
  const scrollRef = useRef<any>(null);
  const heatSummaryDay = mode === 'weekly' ? null : daily[daily.length - 1] ?? null;
  const heatSummary = mode === 'weekly'
    ? `${t('heatmap_view_weekly')} ${weekly.length}`
    : heatSummaryDay ? `${t('heatmap_view_daily')} ${formatTokenCount(heatSummaryDay.tokens, 'en')}` : t('common_no_data');
  const [, setContainerW] = useState(340);

  const weeks = useMemo(() => {
    if (mode === 'weekly') return weekly.length;
    return Math.ceil(daily.length / 7);
  }, [mode, daily, weekly]);

  const cellAt = (x: number, y: number): { week: number; dow: number } | null => {
    const week = Math.floor(x / STEP);
    const dow = Math.floor(y / STEP);
    if (dow < 0 || dow > 6 || week < 0 || week >= weeks) return null;
    return { week, dow };
  };

  // Tap toggles the selected cell off; long-press scrub only ever selects.
  const handleTapDay = (d: HeatmapDayData) => onSelectDay?.(selectedDayTs === d.dayTs ? null : d);
  const handleTapWeek = (wk: HeatmapWeekData) => onSelectWeek?.(selectedWeekStart === wk.weekStartTs ? null : wk);
  const pick = (x: number, y: number, viaTap: boolean) => {
    const c = cellAt(x, y);
    if (!c) return;
    if (mode === 'weekly') {
      const wk = weekly[c.week];
      if (wk) { if (viaTap) handleTapWeek(wk); else onSelectWeek?.(wk); }
    } else {
      const d = daily[c.week * 7 + c.dow];
      if (d) { if (viaTap) handleTapDay(d); else onSelectDay?.(d); }
    }
  };

  const tap = Gesture.Tap().onEnd((e) => { 'worklet'; runOnJS(pick)(e.x, e.y, true); });
  const pan = Gesture.Pan()
    .activateAfterLongPress(300)
    .onUpdate((e) => { 'worklet'; runOnJS(pick)(e.x, e.y, false); })
    .onEnd((e) => { 'worklet'; runOnJS(pick)(e.x, e.y, false); });
  const gesture = Gesture.Simultaneous(tap, pan);

  const width = weeks * STEP + 4;
  const height = 7 * STEP + 2;

  return (
    <View accessibilityRole="summary" accessibilityLabel={heatSummary} onLayout={(e) => setContainerW(e.nativeEvent.layout.width)}>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
      >
        <GestureDetector gesture={gesture}>
          <Canvas style={{ width, height }}>
            <>
              {mode === 'weekly'
                ? weekly.map((wk, wi) => {
                    const x = wi * STEP;
                    const selected = selectedWeekStart === wk.weekStartTs;
                    return (
                      <Group key={wk.weekStartTs}>
                        {Array.from({ length: 7 }, (_, row) => {
                          const filled = row >= 7 - wk.barHeight;
                          const y = row * STEP;
                          return (
                            <RoundedRect
                              key={row}
                              rect={{ rect: Skia.XYWHRect(x, y, CELL, CELL), rx: 2.5, ry: 2.5 }}
                              color={filled ? colors.heat[wk.level] : colors.heat[0]}
                            />
                          );
                        })}
                        {selected ? <Rect x={x - 1.5} y={-1.5} width={CELL + 3} height={7 * STEP - GAP + 3} color={colors.ink} style="stroke" strokeWidth={1.5} /> : null}
                      </Group>
                    );
                  })
                : daily.map((d, i) => {
                    const wi = Math.floor(i / 7);
                    const dow = i % 7;
                    const x = wi * STEP;
                    const y = dow * STEP;
                    const selected = selectedDayTs === d.dayTs;
                    return (
                      <Group key={`${d.dayTs}-${i}`}>
                        <RoundedRect rect={{ rect: Skia.XYWHRect(x, y, CELL, CELL), rx: 2.5, ry: 2.5 }} color={colors.heat[d.level]} />
                        {selected ? <Rect x={x - 1.5} y={y - 1.5} width={CELL + 3} height={CELL + 3} color={colors.ink} style="stroke" strokeWidth={1.5} /> : null}
                      </Group>
                    );
                  })}
            </>
          </Canvas>
        </GestureDetector>
      </ScrollView>
      <View style={{ alignItems: 'flex-end', marginTop: 4 }}>
        <Text style={{ fontSize: 11, color: colors.faint }}>{t('heatmap_scroll_hint')}</Text>
      </View>
    </View>
  );
}

function MonthLabels({ items, formatMonth }: { items: { ts: number }[]; formatMonth?: (ts: number) => string }) {
  const { colors } = useTheme();
  const [w, setW] = useState(320);
  if (!formatMonth || items.length === 0) return null;
  const labels: { idx: number; text: string }[] = [];
  let lastMonth = -1;
  items.forEach((it, i) => {
    const m = new Date(it.ts).getUTCMonth();
    if (m !== lastMonth) { labels.push({ idx: i, text: formatMonth(it.ts) }); lastMonth = m; }
  });
  const slot = w / items.length;
  const spaced: typeof labels = [];
  for (const l of labels) {
    const prev = spaced[spaced.length - 1];
    if (!prev || l.idx * slot - prev.idx * slot >= 24) spaced.push(l);
  }
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ position: 'relative', height: 18, marginTop: 6 }}>
      {spaced.map((l, i) => (
        <Text
          key={i}
          style={{
            position: 'absolute', fontSize: 11, color: colors.faint, fontVariant: ['tabular-nums'] as any,
            left: Math.max(0, Math.min(w - 28, l.idx * slot - 8)),
          }}
        >{l.text}</Text>
      ))}
    </View>
  );
}

export function WeeklyBars({
  weeks, height = 150, selectedWeekStart, onSelectWeek, formatValue, formatMonth,
}: {
  weeks: HeatmapWeekData[];
  height?: number;
  selectedWeekStart?: number | null;
  onSelectWeek?: (w: HeatmapWeekData) => void;
  formatValue: (v: number) => string;
  formatMonth?: (ts: number) => string;
}) {
  const { colors } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const max = Math.max(1, ...weeks.map((w) => w.tokens));
  const peak = weeks.reduce((bi, w, i, arr) => (w.tokens > arr[bi].tokens ? i : bi), 0);
  if (weeks.length === 0) return null;
  return (
    <Animated.View entering={FadeIn.duration(reducedMotion ? 0 : 280)}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height, borderBottomWidth: 1, borderBottomColor: colors.hairline }}>
        {weeks.map((wk, i) => {
          const pct = Math.max(2, (wk.tokens / max) * 100);
          const selected = selectedWeekStart === wk.weekStartTs;
          const emphasized = selected || i === peak;
          return (
            <Pressable
              key={wk.weekStartTs}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={formatValue(wk.tokens)}
              onPress={() => onSelectWeek?.(wk)}
              style={{ flex: 1, height: '100%', justifyContent: 'flex-end', paddingHorizontal: 1 }}
            >
              <View
                style={{
                  height: `${pct}%`, borderTopLeftRadius: 3, borderTopRightRadius: 3,
                  backgroundColor: emphasized ? colors.chartSeq[0] : colors.chartSeq[1],
                  opacity: selected ? 1 : emphasized ? 0.92 : 0.75,
                  borderWidth: selected ? 1.5 : 0, borderColor: colors.ink,
                }}
              />
            </Pressable>
          );
        })}
      </View>
      <MonthLabels items={weeks.map((w) => ({ ts: w.weekStartTs }))} formatMonth={formatMonth} />
    </Animated.View>
  );
}

export function CumulativeArea({
  data, height = 150, selectedDayTs, onSelectDay, formatMonth,
}: {
  data: HeatmapDayData[];
  height?: number;
  selectedDayTs?: number | null;
  onSelectDay?: (d: HeatmapDayData | null) => void;
  formatMonth?: (ts: number) => string;
}) {
  const { colors } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const t = useT();
  const [w, setW] = useState(320);
  const lastIdx = useSharedValue(-1);
  const max = useMemo(() => Math.max(1, ...data.map((d) => d.tokens)), [data]);

  const handleTapDay = (d: HeatmapDayData) => {
    lastIdx.value = -1;
    onSelectDay?.(selectedDayTs === d.dayTs ? null : d);
  };
  const pickWorklet = (x: number, viaTap: boolean) => {
    'worklet';
    if (!onSelectDay || data.length === 0) return;
    const idx = Math.min(data.length - 1, Math.max(0, Math.round((x / Math.max(1, w)) * (data.length - 1))));
    if (viaTap) {
      runOnJS(handleTapDay)(data[idx]);
    } else if (idx !== lastIdx.value) {
      lastIdx.value = idx;
      runOnJS(onSelectDay)(data[idx]);
    }
  };
  const tap = Gesture.Tap().onEnd((e) => { 'worklet'; pickWorklet(e.x, true); });
  const pan = Gesture.Pan()
    .activateAfterLongPress(300)
    .onUpdate((e) => { 'worklet'; pickWorklet(e.x, false); });
  const gesture = Gesture.Simultaneous(tap, pan);

  const linePath = useMemo(() => {
    if (data.length === 0 || w === 0) return null;
    const b = Skia.PathBuilder.Make();
    data.forEach((d, i) => {
      const x = data.length === 1 ? w / 2 : (i / (data.length - 1)) * (w - 8) + 4;
      const y = height - 6 - (d.tokens / max) * (height - 16);
      if (i === 0) b.moveTo(x, y); else b.lineTo(x, y);
    });
    return b.build();
  }, [data, w, max, height]);

  const areaPath = useMemo(() => {
    if (!linePath) return null;
    const p = Skia.PathBuilder.Make();
    p.addPath(linePath);
    p.lineTo(w - 4, height);
    p.lineTo(4, height);
    p.close();
    return p.build();
  }, [linePath, w, height]);

  if (data.length === 0) return null;
  const selIdx = selectedDayTs != null ? data.findIndex((d) => d.dayTs === selectedDayTs) : -1;
  const ptAt = (i: number) => ({
    x: data.length === 1 ? w / 2 : (i / (data.length - 1)) * (w - 8) + 4,
    y: height - 6 - (data[i].tokens / max) * (height - 16),
  });
  const lastPt = ptAt(data.length - 1);

  return (
    <Animated.View entering={FadeIn.duration(reducedMotion ? 0 : 280)} accessibilityRole="summary" accessibilityLabel={`${t('heatmap_view_cumulative')} ${formatTokenCount(max, 'en')}`} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      <GestureDetector gesture={gesture}>
        <Canvas style={{ width: '100%', height }}>
          <>
            <Line p1={vec(0, 10)} p2={vec(w, 10)} color={colors.hairline} strokeWidth={1} />
            <Line p1={vec(0, height / 2)} p2={vec(w, height / 2)} color={colors.hairline} strokeWidth={1} />
            {areaPath ? <Path path={areaPath} color={colors.accent} opacity={0.14} /> : null}
            {linePath ? <Path path={linePath} color={colors.accent} style="stroke" strokeWidth={2.5} /> : null}
            <Circle cx={lastPt.x} cy={lastPt.y} r={3.5} color={colors.accent} />
            {selIdx >= 0 ? (() => { const p = ptAt(selIdx); return <Circle cx={p.x} cy={p.y} r={4.5} color={colors.ink} style="stroke" strokeWidth={1.5} />; })() : null}
            <Line p1={vec(0, height - 0.5)} p2={vec(w, height - 0.5)} color={colors.hairline} strokeWidth={1} />
          </>
        </Canvas>
      </GestureDetector>
      <MonthLabels items={data.map((d) => ({ ts: d.dayTs }))} formatMonth={formatMonth} />
    </Animated.View>
  );
}

export function SelectedReadout({ text }: { text: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, marginTop: 12 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
      <Text style={{ fontSize: 13.5, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] as any }}>{text}</Text>
      <Text style={{ marginLeft: 'auto', fontSize: 11, color: colors.muted }}>{formatTokenCount(0, 'zh')}</Text>
    </View>
  );
}
