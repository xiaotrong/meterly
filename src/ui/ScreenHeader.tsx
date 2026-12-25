import React from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { useTheme } from './theme';
import { IconBtn } from './components';
import { useT } from '../data/hooks';

export function ScreenHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: React.ReactNode }) {
  const { colors } = useTheme();
  const router = useRouter();
  const t = useT();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 }}>
      <IconBtn label={t('action_back')} onPress={() => router.back()}>
        <ChevronLeft size={22} color={colors.primaryDeep} strokeWidth={2.2} />
      </IconBtn>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 19, fontWeight: '700', color: colors.ink }} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={{ fontSize: 11.5, color: colors.muted, marginTop: 1 }} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}
