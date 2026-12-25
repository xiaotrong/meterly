/**
 * Bar-growth replay guard (1.0.5).
 *
 * The stacked-bar "grow from baseline" spring must run only when the chart's
 * underlying data actually changes: first load, a new time range/granularity,
 * a service switch, or a sync bringing new numbers. It must NOT replay on
 * selection-only re-renders (tapping/scrubbing a bar, tooltip changes),
 * because parents rebuild `series` arrays and closures on every render —
 * identity-based effect deps replay the spring on each tap, which reads as
 * the whole chart "bouncing" on every click.
 *
 * The signature is therefore value-based: bucket timestamps (range shape)
 * plus each series' per-bucket values (totals). Selection state is
 * deliberately excluded.
 */

export interface ChartSignatureBucket {
  ts: number;
}

function roundValue(v: number): number {
  // Quantize to 1e-6 so float noise from re-aggregation cannot flip the signature.
  return Math.round(v * 1e6) / 1e6;
}

/**
 * Value signature for a stacked-bars chart.
 * `seriesValues[s][i]` is series `s`'s value in bucket `i`.
 * Series keys are included so swapping/renaming a series counts as new data.
 */
export function chartDataSignature(
  buckets: readonly ChartSignatureBucket[],
  seriesKeys: readonly string[],
  seriesValues: readonly (readonly number[])[],
): string {
  const parts: string[] = [
    `n=${buckets.length}`,
    `first=${buckets.length ? buckets[0].ts : '-'}`,
    `last=${buckets.length ? buckets[buckets.length - 1].ts : '-'}`,
  ];
  seriesKeys.forEach((key, s) => {
    const vals = seriesValues[s] ?? [];
    let sum = 0;
    for (const v of vals) sum += v;
    parts.push(`${key}:${roundValue(sum)}:${vals.map(roundValue).join(',')}`);
  });
  return parts.join('|');
}

/** Replay only on first load (prev null) or a genuine data/range change. */
export function shouldReplayGrowth(prevSignature: string | null, nextSignature: string): boolean {
  return prevSignature !== nextSignature;
}
