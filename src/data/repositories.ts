import { RepoError } from '../domain/errors';
import { DebugLog, redactText } from '../domain/redact';
import type { Credential, ServiceBalanceView, ServiceId, TriggerSummary } from '../domain/types';
import {
  parseChatResponse, parseClaudeQuota, claudeBalanceFrom, parseCodexWindows, codexBalanceFrom,
  parseCcgoCredits, parseCcgoSubscription, ccgoBalanceFrom, parseDeepSeekBalance,
  parseModelsDev, parseOllamaUsageHtml, ollamaBalanceFrom, parseOpenCodeGoUsage,
  openCodeGoBalanceFromWindows, mapOpenCodeUsageError, parseRetryAfter, parseSseResponse,
  parseResetEpochMillis,
} from '../domain/parsers';
import { fetchText } from './remote/http';
import { base64UrlDecodeToString } from '../domain/pkce';
import { getJson, setJson } from './local/prefs';

export interface RepoCtx {
  getCredential(): Credential | null;
  stageCredential(c: Credential): void;
  stageBalance(b: ServiceBalanceView): void;
}

function requireApiKey(ctx: RepoCtx, svc: ServiceId): string {
  const cred = ctx.getCredential();
  if (!cred || cred.service !== svc) throw RepoError.invalid('missing credential');
  if (cred.kind === 'apiKey') return cred.key.trim();
  if (cred.kind === 'session' && cred.apiKey) return cred.apiKey.trim();
  if (cred.kind === 'session' && svc === 'commandcode' && cred.token) return cred.token.trim();
  throw RepoError.invalid('missing api key');
}

function touch(ctx: RepoCtx, cred: Credential, balance: ServiceBalanceView) {
  ctx.stageBalance(balance);
  ctx.stageCredential({ ...cred, lastVerifiedAt: Date.now() } as Credential);
}

function httpError(code: number, retryAfter: string | null): RepoError {
  if (code === 401 || code === 403) return RepoError.invalid(`HTTP ${code}`);
  if (code === 429) return new RepoError('rate-limited', 'Rate limited', { retryAfterSeconds: parseRetryAfter(retryAfter, Date.now()) });
  return RepoError.server(code);
}

// ---------- DeepSeek ----------

export async function fetchDeepSeekBalance(ctx: RepoCtx): Promise<ServiceBalanceView> {
  const key = requireApiKey(ctx, 'deepseek');
  const { status, text } = await fetchText('https://api.deepseek.com/user/balance', {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  });
  if (status < 200 || status >= 300) throw httpError(status, null);
  if (!text.trim()) throw RepoError.parse('empty-body', 'Empty DeepSeek response');
  let root: any;
  try { root = JSON.parse(text); } catch { throw RepoError.parse('not-json-object', 'DeepSeek response not JSON'); }
  const balance = parseDeepSeekBalance(root);
  const cred = ctx.getCredential()!;
  touch(ctx, cred, balance);
  return balance;
}

// ---------- OpenCode Go ----------

export async function fetchOpenCodeGoBalance(ctx: RepoCtx): Promise<ServiceBalanceView> {
  const key = requireApiKey(ctx, 'opencode_go');
  const { status, text, headers } = await fetchText('https://opencode.ai/inference/go/v1/usage', {
    headers: { Accept: 'application/json', Authorization: `Bearer ${key}` },
  });
  if (status < 200 || status >= 300) throw mapOpenCodeUsageError(status, headers.get('Retry-After'), Date.now());
  const now = Date.now();
  const windows = parseOpenCodeGoUsage(text, now);
  if (Object.keys(windows).length === 0) throw RepoError.parse('no-windows', 'No OpenCode Go windows');
  const balance = openCodeGoBalanceFromWindows(windows, now);
  touch(ctx, ctx.getCredential()!, balance);
  return balance;
}

export const OPENCODE_REQUEST_LOGS_URL = 'https://opencode.ai/console/api/request-logs';

// ---------- CommandCode ----------

export async function fetchCcgoBalance(ctx: RepoCtx): Promise<ServiceBalanceView> {
  const cred = ctx.getCredential();
  if (!cred || cred.kind !== 'session' || !cred.token?.trim()) throw RepoError.invalid('missing CommandCode API key');
  const key = cred.token.trim();
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
  const creditsResp = await fetchText('https://api.commandcode.ai/alpha/billing/credits', { headers });
  if (creditsResp.status < 200 || creditsResp.status >= 300) throw httpError(creditsResp.status, creditsResp.headers.get('Retry-After'));
  let credits;
  try { credits = parseCcgoCredits(creditsResp.text); } catch { throw RepoError.parse('malformed', 'CommandCode credits parse failed'); }
  let sub = null;
  try {
    const subResp = await fetchText('https://api.commandcode.ai/alpha/billing/subscriptions', { headers });
    if (subResp.status >= 200 && subResp.status < 300) sub = parseCcgoSubscription(subResp.text);
  } catch {
    sub = null;
  }
  const balance = ccgoBalanceFrom(credits, sub, Date.now());
  touch(ctx, cred, balance);
  return balance;
}

export function ccgoCookieHeader(cred: Credential | null): string {
  if (!cred || cred.kind !== 'session' || cred.service !== 'commandcode') throw RepoError.invalid('missing CommandCode credential');
  if (cred.cookies && cred.cookies.length > 0) return cred.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  throw RepoError.invalid('missing CommandCode cookie');
}

export async function fetchCcgoUsagePageRaw(ctx: RepoCtx, cursor: string | null): Promise<{ text: string }> {
  const cookie = ccgoCookieHeader(ctx.getCredential());
  let url = 'https://api.commandcode.ai/internal/usage?limit=100';
  if (cursor) url += `&cursor=${encodeURIComponent(cursor)}`;
  const { status, text } = await fetchText(url, {
    headers: { Cookie: cookie, Accept: 'application/json', Origin: 'https://commandcode.ai', Referer: 'https://commandcode.ai/' },
  });
  if (status === 401 || status === 403) throw RepoError.invalid(`HTTP ${status}`);
  if (status < 200 || status >= 300) throw RepoError.server(status);
  return { text };
}

// ---------- Codex ----------

const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token';
const CODEX_REFRESH_BUFFER_MS = 3600000;

type CodexCred = Extract<Credential, { kind: 'codex' }>;

function codexNeedsRefresh(c: CodexCred): boolean {
  return Date.now() >= c.expiresAt - CODEX_REFRESH_BUFFER_MS;
}

export function extractChatgptAccountId(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const payload = JSON.parse(base64UrlDecodeToString(parts[1]));
    return payload.chatgpt_account_id ?? payload['https://api.openai.com/auth']?.chatgpt_account_id ?? payload.organizations?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

async function refreshCodexToken(ctx: RepoCtx, cred: CodexCred): Promise<CodexCred> {
  const body = `grant_type=refresh_token&refresh_token=${encodeURIComponent(cred.refreshToken)}&client_id=${CODEX_CLIENT_ID}`;
  const { status, text } = await fetchText(CODEX_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (status < 200 || status >= 300) {
    throw RepoError.invalid(`token refresh HTTP ${status}`);
  }
  const json = JSON.parse(text);
  const next: CodexCred = {
    ...cred,
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? cred.refreshToken,
    expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
    lastVerifiedAt: Date.now(),
  };
  ctx.stageCredential(next);
  return next;
}

async function codexFetchJson(ctx: RepoCtx, url: string): Promise<any> {
  let cred = ctx.getCredential() as CodexCred;
  if (codexNeedsRefresh(cred)) {
    try { cred = await refreshCodexToken(ctx, cred); } catch { /* keep old, 401 path retries once */ }
  }
  const doFetch = async (token: string) => fetchText(url, {
    headers: {
      Accept: 'application/json', 'OpenAI-Beta': 'codex-1', 'OAI-Language': 'en',
      'User-Agent': 'codex-reset-tracker/0.1', originator: 'codex-reset-tracker', Authorization: `Bearer ${token}`,
    },
  });
  let resp = await doFetch(cred.accessToken);
  if ((resp.status === 401 || resp.status === 403) && (ctx.getCredential() as CodexCred) === cred) {
    const fresh = await refreshCodexToken(ctx, cred);
    resp = await doFetch(fresh.accessToken);
    cred = fresh;
  }
  if (resp.status === 401 || resp.status === 403) throw RepoError.invalid(`HTTP ${resp.status}`);
  if (resp.status < 200 || resp.status >= 300) throw RepoError.server(resp.status);
  try { return JSON.parse(resp.text); } catch { throw RepoError.parse('not-json-object', 'Codex response not JSON'); }
}

export async function fetchCodexBalance(ctx: RepoCtx): Promise<ServiceBalanceView> {
  const cred = ctx.getCredential();
  if (!cred || cred.kind !== 'codex') throw RepoError.invalid('missing Codex credential');
  const data = await codexFetchJson(ctx, 'https://chatgpt.com/backend-api/wham/usage');
  const windows = parseCodexWindows(data);
  if (windows.length === 0) throw RepoError.parse('no-windows', 'No Codex windows');
  const balance = codexBalanceFrom(data, windows, Date.now());
  const current = ctx.getCredential() as CodexCred;
  ctx.stageBalance(balance);
  ctx.stageCredential({ ...current, lastVerifiedAt: Date.now() });
  return balance;
}

// ---------- Claude ----------

const CLAUDE_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const CLAUDE_REFRESH_BUFFER_MS = 5 * 60000;
type ClaudeCred = Extract<Credential, { kind: 'claude' }>;

async function refreshClaudeToken(ctx: RepoCtx, cred: ClaudeCred): Promise<ClaudeCred> {
  const { status, text } = await fetchText('https://api.anthropic.com/v1/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ grant_type: 'refresh_token', client_id: CLAUDE_CLIENT_ID, refresh_token: cred.refreshToken }),
  });
  if (status < 200 || status >= 300) throw RepoError.invalid(`token refresh HTTP ${status}`);
  const json = JSON.parse(text);
  const expiresIn = Number(json.expires_in);
  const next: ClaudeCred = {
    ...cred,
    accessToken: String(json.access_token ?? cred.accessToken),
    refreshToken: String(json.refresh_token ?? cred.refreshToken),
    expiresAt: Number.isFinite(expiresIn) ? Date.now() + expiresIn * 1000 - CLAUDE_REFRESH_BUFFER_MS : cred.expiresAt,
    accountId: json.account?.uuid ?? cred.accountId,
    lastVerifiedAt: Date.now(),
  };
  ctx.stageCredential(next);
  return next;
}

async function claudeFetchUsage(token: string) {
  return fetchText('https://api.anthropic.com/api/oauth/usage', {
    headers: {
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json',
      'User-Agent': 'claude-cli/2.1.63 (external, cli)',
      'anthropic-beta': 'claude-code-20250219,oauth-2025-04-20,interleaved-thinking-2025-05-14,context-management-2025-06-27,prompt-caching-scope-2026-01-05',
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function fetchClaudeBalance(ctx: RepoCtx): Promise<ServiceBalanceView> {
  const cred0 = ctx.getCredential();
  if (!cred0 || cred0.kind !== 'claude') throw RepoError.invalid('missing Claude credential');
  let cred = cred0 as ClaudeCred;
  if (cred.expiresAt > 0 && Date.now() >= cred.expiresAt - CLAUDE_REFRESH_BUFFER_MS) {
    try { cred = await refreshClaudeToken(ctx, cred); } catch { /* proceed with old */ }
  }
  let resp = await claudeFetchUsage(cred.accessToken);
  if ((resp.status === 401 || resp.status === 403)) {
    const fresh = await refreshClaudeToken(ctx, cred);
    resp = await claudeFetchUsage(fresh.accessToken);
    cred = fresh;
  }
  if (resp.status === 429) throw new RepoError('rate-limited', 'Rate limited', { retryAfterSeconds: parseRetryAfter(resp.headers.get('Retry-After'), Date.now()) });
  if (resp.status === 401 || resp.status === 403) throw RepoError.invalid(`HTTP ${resp.status}`);
  if (resp.status < 200 || resp.status >= 300) throw RepoError.server(resp.status);
  let data: any;
  try { data = JSON.parse(resp.text); } catch { throw RepoError.parse('not-json-object', 'Claude response not JSON'); }
  const quota = parseClaudeQuota(data);
  if (quota.isEmpty) throw RepoError.parse('no-windows', 'No Claude windows');
  const balance = claudeBalanceFrom(quota, (ctx.getCredential() as ClaudeCred).subscriptionType ?? null, Date.now());
  ctx.stageBalance(balance);
  const current = ctx.getCredential() as ClaudeCred;
  ctx.stageCredential({ ...current, lastVerifiedAt: Date.now() });
  return balance;
}

// ---------- Ollama ----------

const OLLAMA_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';

export async function fetchOllamaBalance(ctx: RepoCtx): Promise<ServiceBalanceView> {
  const cred = ctx.getCredential();
  if (!cred || cred.kind !== 'session' || !cred.ollamaCookie?.trim()) throw RepoError.invalid('missing Ollama cookie');
  const { status, text } = await fetchText('https://ollama.com/settings', {
    headers: { 'User-Agent': OLLAMA_UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', Cookie: cred.ollamaCookie },
  }, 20000);
  if (status === 401 || status === 403) throw RepoError.invalid(`HTTP ${status}`);
  if (status < 200 || status >= 300) throw RepoError.server(status);
  const parsed = parseOllamaUsageHtml(text);
  if (!parsed) throw RepoError.parse('no-windows', `Ollama settings had no usage data (html ${text.length} bytes)`);
  const balance = ollamaBalanceFrom(parsed, Date.now());
  touch(ctx, cred, balance);
  return balance;
}

// ---------- models.dev ----------

const MODELS_CACHE_PREFIX = 'models_cache:';

export async function fetchModels(providerKey: string, cacheService: ServiceId): Promise<string[]> {
  try {
    const { status, text } = await fetchText('https://models.dev/api.json', {
      headers: { Accept: 'application/json', 'User-Agent': 'rainy-token/1.0' },
    }, 20000);
    if (status < 200 || status >= 300) throw RepoError.server(status);
    const models = parseModelsDev(text, providerKey);
    await setJson(MODELS_CACHE_PREFIX + cacheService, models);
    return models;
  } catch (e) {
    const cached = await getJson<string[]>(MODELS_CACHE_PREFIX + cacheService, []);
    if (cached.length > 0) return cached;
    throw e;
  }
}

export function modelsProviderFor(service: ServiceId): string | null {
  if (service === 'codex') return 'openai';
  if (service === 'opencode_go') return 'opencode-go';
  if (service === 'ollama') return 'ollama-cloud';
  return null;
}

// ---------- trigger usage ----------

async function triggerChatPost(url: string, apiKey: string, model: string): Promise<TriggerSummary> {
  const { status, text } = await fetchText(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, 'User-Agent': 'rainy-token/1.0' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hello' }], max_tokens: 50 }),
  }, 30000);
  if (status < 200 || status >= 300) {
    const err: any = new RepoError('server', `HTTP ${status}`, { code: status });
    err.responseBody = redactText(text.slice(0, 500));
    throw err;
  }
  return parseChatResponse(text, model);
}

export async function triggerUsage(ctx: RepoCtx, service: ServiceId, model: string): Promise<TriggerSummary> {
  if (service === 'opencode_go') {
    return triggerChatPost('https://opencode.ai/zen/go/v1/chat/completions', requireApiKey(ctx, 'opencode_go'), model);
  }
  if (service === 'ollama') {
    const cred = ctx.getCredential();
    if (!cred || cred.kind !== 'session' || !cred.apiKey?.trim()) throw RepoError.invalid('missing Ollama trigger API key');
    return triggerChatPost('https://ollama.com/v1/chat/completions', cred.apiKey.trim(), model);
  }
  if (service === 'codex') {
    const cred0 = ctx.getCredential();
    if (!cred0 || cred0.kind !== 'codex') throw RepoError.invalid('missing Codex credential');
    let cred = cred0 as CodexCred;
    if (codexNeedsRefresh(cred)) cred = await refreshCodexToken(ctx, cred);
    const doPost = async (c: CodexCred) => {
      const accountId = extractChatgptAccountId(c.accessToken);
      const headers: Record<string, string> = {
        Accept: 'application/json', 'Content-Type': 'application/json', 'OpenAI-Beta': 'codex-1',
        'User-Agent': 'codex-reset-tracker/0.1', originator: 'codex-reset-tracker', Authorization: `Bearer ${c.accessToken}`,
      };
      if (accountId) headers['ChatGPT-Account-Id'] = accountId;
      return fetchText('https://chatgpt.com/backend-api/codex/responses', {
        method: 'POST', headers,
        body: JSON.stringify({ model, input: [{ role: 'user', content: [{ type: 'input_text', text: 'hello' }] }], stream: true, store: false }),
      }, 30000);
    };
    let resp = await doPost(cred);
    if (resp.status === 401 || resp.status === 403) {
      const fresh = await refreshCodexToken(ctx, cred0 as CodexCred);
      resp = await doPost(fresh);
    }
    if (resp.status < 200 || resp.status >= 300) {
      const err: any = new RepoError('server', `HTTP ${resp.status}`, { code: resp.status });
      err.responseBody = redactText(resp.text.slice(0, 500));
      throw err;
    }
    return parseSseResponse(resp.text, model);
  }
  throw RepoError.parse('malformed', 'trigger not supported for this service');
}

export type BalanceFetcher = (ctx: RepoCtx) => Promise<ServiceBalanceView>;

export function balanceFetcherFor(service: ServiceId): BalanceFetcher {
  switch (service) {
    case 'deepseek': return fetchDeepSeekBalance;
    case 'opencode_go': return fetchOpenCodeGoBalance;
    case 'commandcode': return fetchCcgoBalance;
    case 'codex': return fetchCodexBalance;
    case 'claude': return fetchClaudeBalance;
    case 'ollama': return fetchOllamaBalance;
  }
}

/** Parse a Codex auth.json tokens object (paste import fallback). */
export function parseCodexAuthJson(text: string): CodexCred {
  let root: any;
  try { root = JSON.parse(text); } catch { throw RepoError.parse('malformed', 'auth.json is not JSON'); }
  const tokens = root.tokens ?? root;
  const accessToken = tokens.access_token ?? tokens.accessToken;
  const refreshToken = tokens.refresh_token ?? tokens.refreshToken;
  if (!accessToken || !refreshToken) throw RepoError.parse('malformed', 'auth.json missing tokens');
  const accountId = tokens.account_id ?? tokens.accountId ?? extractChatgptAccountId(String(accessToken)) ?? '';
  const expiresAt = tokens.expiresAt ?? tokens.expires_at ?? (Date.now() + 3600000);
  return {
    kind: 'codex', service: 'codex', accessToken: String(accessToken), refreshToken: String(refreshToken),
    accountId: String(accountId), expiresAt: Number(expiresAt) || Date.now() + 3600000, lastVerifiedAt: 0,
  };
}

/** Parse a Claude Code credentials.json claudeAiOauth object (paste import). */
export function parseClaudeCredentialsJson(text: string): { accessToken: string; refreshToken: string; subscriptionType: string | null; expiresAt: number } {
  let root: any;
  try { root = JSON.parse(text); } catch { throw RepoError.parse('malformed', 'credentials.json is not JSON'); }
  const oauth = root.claudeAiOauth ?? root;
  const accessToken = oauth.accessToken ?? oauth.access_token;
  const refreshToken = oauth.refreshToken ?? oauth.refresh_token;
  if (!accessToken || !refreshToken) throw RepoError.parse('malformed', 'credentials missing tokens');
  const expiresRaw = oauth.expiresAt ?? oauth.expires_at;
  return {
    accessToken: String(accessToken),
    refreshToken: String(refreshToken),
    subscriptionType: typeof oauth.subscriptionType === 'string' ? oauth.subscriptionType : null,
    expiresAt: Number(expiresRaw) || 0,
  };
}

export { parseResetEpochMillis };
export { DebugLog };
