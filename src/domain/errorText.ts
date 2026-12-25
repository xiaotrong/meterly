import { RepoError } from './errors';

export type TranslateFn = (k: string, ...a: (string | number)[]) => string;

export function errorText(t: (k: string, ...a: (string | number)[]) => string, e: RepoError): string {
  // Message-level specifics that kind alone cannot distinguish (notably the
  // CommandCode cookie requirement, which must never surface as a generic
  // "invalid credential" / "unknown error").
  const msg = e.message ?? '';
  if (msg.includes('missing CommandCode cookie')) return t('error_ccgo_cookie_missing');
  if (msg.includes('missing CommandCode API key')) return t('error_ccgo_apikey_missing');
  if (msg.includes('Sync already running')) return t('sync_in_progress');
  switch (e.kind) {
    case 'invalid-credential': return t('error_credential_invalid_reconfigure');
    case 'subscription-required': return t('error_opencode_go_subscription_required');
    case 'rate-limited': return e.retryAfterSeconds ? `${t('error_rate_limited_retry')} ${e.retryAfterSeconds}s` : t('error_rate_limited_retry');
    case 'network': return t('error_network_check');
    case 'server': return e.code ? t('error_server_http', e.code) : t('error_server_generic');
    case 'usage-forbidden': return e.reason === 'missing-permission' ? t('error_opencode_usage_permission') : e.reason === 'not-owner-or-admin' ? t('error_opencode_usage_role') : t('error_opencode_usage_forbidden');
    case 'usage-bad-request': return t('error_opencode_usage_bad_request');
    case 'usage-unavailable': return t('error_opencode_usage_unavailable');
    case 'parse':
      switch (e.reason) {
        case 'empty-body': return t('error_parse_empty_body');
        case 'not-json-object': return t('error_parse_not_json');
        case 'no-windows': return t('error_parse_no_windows');
        case 'no-models': return t('error_parse_no_models');
        case 'models-empty': return t('error_parse_models_empty');
        default: return t('error_parse_malformed');
      }
    default: return t('common_unknown');
  }
}

/** Human-readable reason for a partial CCGO sync stop (mirrors Kotlin SyncStopReason). */
export function syncStopReasonText(t: (k: string, ...a: (string | number)[]) => string, stopReason: string | undefined): string {
  switch (stopReason) {
    case 'page-error': return t('sync_reason_page_error');
    case 'parse-anomaly': return t('sync_reason_parse_anomaly');
    case 'cursor-stuck': return t('sync_reason_cursor_stuck');
    case 'max-pages': return t('sync_reason_max_pages');
    case 'dropped': return t('sync_reason_dropped');
    default: return t('sync_reason_partial');
  }
}

/**
 * Central sync-error mapping for the usage/activity screens. Partial syncs
 * (err.partial) keep their inserted count and a readable stop reason instead
 * of collapsing into "unknown error". Abort/cancelled errors return null so
 * leaving a page mid-sync never shows an error.
 */
export function syncErrorText(t: (k: string, ...a: (string | number)[]) => string, e: unknown): string | null {
  if (!e || typeof e !== 'object') return t('common_unknown');
  const err = e as any;
  if (err.name === 'AbortError') return null;
  if (err.partial) {
    const reason = syncStopReasonText(t, err.partial.stopReason);
    const dropped = err.partial.dropped > 0 ? ` ${t('sync_reason_dropped')}` : '';
    return `${t('sync_partial', err.partial.inserted, err.partial.pages)} ${reason}${dropped}`.trim();
  }
  if (e instanceof RepoError) return errorText(t, e);
  if (String(err.message ?? '').includes('Sync already running')) return t('sync_in_progress');
  return t('common_unknown');
}

