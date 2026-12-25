export type RepoErrorKind =
  | 'invalid-credential'
  | 'credential-changed'
  | 'subscription-required'
  | 'usage-forbidden'
  | 'usage-bad-request'
  | 'usage-unavailable'
  | 'rate-limited'
  | 'network'
  | 'server'
  | 'parse'
  | 'unknown';

export type ParseReason = 'empty-body' | 'not-json-object' | 'no-windows' | 'no-models' | 'models-empty' | 'malformed';

export class RepoError extends Error {
  readonly kind: RepoErrorKind;
  readonly reason?: ParseReason | string;
  readonly code?: number;
  readonly retryAfterSeconds?: number | null;

  constructor(
    kind: RepoErrorKind,
    message?: string,
    opts: { reason?: ParseReason | string; code?: number; retryAfterSeconds?: number | null } = {},
  ) {
    super(message ?? kind);
    this.name = 'RepoError';
    this.kind = kind;
    this.reason = opts.reason;
    this.code = opts.code;
    this.retryAfterSeconds = opts.retryAfterSeconds ?? null;
  }

  static invalid(detail?: string) {
    return new RepoError('invalid-credential', detail ? `Invalid credential: ${detail}` : 'Invalid credential');
  }
  static network() {
    return new RepoError('network', 'Network error');
  }
  static server(code: number) {
    return new RepoError('server', `Server error HTTP ${code}`, { code });
  }
  static parse(reason: ParseReason, detail?: string) {
    return new RepoError('parse', detail ?? `Parse error: ${reason}`, { reason });
  }
}

export function isTransientError(e: unknown): boolean {
  if (e instanceof RepoError) {
    if (e.kind === 'network') return true;
    if (e.kind === 'server' && e.code !== undefined && e.code >= 500 && e.code <= 599) return true;
  }
  return false;
}
