import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Pressable, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { Search } from 'lucide-react-native';
import { useTheme } from './theme';
import { Btn, haptic } from './components';
import { useT } from '../data/hooks';
import {
  appliedToDraft, clearDraftSelection, draftToApplied, filterModels,
  selectAllDraft, sheetBottomPadding, sheetMaxHeight, toggleDraftSelection,
} from '../domain/modelSelection';

/**
 * Shared multi-select bottom sheet for usage models (1.0.4).
 *
 * Semantics: an empty selection means "all models". The sheet edits a
 * draft only — tapping a row just flips its checkbox, Apply commits the
 * draft and closes, and dismissing (backdrop tap, Android back via
 * onRequestClose, or dragging the handle down) cancels without touching
 * the applied selection. The "All models" row is its own toggle, distinct
 * from the per-model checkboxes. The sheet respects the system navigation
 * inset (gesture bar / 3-button bar) at the bottom and never grows taller
 * than the window minus the top/bottom safe areas.
 */
export function ModelPicker({
  visible, models, selected, onApply, onClose,
}: {
  visible: boolean;
  models: readonly string[];
  /** Applied selection; empty array means all models. */
  selected: readonly string[];
  onApply: (next: string[]) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [draft, setDraft] = useState<string[]>([]);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!visible) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: seed the draft each time the sheet opens
    setDraft(models.length > 0 ? appliedToDraft(selected).filter((m) => models.includes(m)) : appliedToDraft(selected));
    setQuery('');
    // selected/models captured at open time on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const filtered = useMemo(() => filterModels(models, query), [models, query]);
  const isAll = draft.length === 0;

  const dragDown = Gesture.Pan()
    .onEnd((e) => {
      if (e.translationY > 70) runOnJS(onClose)();
    });

  const toggle = (m: string) => {
    haptic('light');
    setDraft((prev) => toggleDraftSelection(prev, m));
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('model_picker_drag_hint')}
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' }}
        onPress={onClose}
      >
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
        <View
          style={{
            backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24,
            paddingHorizontal: 18, paddingTop: 6, paddingBottom: sheetBottomPadding(insets.bottom),
            maxHeight: sheetMaxHeight(windowHeight, insets.top, insets.bottom),
          }}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <GestureDetector gesture={dragDown}>
            <View style={{ alignItems: 'center', paddingVertical: 8, minHeight: 28 }} accessibilityLabel={t('model_picker_drag_hint')}>
              <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.hairline }} />
            </View>
          </GestureDetector>

          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 2 }}>
            <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: colors.ink }} numberOfLines={1}>{t('model_picker_title')}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('model_picker_select_all')}
              onPress={() => { haptic('light'); setDraft(selectAllDraft(models)); }}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
            >
              <Text style={{ color: colors.primaryDeep, fontSize: 13, fontWeight: '600' }}>{t('model_picker_select_all')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('model_picker_clear')}
              onPress={() => { haptic('light'); setDraft(clearDraftSelection()); }}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
            >
              <Text style={{ color: colors.primaryDeep, fontSize: 13, fontWeight: '600' }}>{t('model_picker_clear')}</Text>
            </Pressable>
          </View>

          <Text style={{ fontSize: 12, color: colors.muted, marginBottom: 10 }} numberOfLines={1}>
            {isAll ? t('model_picker_all_count', models.length) : t('model_picker_selected_count', draft.length)}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.hairline, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, backgroundColor: colors.surface2, marginBottom: 8 }}>
            <Search size={16} color={colors.muted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('model_picker_search_placeholder')}
              placeholderTextColor={colors.faint}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel={t('model_picker_search_placeholder')}
              style={{ flex: 1, color: colors.ink, fontSize: 14, paddingVertical: 10 }}
            />
          </View>

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: isAll }}
            accessibilityLabel={t('common_all_models')}
            onPress={() => { haptic('light'); setDraft(clearDraftSelection()); }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.hairline }}
          >
            <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
              {isAll ? <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: colors.primary }} /> : null}
            </View>
            <Text style={{ flex: 1, flexShrink: 1, color: isAll ? colors.primaryDeep : colors.ink, fontSize: 14, fontWeight: isAll ? '700' : '400' }} numberOfLines={1} ellipsizeMode="middle">
              {t('common_all_models')}
            </Text>
            {isAll ? <Text style={{ color: colors.primaryDeep, fontSize: 13, fontWeight: '700' }}>✓</Text> : null}
          </Pressable>

          {models.length === 0 ? (
            <Text style={{ color: colors.muted, fontSize: 13, paddingVertical: 20, textAlign: 'center' }}>{t('model_picker_no_models')}</Text>
          ) : filtered.length === 0 ? (
            <Text style={{ color: colors.muted, fontSize: 13, paddingVertical: 20, textAlign: 'center' }}>{t('model_picker_no_results')}</Text>
          ) : (
            <FlatList
              data={filtered}
              keyExtractor={(m) => m}
              keyboardShouldPersistTaps="handled"
              style={{ flexShrink: 1 }}
              renderItem={({ item: m }) => {
                const checked = draft.includes(m);
                return (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    accessibilityLabel={m}
                    onPress={() => toggle(m)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 10 }}
                  >
                    <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: checked ? colors.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                      {checked ? <Text style={{ color: colors.onPrimary, fontSize: 13, fontWeight: '700' }}>✓</Text> : null}
                    </View>
                    <Text style={{ flex: 1, flexShrink: 1, color: colors.ink, fontSize: 14 }} numberOfLines={1} ellipsizeMode="middle">{m}</Text>
                  </Pressable>
                );
              }}
            />
          )}

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
            <Btn
              title={t('model_picker_reset')}
              style={{ flex: 1 }}
              onPress={() => { haptic('light'); setDraft(clearDraftSelection()); setQuery(''); }}
            />
            <Btn
              title={t('model_picker_apply')}
              kind="primary"
              style={{ flex: 1 }}
              onPress={() => onApply(draftToApplied(draft))}
            />
          </View>
        </View>
        </KeyboardAvoidingView>
      </Pressable>
    </Modal>
  );
}
