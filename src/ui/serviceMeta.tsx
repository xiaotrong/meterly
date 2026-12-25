import React from 'react';
import { Image, Text, View } from 'react-native';
import type { ServiceId } from '../domain/types';
import { useTheme } from './theme';

// Service logo assets: copied from original Rainytoken repo (MIT, © Rainy) drawable-nodpi.
// DeepSeek / OpenCode Go / Claude / Codex / Ollama PNGs; CommandCode has no upstream logo asset, uses letter tile.
const LOGOS: Partial<Record<ServiceId, any>> = {
  opencode_go: require('../../assets/services/ic_opencode_go_logo_widget.png'),
  deepseek: require('../../assets/services/ic_deepseek_logo.png'),
  codex: require('../../assets/services/ic_codex_logo_widget.png'),
  claude: require('../../assets/services/ic_claude_logo_widget.png'),
  ollama: require('../../assets/services/ic_ollama_logo.png'),
};

export interface ServiceMetaEntry {
  name: string;
  letters: string;
  descKey: string;
  titleKey: string;
  hintKey: string;
  /** External login/dashboard URL for the credential screen (undefined = no web login button). */
  loginUrl?: string;
  /** i18n key for the login button label — always this service's own label, never another service's. */
  loginLabelKey?: string;
}

/** Single source of truth for service i18n keys — never concatenate key strings at call sites. */
export const SERVICE_META: Record<ServiceId, ServiceMetaEntry> = {
  opencode_go: { name: 'OpenCode Go', letters: 'OC', descKey: 'service_desc_opencode_go', titleKey: 'credential_title_opencode_go', hintKey: 'credential_hint_opencode_go', loginUrl: 'https://opencode.ai/auth', loginLabelKey: 'action_open_opencode_dashboard' },
  commandcode: { name: 'CommandCode', letters: 'CC', descKey: 'service_desc_commandcode_go', titleKey: 'credential_title_ccgo', hintKey: 'credential_hint_ccgo', loginUrl: 'https://commandcode.ai/', loginLabelKey: 'action_open_login_entry' },
  deepseek: { name: 'DeepSeek', letters: 'D', descKey: 'service_desc_deepseek', titleKey: 'api_key_form_title', hintKey: 'api_key_form_hint' },
  codex: { name: 'Codex / ChatGPT', letters: 'Cx', descKey: 'service_desc_codex', titleKey: 'credential_title_codex', hintKey: 'credential_hint_codex' },
  claude: { name: 'Claude Code', letters: 'Cl', descKey: 'service_desc_claude', titleKey: 'credential_title_claude', hintKey: 'credential_hint_claude' },
  ollama: { name: 'Ollama', letters: 'Ol', descKey: 'service_desc_ollama', titleKey: 'credential_title_ollama', hintKey: 'credential_hint_ollama', loginUrl: 'https://ollama.com/settings', loginLabelKey: 'action_open_ollama_settings' },
};

export function ServiceIcon({ service, size = 42 }: { service: ServiceId; size?: number }) {
  const { colors } = useTheme();
  const src = LOGOS[service];
  const svcColor = colors.service[service] ?? colors.primaryDeep;
  return (
    <View
      accessibilityElementsHidden
      style={{
        width: size, height: size, borderRadius: Math.round(size * 0.29), backgroundColor: `${svcColor}1F`,
        borderWidth: 1, borderColor: `${svcColor}59`, alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden',
      }}
    >
      {src ? (
        <Image source={src} style={{ width: size * 0.72, height: size * 0.72 }} resizeMode="contain" />
      ) : (
        <Text style={{ fontSize: Math.round(size * 0.36), fontWeight: '700', color: svcColor }}>{SERVICE_META[service].letters}</Text>
      )}
    </View>
  );
}

export function ServiceLetters({ service }: { service: ServiceId }) {
  const { colors } = useTheme();
  return <Text style={{ fontSize: 14, fontWeight: '700', color: colors.service[service] ?? colors.primaryDeep }}>{SERVICE_META[service].letters}</Text>;
}
