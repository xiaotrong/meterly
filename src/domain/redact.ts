export function redactText(input: string): string {
  if (!input) return input;
  let out = input;
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+\/-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/([?&](?:code|state|cursor|token|access_token|refresh_token|code_verifier|client_secret)=)[^&\s"']+/gi, '$1[REDACTED]');
  out = out.replace(/((?:access_token|refresh_token|accessToken|refreshToken|api[_-]?key|apiKey|client_secret|code_verifier|authorization|cookie|__Secure-session|session)["'\s:=]+)[^\s"',;]+/gi, '$1[REDACTED]');
  // Bare JWTs (three base64url segments, header starts with eyJ).
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');
  out = out.replace(/\boc_sk_[A-Za-z0-9_-]+/g, '[REDACTED]');
  out = out.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]');
  out = out.replace(/(Cookie:\s*)[^\r\n]+/gi, '$1[REDACTED]');
  return out;
}

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface LogEntry {
  timestamp: number;
  tag: string;
  level: LogLevel;
  message: string;
}

const MAX = 200;
const store: LogEntry[] = [];

export const DebugLog = {
  log(level: LogLevel, tag: string, message: string) {
    store.unshift({ timestamp: Date.now(), tag, level, message: redactText(String(message)) });
    while (store.length > MAX) store.pop();
  },
  info(tag: string, message: string) {
    this.log('INFO', tag, message);
  },
  warn(tag: string, message: string) {
    this.log('WARN', tag, message);
  },
  error(tag: string, message: string) {
    this.log('ERROR', tag, message);
  },
  entries(): LogEntry[] {
    return [...store];
  },
  clear() {
    store.length = 0;
  },
};
