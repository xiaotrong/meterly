/**
 * Chart selection resolution (1.0.3 dismiss rules).
 *
 * - Tap on the already-selected bucket toggles it off (tooltip closes).
 * - Tap on another bucket selects it.
 * - Scrub (long-press pan) always selects the scrubbed bucket, never toggles off,
 *   so dragging back and forth across buckets cannot flicker the tooltip away.
 */
export function resolveTapSelect(prev: number | null, tappedTs: number): number | null {
  return prev === tappedTs ? null : tappedTs;
}

export function resolveScrubSelect(_prev: number | null, scrubbedTs: number): number {
  return scrubbedTs;
}
