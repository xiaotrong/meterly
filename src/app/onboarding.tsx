import React from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ChartBar, Gauge, Shield } from 'lucide-react-native';
import { useTheme } from '../ui/theme';
import { Btn, Card } from '../ui/components';
import { useT } from '../data/hooks';
import { useAppStore } from '../data/store';

export default function OnboardingScreen() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const setPref = useAppStore((st) => st.setPref);

  const rows = [
    { icon: Gauge, title: t('dashboard_subtitle'), body: `${t('window_5h_short')} · ${t('window_weekly')} · ${t('window_monthly')}` },
    { icon: Shield, title: t('credential_status_title'), body: t('dashboard_footer_privacy') },
    { icon: ChartBar, title: t('title_usage_detail'), body: t('heatmap_title') },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 36, paddingBottom: 60 + insets.bottom }}>
        <View style={{ alignItems: 'center' }}>
          <Image source={require('../../assets/icon.png')} style={{ width: 96, height: 96, borderRadius: 24 }} />
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 26, fontWeight: '700', color: colors.ink, marginTop: 20 }}>Meterly</Text>
          <Text style={{ fontSize: 13.5, color: colors.muted, textAlign: 'center', lineHeight: 20, marginTop: 8 }}>
            DeepSeek · OpenCode Go · CommandCode · Codex · Claude · Ollama{'\n'}{t('dashboard_subtitle')}
          </Text>
        </View>

        <View style={{ marginTop: 30, gap: 12 }}>
          {rows.map((r) => (
            <Card key={r.title} style={{ marginBottom: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <r.icon size={20} color={colors.primary} />
                <Text style={{ fontSize: 14, fontWeight: '600', color: colors.ink }}>{r.title}</Text>
                <Text style={{ marginLeft: 'auto', fontSize: 12, color: colors.muted, textAlign: 'right', flexShrink: 1 }}>{r.body}</Text>
              </View>
            </Card>
          ))}
        </View>

        <View style={{ marginTop: 28, gap: 10 }}>
          <Btn title={t('common_configure')} kind="primary" onPress={() => { setPref('onboardedSeen', true); router.push('/credential/deepseek' as any); }} />
          <Btn title={t('tab_dashboard')} onPress={() => { setPref('onboardedSeen', true); router.replace('/(tabs)' as any); }} />
        </View>
        <Text style={{ fontSize: 11.5, color: colors.faint, textAlign: 'center', marginTop: 14 }}>
          {t('dashboard_footer_privacy')}
        </Text>
      </ScrollView>
    </View>
  );
}
