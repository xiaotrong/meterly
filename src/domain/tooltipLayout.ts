/**
 * Chart tooltip layout (1.0.4 overflow fix).
 *
 * The tooltip width shrinks on narrow containers instead of always being
 * the preferred 204dp, and its left edge is clamped inside the container
 * with an 8dp screen margin on both sides. On very narrow charts the
 * minimum width wins; the text inside ellipsizes instead of spilling.
 */

export const TOOLTIP_PREFERRED_W = 204;
export const TOOLTIP_MIN_W = 144;
export const TOOLTIP_EDGE_MARGIN = 8;

export function computeTipWidth(containerWidth: number, preferred = TOOLTIP_PREFERRED_W): number {
  const available = Math.max(0, containerWidth - TOOLTIP_EDGE_MARGIN * 2);
  return Math.max(Math.min(preferred, available), Math.min(TOOLTIP_MIN_W, Math.max(available, 0)));
}

export function clampTipLeft(containerWidth: number, tipWidth: number, centerX: number, margin = TOOLTIP_EDGE_MARGIN): number {
  const maxLeft = Math.max(margin, containerWidth - tipWidth - margin);
  return Math.max(margin, Math.min(maxLeft, centerX - tipWidth / 2));
}

export function clampCaretLeft(tipWidth: number, caretCenterOffset: number, min = 14, edge = 24): number {
  return Math.max(min, Math.min(Math.max(min, tipWidth - edge), caretCenterOffset));
}
