import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import * as Clipboard from 'expo-clipboard';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { Copy, ExternalLink, RefreshCw } from 'lucide-react-native';
import { useTheme } from '../ui/theme';
import { Btn, Card, Field, Notice, haptic } from '../ui/components';
import { ScreenHeader } from '../ui/ScreenHeader';
import { ServiceIcon } from '../ui/serviceMeta';
import { useT } from '../data/hooks';
import { generatePkce, parseOAuthCallback, base64UrlDecodeToString } from '../domain/pkce';
import { credentialStore } from '../data/local/secureCredentials';
import { fetchText } from '../data/remote/http';
import { RepoError } from '../domain/errors';
import { useQueryClient } from '@tanstack/react-query';
import { DebugLog } from '../domain/redact';

export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
export const CODEX_REDIRECT_URI = 'http://localhost:1455/auth/callback';
export const CODEX_CALLBACK_PREFIX = 'http://localhost:1455/auth/callback';

export function buildCodexAuthUrl(challenge: string, state: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: CODEX_CLIENT_ID,
    redirect_uri: CODEX_REDIRECT_URI,
    scope: 'openid profile email offline_access',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    id_token_add_organizations: 'true',
    codex_cli_simplified_flow: 'true',
    originator: 'opencode',
  });
  return `https://auth.openai.com/oauth/authorize?${params.toString()}`;
}

function extractAccountIdFromJwt(token: string | undefined): string {
  if (!token) return '';
  try {
    const parts = token.split('.');
    if (parts.length < 2) return '';
    const payload = JSON.parse(base64UrlDecodeToString(parts[1]));
    return payload.chatgpt_account_id ?? payload['https://api.openai.com/auth']?.chatgpt_account_id ?? payload.organizations?.[0]?.id ?? '';
  } catch {
    return '';
  }
}

export default function CodexOAuthScreen() {
  usePreventScreenCapture();
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [authUrl, setAuthUrl] = useState('');
  const [verifier, setVerifier] = useState('');
  const [expectedState, setExpectedState] = useState('');
  const [callbackUrl, setCallbackUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const regenerate = async () => {
    let pkce;
    try {
      pkce = generatePkce();
    } catch (e) {
      DebugLog.error('oauth', `generatePkce failed: ${(e as Error)?.name}: ${(e as Error)?.message}`);
      setAuthUrl('');
      setError(t('error_oauth_random_unavailable'));
      haptic('error');
      return;
    }
    setVerifier(pkce.codeVerifier);
    setExpectedState(pkce.state);
    setAuthUrl(buildCodexAuthUrl(pkce.codeChallenge, pkce.state));
    setError(null);
    try {
      await credentialStore.saveOAuthSession({ verifier: pkce.codeVerifier, state: pkce.state, createdAt: Date.now() });
    } catch (e) {
      // Session persistence is best-effort: the in-memory verifier still allows paste-callback completion.
      DebugLog.warn('oauth', `saveOAuthSession failed: ${(e as Error)?.name}: ${(e as Error)?.message}`);
    }
  };

  /* eslint-disable react-hooks/exhaustive-deps -- regenerate runs once on mount by design */
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: see phase1 lint notes
    void regenerate();
  }, []);
  /* eslint-enable react-hooks/exhaustive-deps */

  const openBrowser = async () => {
    if (!authUrl) return;
    try {
      await WebBrowser.openBrowserAsync(authUrl);
    } catch {
      setError(t('error_network_check'));
    }
  };

  const submitCallback = async () => {
    setError(null);
    const url = callbackUrl.trim();
    if (!url) return;
    // Prefer the persisted session (survives navigation), fall back to in-memory state.
    let v = verifier;
    let st = expectedState;
    const saved = await credentialStore.getOAuthSession();
    if (saved) {
      v = saved.verifier;
      st = saved.state;
    }
    const parsed = parseOAuthCallback(url, st, CODEX_CALLBACK_PREFIX);
    if ('error' in parsed) {
      setError(parsed.error === 'State mismatch' ? t('error_oauth_state_mismatch') : parsed.error);
      haptic('error');
      return;
    }
    setBusy(true);
    try {
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: parsed.code,
        redirect_uri: CODEX_REDIRECT_URI,
        client_id: CODEX_CLIENT_ID,
        code_verifier: v,
      }).toString();
      const { status, text } = await fetchText('https://auth.openai.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (status < 200 || status >= 300) throw new Error(t('error_oauth_token_exchange'));
      const json = JSON.parse(text);
      const accountId = extractAccountIdFromJwt(json.id_token) || extractAccountIdFromJwt(json.access_token);
      await credentialStore.save({
        kind: 'codex',
        service: 'codex',
        accessToken: String(json.access_token ?? ''),
        refreshToken: String(json.refresh_token ?? ''),
        accountId,
        expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
        lastVerifiedAt: Date.now(),
      });
      await credentialStore.clearOAuthSession();
      await queryClient.invalidateQueries({ queryKey: ['credential-states'] });
      await queryClient.invalidateQueries({ queryKey: ['balances'] });
      haptic('success');
      router.back();
    } catch (e: any) {
      setError(e instanceof RepoError ? e.message : t('error_oauth_token_exchange'));
      haptic('error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScreenHeader title={t('oauth_screen_title')} subtitle="OAuth PKCE" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 60 + insets.bottom }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <ServiceIcon service="codex" size={46} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.ink }}>{t('credential_title_codex')}</Text>
            <Text style={{ fontSize: 12, color: colors.muted }}>PKCE · {t('oauth_headless_title')}</Text>
          </View>
        </View>

        {error ? <Notice text={error} tone="err" /> : null}

        <Card>
          <StepRow n={1} title={t('oauth_steps')} />
          <View style={{ backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.hairline, borderRadius: 12, padding: 10, marginVertical: 10 }}>
            <Text style={{ fontSize: 10.5, color: colors.muted, fontWeight: '600', marginBottom: 4 }}>{t('oauth_auth_url_label')}</Text>
            <Text style={{ fontSize: 11, color: colors.faint }}>{authUrl || t('error_oauth_random_unavailable')}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title={t('action_open_in_browser')} kind="primary" icon={<ExternalLink size={16} color={colors.onPrimary} />} style={{ flex: 1.3 }} disabled={!authUrl} onPress={() => void openBrowser()} />
            <Btn title={t('action_copy_link')} icon={<Copy size={15} color={colors.ink} />} style={{ flex: 1 }} disabled={!authUrl} onPress={async () => { await Clipboard.setStringAsync(authUrl, { android: { isSensitive: true }, ios: { localOnly: true, expiresAt: new Date(Date.now() + 2 * 60000) } }); haptic('success'); }} />
          </View>
        </Card>

        <Card>
          <StepRow n={2} title={t('oauth_paste_callback_hint')} />
          <Field label={t('oauth_callback_url_label')} value={callbackUrl} onChangeText={setCallbackUrl} placeholder={t('oauth_callback_url_placeholder')} multiline />
          <Btn title={t('action_submit_callback')} kind="primary" loading={busy} disabled={!callbackUrl.trim()} onPress={() => void submitCallback()} />
        </Card>

        <Btn title={t('action_regenerate_link')} icon={<RefreshCw size={15} color={colors.ink} />} onPress={() => void regenerate()} />
        <Text style={{ fontSize: 11.5, color: colors.muted, lineHeight: 17, marginTop: 12, textAlign: 'center' }}>
          {t('oauth_steps')}
        </Text>
        <Text style={{ fontSize: 11.5, color: colors.warn, lineHeight: 17, marginTop: 8, textAlign: 'center' }}>
          {t('oauth_paste_only_note')}
        </Text>
      </ScrollView>
    </View>
  );
}

function StepRow({ n, title }: { n: number; title: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 }}>
      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: colors.onPrimary, fontSize: 13, fontWeight: '700' }}>{n}</Text>
      </View>
      <Text style={{ flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink, lineHeight: 19 }}>{title}</Text>
    </View>
  );
}
