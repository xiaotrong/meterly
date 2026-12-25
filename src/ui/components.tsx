import React from 'react';
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { usePrefersReducedMotion, useTheme, cardShadow, radius } from './theme';
import { useT } from '../data/hooks';

export function haptic(kind: 'light' | 'medium' | 'success' | 'warning' | 'error') {
  try {
    if (kind === 'light') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    else if (kind === 'medium') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    else if (kind === 'success') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    else if (kind === 'warning') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    else void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } catch {
    // no haptics on this device
  }
}

export function Card({ children, style, entering, delay }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; entering?: boolean; delay?: number }) {
  const { colors, scheme } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const inner = (
    <View style={[{ backgroundColor: colors.surface, borderColor: colors.hairline, borderWidth: 1, borderRadius: radius.lg, padding: 16 }, cardShadow(scheme === 'dark'), style]}>
      {children}
    </View>
  );
  if (!entering) return <View style={{ marginBottom: 12 }}>{inner}</View>;
  return (
    <Animated.View entering={FadeInDown.duration(reducedMotion ? 0 : 300).delay(reducedMotion ? 0 : (delay ?? 0))} style={{ marginBottom: 12 }}>
      {inner}
    </Animated.View>
  );
}

type BtnKind = 'primary' | 'ghost' | 'danger';
export function Btn({
  title, onPress, kind = 'ghost', style, disabled, loading, icon,
}: {
  title: string; onPress?: () => void; kind?: BtnKind; style?: StyleProp<ViewStyle>; disabled?: boolean; loading?: boolean; icon?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const bg = kind === 'primary' ? colors.primary : kind === 'danger' ? colors.track : colors.surface;
  const fg = kind === 'primary' ? colors.onPrimary : kind === 'danger' ? colors.err : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!loading }}
      disabled={disabled || loading}
      onPress={() => { haptic('light'); onPress?.(); }}
      style={({ pressed }) => [
        {
          height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8,
          backgroundColor: bg, borderWidth: kind === 'primary' ? 0 : 1, borderColor: colors.hairline,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1, transform: [{ scale: pressed && !disabled ? 0.97 : 1 }], paddingHorizontal: 14,
        },
        style as any,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} size="small" /> : icon}
      <Text style={{ color: fg, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

export function IconBtn({ onPress, children, label }: { onPress?: () => void; children: React.ReactNode; label?: string }) {
  const { colors, scheme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => { haptic('light'); onPress?.(); }}
      style={({ pressed }) => [
        {
          width: 44, height: 44, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline,
          alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1, transform: [{ scale: pressed ? 0.94 : 1 }],
        },
        cardShadow(scheme === 'dark'),
      ]}
    >
      {children}
    </Pressable>
  );
}

export function Chip({ text, tone = 'ok' }: { text: string; tone?: 'ok' | 'warn' | 'err' | 'muted' }) {
  const { colors } = useTheme();
  const color = tone === 'ok' ? colors.ok : tone === 'warn' ? colors.warn : tone === 'err' ? colors.err : colors.muted;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.track, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ color, fontSize: 11, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

export function WindowBar({ label, pct, valueText, resetText, color }: { label: string; pct: number | null; valueText?: string; resetText?: string; color?: string }) {
  const { colors } = useTheme();
  const shown = pct === null ? '—' : valueText ?? `${Math.round(pct)}%`;
  return (
    <View style={styles.winRow}>
      <Text style={[styles.winLabel, { color: colors.muted }]} numberOfLines={1}>{label}</Text>
      <View style={[styles.bar, { backgroundColor: colors.track }]}>
        <View style={{ width: `${pct === null ? 0 : Math.min(100, Math.max(0, pct))}%`, height: '100%', borderRadius: 99, backgroundColor: color ?? colors.primary }} />
      </View>
      <Text style={[styles.winVal, { color: colors.ink }]}>{shown}</Text>
      {resetText ? <Text style={[styles.winReset, { color: colors.muted }]} numberOfLines={1}>{resetText}</Text> : null}
    </View>
  );
}

export function Segmented<T extends string>({
  options, value, onChange,
}: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.hairline, borderRadius: 12, padding: 3, gap: 2 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => { haptic('light'); onChange(o.value); }}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingVertical: 8, borderRadius: 8, backgroundColor: on ? colors.surface : 'transparent' }}
          >
            <Text style={{ fontSize: 13, fontWeight: on ? '600' : '400', color: on ? colors.ink : colors.muted }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({
  label, value, onChangeText, placeholder, secure, multiline, keyboardType, hint,
}: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string;
  secure?: boolean; multiline?: boolean; keyboardType?: any; hint?: string;
}) {
  const { colors } = useTheme();
  const t = useT();
  const [show, setShow] = React.useState(false);
  return (
    <View style={{ marginBottom: 12 }}>
      <View style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 }}>
        <Text style={{ fontSize: 11, letterSpacing: 0.6, color: colors.muted, fontWeight: '600', marginBottom: 4 }}>{label}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput
            value={value}
            onChangeText={onChangeText}
            placeholder={placeholder}
            placeholderTextColor={colors.faint}
            secureTextEntry={secure && !show}
            multiline={multiline}
            keyboardType={keyboardType}
            autoCapitalize="none"
            autoCorrect={false}
            style={{ flex: 1, color: colors.ink, fontSize: 14.5, fontVariant: ['tabular-nums'] as any, minHeight: multiline ? 64 : 22, padding: 0 }}
          />
          {secure ? (
            <Pressable accessibilityLabel={show ? t('action_hide') : t('action_show')} onPress={() => setShow(!show)} hitSlop={10} style={{ padding: 6 }}>
              <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>{show ? t('action_hide') : t('action_show')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {hint ? <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 6 }}>{hint}</Text> : null}
    </View>
  );
}

export function ListRow({
  iconNode, title, subtitle, right, onPress, showChevron = true, danger,
}: {
  iconNode?: React.ReactNode; title: string; subtitle?: string; right?: React.ReactNode; onPress?: () => void; showChevron?: boolean; danger?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={subtitle ? `${title} ${subtitle}` : title} onPress={onPress} style={({ pressed }) => ({ opacity: pressed && onPress ? 0.7 : 1, transform: [{ scale: pressed && onPress ? 0.99 : 1 }] })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline }}>
        {iconNode}
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 14.5, fontWeight: '600', color: danger ? colors.err : colors.ink }} numberOfLines={1}>{title}</Text>
          {subtitle ? <Text style={{ fontSize: 11.5, color: colors.muted, marginTop: 1 }} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        {right}
        {showChevron && onPress ? <Text style={{ color: colors.faint, fontSize: 20 }}>›</Text> : null}
      </View>
    </Pressable>
  );
}

export function EmptyState({ title, body, actionTitle, onAction }: { title: string; body?: string; actionTitle?: string; onAction?: () => void }) {
  const { colors } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  return (
    <Animated.View entering={FadeInDown.duration(reducedMotion ? 0 : 300)} style={{ alignItems: 'center', paddingVertical: 36, paddingHorizontal: 24 }}>
      <Text style={{ fontSize: 17, fontWeight: '700', color: colors.ink, textAlign: 'center' }}>{title}</Text>
      {body ? <Text style={{ fontSize: 13, color: colors.muted, textAlign: 'center', lineHeight: 19, marginTop: 8 }}>{body}</Text> : null}
      {actionTitle && onAction ? (
        <View style={{ marginTop: 16, minWidth: 180 }}>
          <Btn title={actionTitle} kind="primary" onPress={onAction} />
        </View>
      ) : null}
    </Animated.View>
  );
}

export function Skeleton({ height = 16, width = '100%' as any, style }: { height?: number; width?: any; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return <View style={[{ height, width, borderRadius: 8, backgroundColor: colors.track, opacity: 0.7 }, style as any]} />;
}

export function Notice({ text, tone = 'warn' }: { text: string; tone?: 'warn' | 'err' | 'info' }) {
  const { colors } = useTheme();
  const color = tone === 'err' ? colors.err : tone === 'info' ? colors.info : colors.warn;
  return (
    <View style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, padding: 12, marginBottom: 12 }}>
      <Text style={{ color, fontSize: 12.5, lineHeight: 18 }}>{text}</Text>
    </View>
  );
}

export function BigNumber({ value, unit, label }: { value: string; unit?: string; label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap' }}>
      <Text style={{ fontSize: 34, fontWeight: '700', letterSpacing: -0.5, color: colors.ink, fontVariant: ['tabular-nums'] as any }}>{value}</Text>
      {unit ? <Text style={{ fontSize: 16, fontWeight: '600', color: colors.muted, marginLeft: 3 }}>{unit}</Text> : null}
      {label ? <Text style={{ fontSize: 12, color: colors.muted, marginLeft: 8 }}>{label}</Text> : null}
    </View>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return <Text style={{ fontSize: 15, fontWeight: '700', color: colors.ink, marginBottom: 10 }}>{children}</Text>;
}

const styles = StyleSheet.create({
  winRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  winLabel: { width: 64, fontSize: 12 },
  bar: { flex: 1, height: 6, borderRadius: 99, overflow: 'hidden' },
  winVal: { width: 44, textAlign: 'right', fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  winReset: { width: 104, textAlign: 'right', fontSize: 11, fontVariant: ['tabular-nums'] },
});
