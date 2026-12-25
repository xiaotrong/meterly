import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../ui/theme';
import { Card } from '../ui/components';
import { ScreenHeader } from '../ui/ScreenHeader';
import { useT } from '../data/hooks';

export default function TipsScreen() {
  const { colors } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScreenHeader title={t('title_tips')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 + insets.bottom }}>
        {Array.from({ length: 13 }, (_, i) => i + 1).map((n) => (
          <Card key={n}>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'baseline' }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: colors.primary }}>{n}</Text>
              <Text style={{ flex: 1, fontSize: 14.5, fontWeight: '600', color: colors.ink }}>{t(`tip_${n}_title`)}</Text>
            </View>
            <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19, marginTop: 6 }}>{t(`tip_${n}_detail`)}</Text>
          </Card>
        ))}
      </ScrollView>
    </View>
  );
}
