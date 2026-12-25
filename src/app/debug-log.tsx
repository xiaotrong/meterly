import React, { useEffect, useState } from 'react';
import { Alert, FlatList, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { useTheme } from '../ui/theme';
import { Btn, EmptyState } from '../ui/components';
import { ScreenHeader } from '../ui/ScreenHeader';
import { useT } from '../data/hooks';
import { DebugLog, type LogEntry } from '../domain/redact';
import { haptic } from '../ui/components';

export default function DebugLogScreen() {
  const { colors } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const [entries, setEntries] = useState<LogEntry[]>([]);

  useEffect(() => {
    const refresh = () => setEntries(DebugLog.entries());
    refresh();
    const id = setInterval(refresh, 800);
    return () => clearInterval(id);
  }, []);

  const levelColor = (level: string) => (level === 'ERROR' ? colors.err : level === 'WARN' ? colors.warn : colors.muted);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScreenHeader
        title={t('title_debug_log')}
        right={
          entries.length > 0 ? (
            <Btn
              title={t('action_clear')}
              style={{ height: 38, paddingHorizontal: 12 }}
              onPress={() =>
                Alert.alert(t('action_clear'), t('debug_log_desc'), [
                  { text: t('action_cancel'), style: 'cancel' },
                  { text: t('action_clear'), style: 'destructive', onPress: () => { DebugLog.clear(); setEntries([]); haptic('warning'); } },
                ])
              }
            />
          ) : undefined
        }
      />
      <Text style={{ paddingHorizontal: 16, fontSize: 11.5, color: colors.muted, marginBottom: 10 }}>{t('debug_log_desc')} · {entries.length} / 200</Text>
      {entries.length === 0 ? (
        <EmptyState title={t('debug_log_empty')} />
      ) : (
        <FlatList
          data={entries}
          keyExtractor={(e, i) => `${e.timestamp}-${i}`}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 + insets.bottom }}
          renderItem={({ item }) => (
            <View style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 14, padding: 12, marginBottom: 8 }}>
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: levelColor(item.level) }}>{item.level}</Text>
                <Text style={{ fontSize: 11, color: colors.muted, fontWeight: '600' }}>{item.tag}</Text>
                <Text style={{ marginLeft: 'auto', fontSize: 10.5, color: colors.faint, fontVariant: ['tabular-nums'] as any }}>
                  {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: colors.ink, marginTop: 6, lineHeight: 17 }}>{item.message}</Text>
            </View>
          )}
        />
      )}
      {entries.length > 0 ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 24 }}>
          <Btn
            title={t('action_copy')}
            onPress={async () => {
              const text = entries.map((e) => `${new Date(e.timestamp).toISOString()} ${e.level}/${e.tag}: ${e.message}`).join('\n');
              await Clipboard.setStringAsync(text, { android: { isSensitive: true }, ios: { localOnly: true, expiresAt: new Date(Date.now() + 2 * 60000) } });
              haptic('success');
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
