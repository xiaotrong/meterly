/**
 * Model multi-select semantics for the usage pickers (1.0.4).
 *
 * A single convention everywhere: an EMPTY selection means "all models".
 * The picker edits a draft copy; nothing reaches the charts/records until
 * the user taps Apply. Dismissing the sheet (backdrop, back key, drag down)
 * discards the draft and keeps the previously applied selection.
 */

export function toggleDraftSelection(draft: readonly string[], model: string): string[] {
  return draft.includes(model) ? draft.filter((m) => m !== model) : [...draft, model];
}

export function selectAllDraft(models: readonly string[]): string[] {
  return [...models];
}

/** Clearing every checkbox is the explicit "all models" state (empty = all). */
export function clearDraftSelection(): string[] {
  return [];
}

export function filterModels(models: readonly string[], query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...models];
  return models.filter((m) => m.toLowerCase().includes(q));
}

/** Draft -> applied: empty draft stays empty, which the callers read as "all". */
export function draftToApplied(draft: readonly string[]): string[] {
  return [...draft];
}

export function appliedToDraft(applied: readonly string[]): string[] {
  return [...applied];
}

export type ModelSelectionSummary =
  | { mode: 'all' }
  | { mode: 'explicit'; count: number };

export function summarizeSelection(applied: readonly string[]): ModelSelectionSummary {
  return applied.length === 0 ? { mode: 'all' } : { mode: 'explicit', count: applied.length };
}

/**
 * Bottom-sheet maximum height: the window minus the top and bottom safe
 * areas (status bar / Android gesture bar or 3-button navigation bar), so a
 * sheet can never be cropped by the system bars in either orientation.
 */
export function sheetMaxHeight(windowHeight: number, insetTop: number, insetBottom: number, margin = 24): number {
  return Math.max(240, windowHeight - Math.max(0, insetTop) - Math.max(0, insetBottom) - margin);
}

/** Bottom padding for a bottom-aligned sheet: base padding plus the system nav inset. */
export function sheetBottomPadding(insetBottom: number, base = 18): number {
  return base + Math.max(0, insetBottom);
}
