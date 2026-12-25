
import { redactText, DebugLog } from '../domain/redact';
import { packSecretValue, unpackSecretValue } from '../domain/securePack';
import { sha256Hex, sha256Bytes, base64UrlEncode, generatePkce, verifyState } from '../domain/pkce';
import { generateDemoRecords, DEMO_BALANCES, openCodeScopeForKey } from '../domain/demo';

import * as ExpoCrypto from 'expo-crypto';

describe('redact', () => {
  it('strips bearer, api keys, cookies, urls with code', () => {
    const out = redactText('Authorization: Bearer abcdefghijklmnop cookie __Secure-session=xyz123 http://localhost:1455/auth/callback?code=SECRETCODE&state=st oc_sk_1234567890abcd');
    expect(out).not.toContain('abcdefghijklmnop'); expect(out).not.toContain('xyz123'); expect(out).not.toContain('SECRETCODE'); expect(out).not.toContain('oc_sk_1234567890');
    expect(out).toContain('[REDACTED]');
  });
  it('strips bare JWTs, code_verifier, client_secret, camelCase token fields', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const out = redactText(`jwt=${jwt}; code_verifier=verifiersecret123; client_secret=shhh; accessToken: tokvalue99; refreshToken refvalue88; apiKey keyvalue777`);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain('verifiersecret123');
    expect(out).not.toContain('shhh');
    expect(out).not.toContain('tokvalue99');
    expect(out).not.toContain('refvalue88');
    expect(out).not.toContain('keyvalue777');
    expect(out).toContain('[REDACTED]');
  });
  it('debug log ring caps at 200 and redacts', () => {
    DebugLog.clear();
    for(let i=0;i<210;i++) DebugLog.info('T','Bearer secretvalue12345 '+i);
    expect(DebugLog.entries().length).toBe(200);
    expect(DebugLog.entries().some(e=>e.message.includes('secretvalue'))).toBe(false);
    DebugLog.clear(); expect(DebugLog.entries()).toEqual([]);
  });
});

describe('secure pack chunking', () => {
  it('round-trip long cookie over chunk size', () => {
    const long = 'a'.repeat(5000)+'__Secure-session='+'b'.repeat(2000);
    const packed = packSecretValue('cred.ollama.cookie', long, 1000);
    const keys = Object.keys(packed); expect(keys.length).toBeGreaterThan(5);
    expect(unpackSecretValue('cred.ollama.cookie', packed)).toBe(long);
  });
  it('short value single entry', () => {
    const packed = packSecretValue('k','v',1000); expect(Object.keys(packed)).toEqual(['k']); expect(unpackSecretValue('k',packed)).toBe('v');
  });
});

describe('pkce', () => {
  it('sha256 known vector', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
  it('pkce challenge is S256 of verifier (RFC7636 vector)', () => {
    const verifier='dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const challenge = base64UrlEncode(sha256HexToBytes(verifier));
    // use generatePkce internals via fixed verifier path if exported
    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
  it('generatePkce shape + state verify rejects mismatch', () => {
    const p = generatePkce(()=>new Uint8Array(96).fill(7));
    expect(p.codeVerifier).toMatch(/^[A-Za-z0-9_-]+$/); expect(p.codeChallenge).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(p.codeVerifier).not.toBe(p.codeChallenge);
    expect(verifyState('abc','abc')).toBe(true); expect(verifyState('abc','abd')).toBe(false); expect(verifyState('abc','')).toBe(false);
  });
});

// helper duplicated small (test-only) to avoid extra export surface
function sha256HexToBytes(s:string): Uint8Array {
  return sha256Bytes(new TextEncoder().encode(s));
}

describe('demo fixtures', () => {
  it('deterministic records in window with both scopes', () => {
    const a = generateDemoRecords(Date.parse('2026-07-15T12:00:00Z'));
    const b = generateDemoRecords(Date.parse('2026-07-15T12:00:00Z'));
    expect(a).toEqual(b); expect(a.length).toBeGreaterThan(100);
    expect(new Set(a.map(r=>r.workspaceId)).size).toBeGreaterThanOrEqual(2);
    expect(a.every(r=>/^(gpt|claude|glm|deepseek|minimax|anthropic\/)/.test(r.model))).toBe(true);
  });
  it('demo balances cover 6 services, no secrets', () => {
    expect(DEMO_BALANCES.map(b=>b.service)).toEqual(expect.arrayContaining(['deepseek','opencode_go','commandcode','codex','claude','ollama']));
    expect(JSON.stringify(DEMO_BALANCES)).not.toMatch(/oc_sk_[A-Za-z0-9]{8,}|Bearer [A-Za-z0-9]{8,}/);
  });
  it('opencode scope is sha256 of trimmed key', () => {
    expect(openCodeScopeForKey('  oc_sk_demo  ')).toBe(openCodeScopeForKey('oc_sk_demo'));
    expect(openCodeScopeForKey('oc_sk_demo')).toMatch(/^opencode-logs:[0-9a-f]{64}$/);
    expect(openCodeScopeForKey('oc_sk_other')).not.toBe(openCodeScopeForKey('oc_sk_demo'));
  });
});
describe('pkce secure random source', () => {
  it('default random source produces well-formed verifier/challenge/state', () => {
    const p = generatePkce();
    expect(p.codeVerifier).toMatch(/^[A-Za-z0-9_-]{128}$/);
    expect(p.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // challenge must be S256(verifier)
    const expectChallenge = base64UrlEncode(sha256Bytes(new TextEncoder().encode(p.codeVerifier)));
    expect(p.codeChallenge).toBe(expectChallenge);
  });
  it('throws explicitly when secure random source is unavailable', () => {
    const spy = jest.spyOn(ExpoCrypto, 'getRandomBytes').mockImplementation(() => { throw new Error('native unavailable'); });
    const g: any = globalThis as any;
    const saved = g.crypto;
    delete (g as any).crypto;
    try {
      expect(() => generatePkce()).toThrow(/Secure random source unavailable/);
    } finally {
      g.crypto = saved;
      spy.mockRestore();
    }
  });
});
