import { sha256Hex } from './pkce';
import type { Credential, CredentialState } from './types';

const SEVEN_DAYS_MS = 7 * 24 * 3600 * 1000;

export function determineCredentialState(lastVerifiedAt: number, now: number): CredentialState {
  if (lastVerifiedAt === 0) return 'warning';
  if (now - lastVerifiedAt > SEVEN_DAYS_MS) return 'warning';
  return 'ok';
}

function field(sb: string[], name: string, value: string | null | undefined) {
  sb.push(`${name}=${value === null || value === undefined ? '-1:' : `${value.length}:${value}`};`);
}

function sortedCookies(cookies: Credential extends never ? never : any[]): any[] {
  return [...cookies].sort((a, b) =>
    String(a.name).localeCompare(String(b.name)) ||
    String(a.domain ?? '').localeCompare(String(b.domain ?? '')) ||
    String(a.path ?? '').localeCompare(String(b.path ?? '')) ||
    String(a.value).localeCompare(String(b.value)),
  );
}

export function credentialFingerprint(cred: Credential | null | undefined): string | null {
  if (!cred) return null;
  const sb: string[] = [];
  field(sb, 'service', cred.service);
  switch (cred.kind) {
    case 'apiKey':
      field(sb, 'type', 'api-key');
      field(sb, 'key', cred.key);
      break;
    case 'session': {
      field(sb, 'type', 'session');
      field(sb, 'token', cred.token ?? null);
      field(sb, 'apiKey', cred.apiKey ?? null);
      field(sb, 'ollamaCookie', cred.ollamaCookie ?? null);
      const cookies = sortedCookies(cred.cookies ?? []);
      cookies.forEach((c, i) => {
        field(sb, `cookie[${i}].name`, c.name);
        field(sb, `cookie[${i}].value`, c.value);
        field(sb, `cookie[${i}].domain`, c.domain ?? null);
        field(sb, `cookie[${i}].path`, c.path ?? null);
        field(sb, `cookie[${i}].expiresAt`, c.expiresAt !== undefined && c.expiresAt !== null ? String(c.expiresAt) : null);
        field(sb, `cookie[${i}].secure`, String(!!c.isSecure));
        field(sb, `cookie[${i}].httpOnly`, String(!!c.isHttpOnly));
      });
      break;
    }
    case 'codex':
      field(sb, 'type', 'codex');
      field(sb, 'accessToken', cred.accessToken);
      field(sb, 'refreshToken', cred.refreshToken);
      field(sb, 'accountId', cred.accountId);
      break;
    case 'claude':
      field(sb, 'type', 'claude');
      field(sb, 'accessToken', cred.accessToken);
      field(sb, 'refreshToken', cred.refreshToken);
      field(sb, 'accountId', cred.accountId);
      break;
  }
  return sha256Hex(sb.join(''));
}

export function cacheIdentityFingerprint(cred: Credential | null | undefined): string | null {
  if (!cred) return null;
  const sb: string[] = [];
  field(sb, 'service', cred.service);
  switch (cred.kind) {
    case 'apiKey':
      field(sb, 'type', 'api-key');
      field(sb, 'key', cred.key);
      break;
    case 'session': {
      field(sb, 'type', 'session');
      if (cred.service === 'opencode_go') {
        const k = cred.apiKey?.trim();
        field(sb, 'apiKey', k ? k : null);
      } else {
        field(sb, 'token', cred.token ?? null);
        field(sb, 'ollamaCookie', cred.ollamaCookie ?? null);
        const cookies = sortedCookies(cred.cookies ?? []);
        cookies.forEach((c, i) => {
          field(sb, `cookie[${i}].name`, c.name);
          field(sb, `cookie[${i}].value`, c.value);
          field(sb, `cookie[${i}].domain`, c.domain ?? null);
          field(sb, `cookie[${i}].path`, c.path ?? null);
        });
      }
      break;
    }
    case 'codex':
    case 'claude': {
      field(sb, 'type', cred.kind);
      if (cred.accountId) field(sb, 'accountId', cred.accountId);
      else {
        field(sb, 'accessToken', cred.accessToken);
        field(sb, 'refreshToken', cred.refreshToken);
      }
      break;
    }
  }
  return sha256Hex(sb.join(''));
}

export function sameRefreshLineage(original: Credential, updated: Credential): boolean {
  if (original.kind === 'codex' && updated.kind === 'codex') {
    return original.service === updated.service && original.accountId === updated.accountId;
  }
  if (original.kind === 'claude' && updated.kind === 'claude') {
    return original.service === updated.service && original.accountId === updated.accountId;
  }
  return cacheIdentityFingerprint(original) === cacheIdentityFingerprint(updated) && original.service === updated.service;
}

/** Build an Ollama session credential from form inputs (cookie required, trigger API key optional but preserved). */
export function ollamaCredentialFromInput(cookie: string, apiKey: string | undefined, lastVerifiedAt = 0): Credential {
  return {
    kind: 'session',
    service: 'ollama',
    ollamaCookie: cookie.trim(),
    apiKey: apiKey && apiKey.trim() ? apiKey.trim() : undefined,
    lastVerifiedAt,
  };
}
