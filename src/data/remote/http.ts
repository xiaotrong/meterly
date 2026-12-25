import { RepoError } from '../../domain/errors';
import { DebugLog } from '../../domain/redact';

export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    // Deliberately do not attach the raw error (may embed URL/query secrets).
    DebugLog.warn('http', `network failure (${(e as Error)?.name ?? 'unknown'})`);
    throw RepoError.network();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchText(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<{ status: number; text: string; headers: Headers }> {
  const resp = await fetchWithTimeout(url, init, timeoutMs);
  let text = '';
  try {
    text = await resp.text();
  } catch {
    throw RepoError.network();
  }
  return { status: resp.status, text, headers: resp.headers };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
