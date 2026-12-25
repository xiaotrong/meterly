import React, { useEffect, useState } from 'react';
import { Alert, Linking, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { ExternalLink, Lock, Shield, Trash2 } from 'lucide-react-native';
import { useTheme } from '../../ui/theme';
import { Btn, Field, Notice, haptic } from '../../ui/components';
import { ScreenHeader } from '../../ui/ScreenHeader';
import { SERVICE_META, ServiceIcon } from '../../ui/serviceMeta';
import { useT } from '../../data/hooks';
import { credentialStore } from '../../data/local/secureCredentials';
import { cacheIdentityFingerprint, credentialFingerprint, ollamaCredentialFromInput } from '../../domain/credential';
import { maskSecret } from '../../domain/format';
import { removeCachedBalance, getCachedBalance, putCachedBalance } from '../../data/local/prefs';
import { refreshBalance } from '../../data/refresh';
import { parseClaudeCredentialsJson, parseCodexAuthJson } from '../../data/repositories';
import type { Credential, ServiceId } from '../../domain/types';
import { SERVICE_IDS } from '../../domain/types';
import { RepoError } from '../../domain/errors';
import { errorText } from '../../domain/errorText';
import { useQueryClient } from '@tanstack/react-query';


export default function CredentialEditScreen() {
  // Credential entry surface: block screenshots / screen recording (Android FLAG_SECURE).
  usePreventScreenCapture();
  const { type } = useLocalSearchParams<{ type: string }>();
  const svc: ServiceId = (SERVICE_IDS.includes(type as ServiceId) ? type : 'deepseek') as ServiceId;
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [apiKey, setApiKey] = useState('');
  const [cookieText, setCookieText] = useState('');
  const [authJson, setAuthJson] = useState('');
  const [claudeJson, setClaudeJson] = useState('');
  const [ccCookie, setCcCookie] = useState('');
  const [hasExisting, setHasExisting] = useState(false);
  const [existingCred, setExistingCred] = useState<Credential | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const cred = await credentialStore.get(svc);
      setHasExisting(!!cred);
      setExistingCred(cred);
    })();
  }, [svc]);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['credential-states'] });
    await queryClient.invalidateQueries({ queryKey: ['balances'] });
  };

  const buildCredential = (): Credential => {
    const existing = existingCred;
    const reuseApiKey = (): string => {
      const v = apiKey.trim();
      if (v) return v;
      if (existing?.kind === 'apiKey') return existing.key;
      if (existing?.kind === 'session') return (existing.apiKey ?? existing.token ?? '').trim();
      return '';
    };
    switch (svc) {
      case 'deepseek': {
        const key = reuseApiKey();
        if (!key) throw new Error(t('error_api_key_empty'));
        return { kind: 'apiKey', service: svc, key, lastVerifiedAt: 0 };
      }
      case 'opencode_go': {
        const key = reuseApiKey();
        if (!key) throw new Error(t('error_api_key_empty'));
        return { kind: 'session', service: svc, apiKey: key, lastVerifiedAt: 0 };
      }
      case 'commandcode': {
        const key = reuseApiKey();
        if (!key) throw new Error(t('error_api_key_empty'));
        const parsedCookies = parseCookieString(ccCookie);
        const cookies = parsedCookies.length > 0 ? parsedCookies : (existing?.kind === 'session' ? existing.cookies : undefined);
        return { kind: 'session', service: svc, token: key, cookies, lastVerifiedAt: 0 };
      }
      case 'codex': {
        if (!authJson.trim() && existing?.kind === 'codex') return existing;
        const parsed = parseCodexAuthJson(authJson);
        return { ...parsed, lastVerifiedAt: 0 };
      }
      case 'claude': {
        if (!claudeJson.trim() && existing?.kind === 'claude') return existing;
        const parsed = parseClaudeCredentialsJson(claudeJson);
        return { kind: 'claude', service: 'claude', ...parsed, accountId: '', lastVerifiedAt: 0 };
      }
      case 'ollama': {
        const cookie = cookieText.trim() || (existing?.kind === 'session' ? (existing.ollamaCookie ?? '') : '');
        if (!cookie) throw new Error(t('error_cookie_format'));
        const triggerKey = apiKey.trim() || (existing?.kind === 'session' ? (existing.apiKey ?? '') : '');
        return ollamaCredentialFromInput(cookie, triggerKey || undefined, 0);
      }
    }
  };

  const saveOnly = async () => {
    setError(null); setMessage(null); setBusy(true);
    try {
      const cred = buildCredential();
      const prev = await credentialStore.get(svc);
      if (cacheIdentityFingerprint(prev) !== cacheIdentityFingerprint(cred)) await removeCachedBalance(svc);
      await credentialStore.save(cred);
      setHasExisting(true);
      setExistingCred(cred);
      await invalidate();
      setMessage(t('msg_api_key_saved'));
      haptic('success');
    } catch (e: any) {
      setError(e instanceof RepoError ? errorText(t, e) : e?.message ?? t('common_unknown'));
      haptic('error');
    } finally {
      setBusy(false);
    }
  };

  const testAndSave = async () => {
    setError(null); setMessage(null); setBusy(true);
    try {
      const cred = buildCredential();
      const prev = await credentialStore.get(svc);
      const prevCache = await getCachedBalance(svc);
      const identityChanged = cacheIdentityFingerprint(prev) !== cacheIdentityFingerprint(cred);
      await credentialStore.saveDirect(cred);
      if (identityChanged) await removeCachedBalance(svc);
      try {
        await refreshBalance(svc);
      } catch (e) {
        // restoreIfCurrent semantics: only roll back when the stored credential is still the candidate we just wrote.
        const currentNow = await credentialStore.get(svc);
        const untouched = currentNow !== null && credentialFingerprint(currentNow) === credentialFingerprint(cred);
        if (untouched) {
          if (prev) {
            await credentialStore.saveDirect(prev);
            if (prevCache) await putCachedBalance(svc, prevCache.balance, prevCache.fetchedAt);
          } else {
            await credentialStore.remove(svc);
            await removeCachedBalance(svc);
          }
        } else {
          // Someone else changed the credential meanwhile; do not overwrite their value.
          setExistingCred(currentNow);
        }
        await invalidate();
        throw e;
      }
      setHasExisting(true);
      setExistingCred(cred);
      await invalidate();
      setMessage(t('msg_connect_success'));
      haptic('success');
    } catch (e: any) {
      setError(e instanceof RepoError ? errorText(t, e) : e?.message ?? t('common_unknown'));
      haptic('error');
    } finally {
      setBusy(false);
    }
  };

  const removeCredential = () => {
    Alert.alert(t('action_delete'), t('credential_delete_confirm'), [
      { text: t('action_cancel'), style: 'cancel' },
      {
        text: t('action_delete'), style: 'destructive',
        onPress: async () => {
          await credentialStore.remove(svc);
          await removeCachedBalance(svc);
          setHasExisting(false);
          setExistingCred(null);
          setApiKey(''); setCookieText(''); setAuthJson(''); setClaudeJson(''); setCcCookie('');
          await invalidate();
          haptic('warning');
          router.back();
        },
      },
    ]);
  };

  const openUrl = (url?: string) => { if (url) void Linking.openURL(url); };
  const copyUrl = async (url?: string) => { if (url) { await Clipboard.setStringAsync(url); haptic('success'); } };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScreenHeader
        title={SERVICE_META[svc].name}
        subtitle={t('title_credentials')}
        right={hasExisting ? (
          <View accessible accessibilityRole="button" onTouchEnd={removeCredential} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Trash2 size={20} color={colors.err} />
          </View>
        ) : undefined}
      />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 + insets.bottom }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <ServiceIcon service={svc} size={46} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.ink }}>{t(SERVICE_META[svc].titleKey)}</Text>
            <Text style={{ fontSize: 12, color: colors.muted, lineHeight: 17 }}>{t(SERVICE_META[svc].hintKey)}</Text>
          </View>
        </View>

        {hasExisting && existingCred ? (
          <Text style={{ fontSize: 12, color: colors.muted, marginBottom: 10, lineHeight: 17 }}>
            {t('credential_configured_hint')}
            {maskedPreview(existingCred) ? ` · ${maskedPreview(existingCred)}` : ''}
          </Text>
        ) : null}
        {error ? <Notice text={error} tone="err" /> : null}
        {message ? <Notice text={message} tone="info" /> : null}

        {svc === 'deepseek' || svc === 'opencode_go' ? (
          <Field label={t('field_api_key')} value={apiKey} onChangeText={setApiKey} placeholder={svc === 'opencode_go' ? 'oc_sk_…' : 'sk-…'} secure hint={svc === 'opencode_go' ? t('credential_hint_opencode_go') : t('api_key_form_hint')} />
        ) : null}

        {svc === 'commandcode' ? (
          <>
            <Field label={`${t('field_api_key')} · API Key`} value={apiKey} onChangeText={setApiKey} placeholder={t('placeholder_api_key_from_settings')} secure />
            <Field label={t('field_session_cookie_optional')} value={ccCookie} onChangeText={setCcCookie} placeholder={t('placeholder_session_cookie')} multiline secure hint={t('credential_hint_ccgo')} />
          </>
        ) : null}

        {svc === 'codex' ? (
          <>
            <Btn title={t('action_oauth_login')} kind="primary" icon={<ExternalLink size={16} color={colors.onPrimary} />} onPress={() => router.push('/codex-oauth' as any)} style={{ marginBottom: 14 }} />
            <Text style={{ fontSize: 12, color: colors.muted, textAlign: 'center', marginBottom: 12 }}>{t('or_manual_import')}</Text>
            <Field label={t('field_auth_json')} value={authJson} onChangeText={setAuthJson} placeholder={t('placeholder_auth_json')} multiline secure />
            <Btn title={t('action_how_get_auth_json')} onPress={() => Alert.alert(t('help_codex_title'), [t('help_codex_1'), t('help_codex_2'), t('help_codex_3'), t('help_codex_4')].join('\n'))} style={{ marginBottom: 12 }} />
          </>
        ) : null}

        {svc === 'claude' ? (
          <>
            <Field label={t('field_claude_credentials_json')} value={claudeJson} onChangeText={setClaudeJson} placeholder={t('placeholder_claude_credentials')} multiline secure />
            <Btn title={t('action_how_get_claude_credentials')} onPress={() => Alert.alert(t('help_claude_title'), [t('help_claude_1'), t('help_claude_2'), t('help_claude_3')].join('\n'))} style={{ marginBottom: 12 }} />
          </>
        ) : null}

        {svc === 'ollama' ? (
          <>
            <Field label={t('field_cookie_string')} value={cookieText} onChangeText={setCookieText} placeholder="__Secure-session=…" multiline secure />
            <View style={{ gap: 10, marginBottom: 12 }}>
              <Btn title={t('action_open_ollama_settings')} icon={<ExternalLink size={16} color={colors.ink} />} onPress={() => openUrl(SERVICE_META.ollama.loginUrl)} />
              <Btn title={t('action_copy_login_url')} onPress={() => void copyUrl(SERVICE_META.ollama.loginUrl)} />
            </View>
            <Field label={`${t('activate_api_key_optional')} · ${t('field_api_key')}`} value={apiKey} onChangeText={setApiKey} placeholder={t('placeholder_ollama_api_key')} secure hint={t('hint_ollama_trigger_key')} />
          </>
        ) : null}

        {SERVICE_META[svc].loginUrl && SERVICE_META[svc].loginLabelKey && svc !== 'ollama' ? (
          <Btn title={t(SERVICE_META[svc].loginLabelKey!)} icon={<ExternalLink size={16} color={colors.ink} />} onPress={() => openUrl(SERVICE_META[svc].loginUrl)} style={{ marginBottom: 12 }} />
        ) : null}

        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
          <Btn title={hasExisting ? t('credential_update') : t('credential_save')} disabled={busy} onPress={() => void saveOnly()} style={{ flex: 1 }} />
          <Btn title={t('action_test_and_save')} kind="primary" disabled={busy} loading={busy} onPress={() => void testAndSave()} style={{ flex: 1.4 }} />
        </View>

        <View style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline, borderRadius: 16, padding: 14, marginBottom: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <Lock size={16} color={colors.ok} />
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.ink }}>{t('credential_status_title')}</Text>
          </View>
          <Text style={{ fontSize: 12, color: colors.muted, lineHeight: 18 }}>
            <Shield size={12} color={colors.muted} /> {t('dashboard_footer_privacy')}
          </Text>
        </View>

        {hasExisting ? (
          <Btn title={t('action_delete')} kind="danger" icon={<Trash2 size={16} color={colors.err} />} onPress={removeCredential} />
        ) : null}
      </ScrollView>
    </View>
  );
}

function maskedPreview(cred: Credential): string {
  switch (cred.kind) {
    case 'apiKey': return maskSecret(cred.key);
    case 'session': return cred.apiKey ? maskSecret(cred.apiKey) : cred.token ? maskSecret(cred.token) : cred.ollamaCookie ? maskSecret(cred.ollamaCookie) : '';
    case 'codex': return cred.accountId ? maskSecret(cred.accountId) : maskSecret(cred.accessToken);
    case 'claude': return cred.accountId ? maskSecret(cred.accountId) : maskSecret(cred.accessToken);
  }
}

function parseCookieString(s: string) {
  const out: { name: string; value: string }[] = [];
  for (const part of s.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out.push({ name: part.slice(0, idx).trim(), value: part.slice(idx + 1).trim() });
  }
  return out;
}
