/** Split a secret value into <=chunkSize pieces for SecureStore (iOS historically rejects >~2048B values). */
export function packSecretValue(key: string, value: string, chunkSize = 1000): Record<string, string> {
  if (value.length <= chunkSize) return { [key]: value };
  const out: Record<string, string> = {};
  let n = 0;
  for (let i = 0; i < value.length; i += chunkSize) {
    out[`${key}.${n}`] = value.slice(i, i + chunkSize);
    n++;
  }
  out[`${key}.__count`] = String(n);
  return out;
}

export function unpackSecretValue(key: string, entries: Record<string, string | null | undefined>): string | null {
  const direct = entries[key];
  if (typeof direct === 'string') return direct;
  const countRaw = entries[`${key}.__count`];
  const count = countRaw ? parseInt(countRaw, 10) : NaN;
  if (Number.isFinite(count) && count > 0) {
    let out = '';
    for (let i = 0; i < count; i++) {
      const part = entries[`${key}.${i}`];
      if (typeof part !== 'string') return null;
      out += part;
    }
    return out;
  }
  // Probe fallback
  let out = '';
  let i = 0;
  while (typeof entries[`${key}.${i}`] === 'string') {
    out += entries[`${key}.${i}`];
    i++;
  }
  return i > 0 ? out : null;
}

export function packedKeys(key: string, value: string, chunkSize = 1000): string[] {
  return Object.keys(packSecretValue(key, value, chunkSize));
}
