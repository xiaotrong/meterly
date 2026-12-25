import React, { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Tabs, router } from 'expo-router';
import { BarChart3, Gauge, Settings } from 'lucide-react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { usePrefersReducedMotion, useTheme } from '../../ui/theme';
import { useT } from '../../data/hooks';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptic } from '../../ui/components';

function TabDot({ focused, color }: { focused: boolean; color: string }) {
  const reducedMotion = usePrefersReducedMotion();
  const scale = useSharedValue(focused ? 1 : 0);
  useEffect(() => {
    scale.value = reducedMotion ? (focused ? 1 : 0) : withSpring(focused ? 1 : 0, { damping: 18, stiffness: 320 });
  }, [focused, scale, reducedMotion]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }], opacity: scale.value }));
  return <Animated.View style={[{ width: 4, height: 4, borderRadius: 2, backgroundColor: color }, style]} />;
}

function FloatingTabBar({ state, descriptors }: any) {
  const { colors, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const t = useT();
  // 1.0.5: three tabs — activity merged into the Usage page block.
  const labels: Record<string, string> = {
    index: t('tab_dashboard'),
    usage: t('tab_usage'),
    settings: t('tab_settings'),
  };
  const icons: Record<string, any> = { index: Gauge, usage: BarChart3, settings: Settings };
  return (
    <View style={{ position: 'absolute', left: 12, right: 12, bottom: 10 + insets.bottom, flexDirection: 'row', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 20, paddingVertical: 8, shadowColor: '#000000', shadowOpacity: scheme === 'dark' ? 0.4 : 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}>
      {state.routes.map((route: any, index: number) => {
        const focused = state.index === index;
        const hrefs: Record<string, string> = { index: '/', usage: '/usage', settings: '/settings' };
        const onPress = () => {
          if (!focused) { haptic('light'); router.navigate((hrefs[route.name] ?? '/') as any); }
        };
        const Icon = icons[route.name] ?? Gauge;
        const color = focused ? colors.primary : colors.muted;
        return (
          <Pressable
            testID={`tab-${route.name}`}
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={labels[route.name]}
            onPress={onPress}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 2, minHeight: 44 }}
          >
            <Icon size={22} color={color} strokeWidth={focused ? 2.2 : 1.8} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 11, fontWeight: focused ? '600' : '400', color }}>{labels[route.name]}</Text>
            <TabDot focused={focused} color={colors.primary} />
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <FloatingTabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="usage" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
