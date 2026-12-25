import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Switch, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { Bug, Check, Eye, EyeOff, Globe, Lightbulb, Moon, RefreshCw } from 'lucide-react-native';
import { useTheme } from '../../ui/theme';
import { Card, ListRow } from '../../ui/components';
import { SERVICE_META, ServiceIcon } from '../../ui/serviceMeta';
import { useAppStore } from '../../data/store';
import { useCredentialStates, useResolvedLocale, useT } from '../../data/hooks';
import { SERVICE_IDS, type ServiceId } from '../../domain/types';
import { registerBackgroundSync } from '../../data/background';
import { haptic } from '../../ui/components';
import { sheetBottomPadding, sheetMaxHeight } from '../../domain/modelSelection';

export default function SettingsScreen() {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const prefs = useAppStore((s) => s.prefs);
  const setPref = useAppStore((s) => s.setPref);
  const statesQ = useCredentialStates();
  const locale = useResolvedLocale();
  const [langOpen, setLangOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);

  const stateText = (svc: ServiceId) => {
    const st = statesQ.data?.[svc]?.state;
    return st === 'ok' ? t('status_ok_valid') : st === 'warning' ? t('status_relogin') : st === 'expired' ? t('status_expired_reconfigure') : t('status_not_configured_add');
  };

  const langLabel = prefs.locale === 'system' ? t('app_locale_follow_system') : prefs.locale === 'zh-Hans' ? t('app_locale_zh') : prefs.locale === 'zh-Hant' ? t('app_locale_zh_hant') : t('app_locale_en');
  const themeLabel = prefs.theme === 'system' ? t('app_locale_follow_system') : prefs.theme === 'light' ? t('theme_light') : t('theme_dark');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={{ paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8 }}>
        <Text style={{ fontSize: 21, fontWeight: '700', color: colors.ink }}>{t('title_settings')}</Text>
        <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4, lineHeight: 17 }}>{t('settings_hide_hint')}</Text>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 140 + insets.bottom }}>
        <Card>
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 4 }}>{t('title_credentials')}</Text>
          {SERVICE_IDS.map((svc) => {
            const hidden = prefs.hidden.includes(svc);
            return (
              <View key={svc} style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <ListRow
                    iconNode={<ServiceIcon service={svc} size={38} />}
                    title={SERVICE_META[svc].name}
                    subtitle={`${stateText(svc)}${hidden ? ` · ${t('status_hidden')}` : ''}`}
                    showChevron
                    onPress={() => router.push(`/credential/${svc}` as any)}
                  />
                </View>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel={hidden ? t('action_show_provider') : t('action_hide_provider')}
                  accessibilityState={{ checked: !hidden }}
                  hitSlop={8}
                  onPress={() => {
                    const next = hidden ? prefs.hidden.filter((s) => s !== svc) : [...prefs.hidden, svc];
                    setPref('hidden', next);
                    haptic('light');
                  }}
                  style={{ padding: 10, marginLeft: 2 }}
                >
                  {hidden ? <EyeOff size={20} color={colors.faint} /> : <Eye size={20} color={colors.primary} />}
                </Pressable>
              </View>
            );
          })}
        </Card>

        <Card>
          <ListRow
            iconNode={<Globe size={20} color={colors.primary} />}
            title={t('title_language')}
            subtitle={langLabel}
            onPress={() => setLangOpen(true)}
          />
          <ListRow
            iconNode={<Moon size={20} color={colors.primary} />}
            title={t('theme') === 'theme' ? '外观' : t('theme')}
            subtitle={themeLabel}
            showChevron
            onPress={() => setThemeOpen(true)}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
            <RefreshCw size={20} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.ink }}>{t('settings_background_sync_title')}</Text>
              <Text style={{ fontSize: 11.5, color: colors.muted, marginTop: 2, lineHeight: 16 }}>{t('background_sync_desc')}</Text>
            </View>
            <Switch
              accessibilityLabel={t('settings_background_sync_title')}
              value={prefs.backgroundSyncEnabled}
              onValueChange={(v) => { setPref('backgroundSyncEnabled', v); void registerBackgroundSync(v); haptic('light'); }}
              trackColor={{ false: colors.track, true: colors.primary }}
              thumbColor={colors.surface2}
            />
          </View>
        </Card>

        <Card>
          <ListRow
            iconNode={<Lightbulb size={20} color={colors.primary} />}
            title={t('onboarding_title')}
            subtitle={t('dashboard_subtitle')}
            onPress={() => router.push('/onboarding' as any)}
          />
          <ListRow
            iconNode={<Lightbulb size={20} color={colors.primary} />}
            title={t('title_tips')}
            subtitle={t('tips_view_all', 13)}
            onPress={() => router.push('/tips' as any)}
          />
          <ListRow
            iconNode={<Bug size={20} color={colors.primary} />}
            title={t('title_debug_log')}
            subtitle={t('debug_log_desc')}
            onPress={() => router.push('/debug-log' as any)}
          />
        </Card>

        <Card>
          <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.ink, marginBottom: 8 }}>{t('title_about')}</Text>
          <Text style={{ fontSize: 13, color: colors.muted, lineHeight: 19 }}>{t('about_description')}</Text>
          <Text style={{ fontSize: 11.5, color: colors.faint, marginTop: 10, lineHeight: 17 }}>
            Meterly {Constants.expoConfig?.version ?? '1.0.5'} · MIT License © Rainy{'\n'}
            {locale === 'en' ? 'Original project: Rainytoken by CATMIAOZHI. Data and credentials stay on this device.' : '原项目 Rainytoken（CATMIAOZHI）· 数据与凭据仅保存在本机。'}
          </Text>
        </Card>
      </ScrollView>

      <ChoiceSheet
        visible={langOpen}
        title={t('dialog_language_title')}
        onClose={() => setLangOpen(false)}
        options={[
          { value: 'system', label: t('app_locale_follow_system'), selected: prefs.locale === 'system' },
          { value: 'zh-Hans', label: t('app_locale_zh'), selected: prefs.locale === 'zh-Hans' },
          { value: 'zh-Hant', label: t('app_locale_zh_hant'), selected: prefs.locale === 'zh-Hant' },
          { value: 'en', label: t('app_locale_en'), selected: prefs.locale === 'en' },
        ]}
        onSelect={(v) => { setPref('locale', v as any); setLangOpen(false); }}
      />
      <ChoiceSheet
        visible={themeOpen}
        title={t('theme') === 'theme' ? '外观' : t('theme')}
        onClose={() => setThemeOpen(false)}
        options={[
          { value: 'system', label: t('app_locale_follow_system'), selected: prefs.theme === 'system' },
          { value: 'light', label: t('theme_light'), selected: prefs.theme === 'light' },
          { value: 'dark', label: t('theme_dark'), selected: prefs.theme === 'dark' },
        ]}
        onSelect={(v) => { setPref('theme', v as any); setThemeOpen(false); }}
      />
    </View>
  );
}

function ChoiceSheet({
  visible, title, options, onClose, onSelect,
}: {
  visible: boolean; title: string;
  options: { value: string; label: string; selected: boolean }[];
  onClose: () => void; onSelect: (v: string) => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' }} onPress={onClose}>
        <View style={{ backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 18, paddingBottom: sheetBottomPadding(insets.bottom), maxHeight: sheetMaxHeight(windowHeight, insets.top, insets.bottom) }} onTouchEnd={(e) => e.stopPropagation()}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink, marginBottom: 8 }} numberOfLines={1}>{title}</Text>
          <ScrollView keyboardShouldPersistTaps="handled">
          {options.map((o) => (
            <Pressable key={o.value} accessibilityRole="button" accessibilityState={{ selected: o.selected }} onPress={() => onSelect(o.value)} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: colors.hairline }}>
              <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, flexShrink: 1, fontSize: 14.5, color: colors.ink }}>{o.label}</Text>
              {o.selected ? <Check size={18} color={colors.primary} /> : null}
            </Pressable>
          ))}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}
