// Pure-JS SHA-256 (sync, Hermes-safe) + base64url + PKCE helpers.
import * as ExpoCrypto from 'expo-crypto';

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

export function sha256Bytes(input: Uint8Array): Uint8Array {
  const bitLenHi = Math.floor(input.length / 0x20000000) >>> 0;
  const bitLenLo = (input.length * 8) >>> 0;
  const totalLen = (((input.length + 9 + 63) >> 6) << 6) >>> 0;
  const msg = new Uint8Array(totalLen);
  msg.set(input);
  msg[input.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(totalLen - 8, bitLenHi);
  dv.setUint32(totalLen - 4, bitLenLo);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let chunk = 0; chunk < totalLen; chunk += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(chunk + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => odv.setUint32(i * 4, v));
  return out;
}

export function sha256Hex(input: string): string {
  const bytes = sha256Bytes(new TextEncoder().encode(input));
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const t = (a << 16) | (b << 8) | c;
    out += B64[(t >> 18) & 63] + B64[(t >> 12) & 63];
    if (i + 1 < bytes.length) out += B64[(t >> 6) & 63];
    if (i + 2 < bytes.length) out += B64[t & 63];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

export function base64UrlDecodeToString(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of b64.replace(/=+$/, '')) {
    const v = B64.indexOf(ch);
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

type RandomFn = (n: number) => Uint8Array;

function defaultRandom(n: number): Uint8Array {
  // Primary: expo-crypto synchronous secure random (available on iOS/Android/Hermes).
  try {
    const arr = ExpoCrypto.getRandomBytes(n);
    if (arr && arr.length === n) return new Uint8Array(arr);
  } catch { /* fall through to the explicit error below */ }
  const c: any = globalThis as any;
  if (c.crypto?.getRandomValues) {
    const arr = new Uint8Array(n);
    c.crypto.getRandomValues(arr);
    return arr;
  }
  throw new Error('Secure random source unavailable (expo-crypto)');
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}

export function generatePkce(random: RandomFn = defaultRandom): PkcePair {
  const codeVerifier = base64UrlEncode(random(96));
  const codeChallenge = base64UrlEncode(sha256Bytes(new TextEncoder().encode(codeVerifier)));
  const state = base64UrlEncode(random(32));
  return { codeVerifier, codeChallenge, state };
}

export function verifyState(expected: string, received: string): boolean {
  if (!expected || !received || expected.length !== received.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  return diff === 0;
}

/** Parse an OAuth callback URL; returns {code} or throws-ish {error}. Pure string logic, testable. */
export function parseOAuthCallback(url: string, expectedState: string, callbackPrefix: string): { code: string } | { error: string } {
  if (!url.startsWith(callbackPrefix) && !url.startsWith('rainytoken://')) {
    return { error: `Callback must start with ${callbackPrefix}` };
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: 'Invalid callback URL' };
  }
  const err = parsed.searchParams.get('error');
  if (err) return { error: parsed.searchParams.get('error_description') ?? err };
  const state = parsed.searchParams.get('state');
  if (!verifyState(expectedState, state ?? '')) return { error: 'State mismatch' };
  const code = parsed.searchParams.get('code');
  if (!code) return { error: 'Missing code' };
  return { code };
}
