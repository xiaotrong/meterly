export type ServiceId = 'deepseek' | 'opencode_go' | 'commandcode' | 'codex' | 'claude' | 'ollama';

export const SERVICE_IDS: ServiceId[] = ['opencode_go', 'commandcode', 'deepseek', 'codex', 'claude', 'ollama'];

export interface QuotaWindow {
  key: string;
  label: string; // raw label: '5h' | 'weekly' | 'monthly' | 'rolling' | model short name | 'usage'
  usedPct: number | null;
  remainingPct?: number;
  resetAtMillis: number | null;
  status?: 'ok' | 'rate-limited';
  group?: 'codex' | 'spark';
}

export interface ServiceBalanceView {
  service: ServiceId;
  amount: number;
  unit: string;
  amountKind: 'money' | 'usedPct' | 'remainingMoney';
  primaryLabel: string;
  isAvailable: boolean;
  windows: QuotaWindow[];
  monthlySpent?: number | null;
  totalQuota?: number | null;
  nextResetAtMillis?: number | null;
  extras: Record<string, string>;
  fetchedAtMillis: number;
}

export interface CookieEntry {
  name: string;
  value: string;
  domain?: string | null;
  path?: string | null;
  expiresAt?: number | null;
  isSecure?: boolean;
  isHttpOnly?: boolean;
}

export type Credential =
  | { kind: 'apiKey'; service: ServiceId; key: string; lastVerifiedAt: number }
  | {
      kind: 'session';
      service: ServiceId;
      apiKey?: string;
      token?: string;
      cookies?: CookieEntry[];
      ollamaCookie?: string;
      expiresAt?: number | null;
      lastVerifiedAt: number;
    }
  | { kind: 'codex'; service: 'codex'; accessToken: string; refreshToken: string; accountId: string; expiresAt: number; lastVerifiedAt: number }
  | {
      kind: 'claude';
      service: 'claude';
      accessToken: string;
      refreshToken: string;
      subscriptionType?: string | null;
      accountId: string;
      expiresAt: number;
      lastVerifiedAt: number;
    };

export interface UsageRecord {
  id: string;
  workspaceId: string;
  timeCreated: number;
  timeUpdated: number;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  cost: number | null;
  keyId: string;
  sessionId: string;
  enrichmentPlan: string;
  requestCount: number;
  userType?: string | null;
  userId?: string | null;
  userName?: string | null;
  durationMs?: number | null;
  timeToFirstTokenMs?: number | null;
  outcome?: string | null;
  statusCode?: number | null;
  errorCode?: string | null;
  country?: string | null;
  city?: string | null;
  reasoningEffort?: string | null;
  requestedModel?: string | null;
  cacheWriteTokensUnspecified?: number | null;
  /** Whether the server actually reported a cache-read token field for this record.
   *  CommandCode's new API removed cacheReadInputTokens (absent => cacheReadTokens stored as 0,
   *  which must not be presented as a verified 0% cache hit). Undefined for legacy rows. */
  cacheReadReported?: boolean;
  totalTokens?: number;
}

export function goTotalTokens(r: UsageRecord): number {
  return r.inputTokens + r.outputTokens + r.reasoningTokens + r.cacheReadTokens;
}

export type CredentialState = 'not-configured' | 'ok' | 'expired' | 'warning';

export interface TriggerSummary {
  model: string;
  reply: string | null;
  inputTokens?: string | null;
  outputTokens?: string | null;
  totalTokens?: string | null;
  responseId?: string | null;
  parseFailed?: boolean;
}
