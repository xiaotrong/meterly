export interface DurationText {
  day: string;
  hour: string;
  minute: string;
  dash: string;
}

export const ZH_DURATION: DurationText = { day: '天', hour: '小时', minute: '分', dash: '—' };
export const EN_DURATION: DurationText = { day: 'd', hour: 'h', minute: 'm', dash: '—' };

export function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** USD formatting ported from UsageCost.kt: never round a nonzero sub-cent charge to $0. */
export function formatUsageUsd(usd: number): string {
  if (!Number.isFinite(usd)) return '$0.00';
  const sign = usd < 0 ? '−' : '';
  const amount = Math.abs(usd);
  const digits = amount >= 0.01 || amount === 0 ? 4 : 10;
  const factor = Math.pow(10, digits);
  const rounded = Math.round((amount + Number.EPSILON) * factor) / factor;
  if (amount > 0 && rounded === 0) return `${sign}<\$0.0000000001`;
  let s = rounded.toFixed(digits);
  s = s.replace(/\.?0+$/, '');
  if (!s.includes('.')) s += '.00';
  else if (s.split('.')[1].length === 1) s += '0';
  return `${sign}\$${s}`;
}

export function formatResetInSec(sec: number, text: DurationText = ZH_DURATION): string {
  if (!Number.isFinite(sec) || sec <= 0) return text.dash;
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days} ${text.day} ${hours} ${text.hour}`;
  if (hours > 0) return `${hours} ${text.hour} ${minutes} ${text.minute}`;
  return `${minutes} ${text.minute}`;
}

export function formatResetForWidget(sec: number, text: DurationText = ZH_DURATION): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  return formatResetInSec(sec, text);
}

export function normalizeWindowLabel(label: string, weeklyLabel = 'Weekly', monthlyLabel = 'Monthly', usageLabel = 'Usage'): string {
  switch (label.trim().toLowerCase()) {
    case 'weekly':
    case '每周':
      return weeklyLabel;
    case 'monthly':
    case '每月':
      return monthlyLabel;
    case 'usage':
    case '用量':
      return usageLabel;
    default:
      return label;
  }
}

export function isFiveHourLabel(label: string, fiveHourLabel: string, fiveHourShort: string): boolean {
  const n = label.trim();
  return (
    n.toLowerCase() === fiveHourShort.toLowerCase() ||
    n === fiveHourLabel ||
    (n.includes('5') && n.includes('小时')) ||
    (n.includes('5') && n.includes('小時'))
  );
}

/** Locale-aware token count: zh -> 万/亿 (萬/億 for Hant), else K/M/B. Ported from HeatmapCanvas. */
export function formatTokenCount(tokens: number, locale = 'zh'): string {
  const lang = String(locale).toLowerCase();
  if (!lang.startsWith('zh')) {
    if (tokens >= 1_000_000_000) return `${(tokens / 1e9).toFixed(1)}B`;
    if (tokens >= 1_000_000) return `${(tokens / 1e6).toFixed(1)}M`;
    if (tokens >= 1_000) return `${(tokens / 1e3).toFixed(1)}K`;
    return String(tokens);
  }
  const hant = lang.includes('hant') || /(^|[-_])(tw|hk|mo)([-_]|$)/.test(lang);
  const wan = hant ? '萬' : '万';
  const yi = hant ? '億' : '亿';
  const fmtYi = (v: number) => (v >= 100 ? `${Math.round(v)}${yi}` : `${v.toFixed(1)}${yi}`);
  if (tokens >= 100_000_000) return fmtYi(tokens / 1e8);
  if (tokens >= 10_000) {
    const v = tokens / 1e4;
    const rounded = Math.round(v * 10) / 10;
    if (rounded >= 10000) return fmtYi(rounded / 10000);
    return `${v.toFixed(1)}${wan}`;
  }
  return String(tokens);
}

export function formatTokenComma(tokens: number): string {
  return Math.round(tokens).toLocaleString('en-US');
}

export function maskSecret(secret: string): string {
  const s = secret.trim();
  if (s.length <= 8) return '•••••';
  const head = s.startsWith('oc_sk_') ? 'oc_sk_' : s.slice(0, 3);
  return `${head}••••${s.slice(-4)}`;
}

export function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
