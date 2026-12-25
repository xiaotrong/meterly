import { credentialFingerprint, cacheIdentityFingerprint, determineCredentialState, sameRefreshLineage } from '../domain/credential';
import type { Credential } from '../domain/types';

import { ollamaCredentialFromInput } from '../domain/credential';

const codex = (over: Partial<Extract<Credential, { kind: 'codex' }>> = {}): Credential =>
  ({ kind: 'codex', service: 'codex', accessToken: 'a1', refreshToken: 'r1', accountId: 'acct1', expiresAt: 999, lastVerifiedAt: 1000, ...over }) as Credential;

describe('credential state', () => {
  const now = 1_700_000_000_000;
  it('never verified -> warning', () => expect(determineCredentialState(0, now)).toBe('warning'));
  it('recent -> ok, >7d -> warning, future -> ok', () => {
    expect(determineCredentialState(now - 1000, now)).toBe('ok');
    expect(determineCredentialState(now - 8 * 86400000, now)).toBe('warning');
    expect(determineCredentialState(now + 100000, now)).toBe('ok');
  });
});

describe('fingerprints', () => {
  it('codex token rotation changes auth fingerprint but keeps cache identity', () => {
    const a = codex();
    const b = codex({ accessToken: 'a2', refreshToken: 'r2', lastVerifiedAt: 2000 });
    expect(credentialFingerprint(a)).not.toBe(credentialFingerprint(b));
    expect(cacheIdentityFingerprint(a)).toBe(cacheIdentityFingerprint(b));
    expect(sameRefreshLineage(a, b)).toBe(true);
  });
  it('different codex account is not same lineage', () => {
    expect(sameRefreshLineage(codex(), codex({ accountId: 'acct2', accessToken: 'a2' }))).toBe(false);
  });
  it('api key change changes cache identity', () => {
    const a: Credential = { kind: 'apiKey', service: 'deepseek', key: 'k1', lastVerifiedAt: 0 };
    const b: Credential = { kind: 'apiKey', service: 'deepseek', key: 'k2', lastVerifiedAt: 0 };
    expect(cacheIdentityFingerprint(a)).not.toBe(cacheIdentityFingerprint(b));
  });
  it('opencode cache identity depends on trimmed apiKey only', () => {
    const a: Credential = { kind: 'session', service: 'opencode_go', apiKey: ' oc_sk_x ', token: 't1', lastVerifiedAt: 0 };
    const b: Credential = { kind: 'session', service: 'opencode_go', apiKey: 'oc_sk_x', token: 't2', lastVerifiedAt: 5 };
    expect(cacheIdentityFingerprint(a)).toBe(cacheIdentityFingerprint(b));
  });
});

describe('session credential fingerprints', () => {
  it('cookie value changes auth fingerprint', () => {
    const a: Credential = { kind: 'session', service: 'commandcode', token: 'k', cookies: [{ name: 's', value: 'v1' }], lastVerifiedAt: 0 };
    const b: Credential = { kind: 'session', service: 'commandcode', token: 'k', cookies: [{ name: 's', value: 'v2' }], lastVerifiedAt: 0 };
    expect(credentialFingerprint(a)).not.toBe(credentialFingerprint(b));
    expect(cacheIdentityFingerprint(a)).not.toBe(cacheIdentityFingerprint(b));
  });
});
describe('ollama credential builder', () => {
  it('preserves trigger apiKey alongside cookie', () => {
    const c = ollamaCredentialFromInput('__Secure-session=abc', 'ollama-key-123');
    expect(c.kind).toBe('session');
    if (c.kind === 'session') {
      expect(c.ollamaCookie).toBe('__Secure-session=abc');
      expect(c.apiKey).toBe('ollama-key-123');
    }
  });
  it('omits empty trigger key', () => {
    const c = ollamaCredentialFromInput('cookie', '   ');
    if (c.kind === 'session') expect(c.apiKey).toBeUndefined();
  });
});
