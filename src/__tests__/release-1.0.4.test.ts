import * as fs from 'fs';
import * as path from 'path';
import resources from '../i18n/resources.json';
import {
  appliedToDraft, clearDraftSelection, draftToApplied, filterModels,
  selectAllDraft, sheetBottomPadding, sheetMaxHeight, summarizeSelection, toggleDraftSelection,
} from '../domain/modelSelection';
import { clampCaretLeft, clampTipLeft, computeTipWidth, TOOLTIP_PREFERRED_W } from '../domain/tooltipLayout';

const RES = resources as Record<string, Record<string, string>>;
const ROOT = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MODELS = ['gpt-5.2-codex', 'claude-sonnet-4.5', 'anthropic/claude-sonnet-4.5-20250929-thinking-long'];

describe('1.0.4 model picker draft semantics (empty = all models)', () => {
  it('toggling a model on/off edits only the draft', () => {
    expect(toggleDraftSelection([], 'glm-4.6')).toEqual(['glm-4.6']);
    expect(toggleDraftSelection(['glm-4.6'], 'glm-4.6')).toEqual([]);
    expect(toggleDraftSelection(['glm-4.6'], 'gpt-5.2-codex')).toEqual(['glm-4.6', 'gpt-5.2-codex']);
  });

  it('select-all copies every model; clear returns to the all-models state', () => {
    expect(selectAllDraft(MODELS)).toEqual(MODELS);
    expect(clearDraftSelection()).toEqual([]);
    expect(summarizeSelection(clearDraftSelection())).toEqual({ mode: 'all' });
    expect(summarizeSelection(['glm-4.6'])).toEqual({ mode: 'explicit', count: 1 });
  });

  it('draft and applied round-trip without aliasing', () => {
    const draft = appliedToDraft(['glm-4.6']);
    draft.push('gpt-5.2-codex');
    expect(draftToApplied(['glm-4.6'])).toEqual(['glm-4.6']);
    expect(summarizeSelection(draftToApplied([]))).toEqual({ mode: 'all' });
  });

  it('search filters case-insensitively and trims whitespace', () => {
    expect(filterModels(MODELS, 'CLAUDE')).toEqual([MODELS[1], MODELS[2]]);
    expect(filterModels(MODELS, '  codex ')).toEqual(['gpt-5.2-codex']);
    expect(filterModels(MODELS, '')).toEqual(MODELS);
    expect(filterModels(MODELS, 'no-such-model')).toEqual([]);
  });
});

describe('1.0.4 sheet safe-area math (Android navigation bar)', () => {
  it('bottom padding grows with the navigation inset', () => {
    expect(sheetBottomPadding(0)).toBe(18);
    expect(sheetBottomPadding(24)).toBe(42);
    expect(sheetBottomPadding(48)).toBe(66);
  });

  it('max height subtracts top and bottom insets but never collapses', () => {
    expect(sheetMaxHeight(800, 24, 48)).toBe(800 - 24 - 48 - 24);
    expect(sheetMaxHeight(800, 24, 48, 48)).toBe(800 - 24 - 48 - 48);
    expect(sheetMaxHeight(200, 24, 48)).toBe(240);
  });
});

describe('1.0.4 tooltip layout clamp (long model names)', () => {
  it('width is the preferred 204 on roomy charts and shrinks on narrow ones', () => {
    expect(computeTipWidth(360)).toBe(TOOLTIP_PREFERRED_W);
    expect(computeTipWidth(200)).toBe(184);
    expect(computeTipWidth(160)).toBe(144);
    expect(computeTipWidth(120)).toBeLessThanOrEqual(120 - 16);
  });

  it('left edge stays inside [8, containerW - tipW - 8] for every bucket center', () => {
    for (const w of [120, 200, 320, 360]) {
      const tipW = computeTipWidth(w);
      for (let center = 0; center <= w; center += 7) {
        const left = clampTipLeft(w, tipW, center);
        expect(left).toBeGreaterThanOrEqual(8);
        // right edge inside the container (8dp margin), unless the tip itself is wider than the margin box
        expect(left + tipW).toBeLessThanOrEqual(Math.max(8 + tipW, w - 8) + 0.0001);
      }
    }
  });

  it('caret stays inside the tooltip body', () => {
    expect(clampCaretLeft(204, -50)).toBe(14);
    expect(clampCaretLeft(204, 9999)).toBe(180);
    expect(clampCaretLeft(144, 60)).toBe(60);
  });
});

describe('1.0.4 wiring: shared ModelPicker, safe-area sheets, tooltip text', () => {
  const picker = read('src/ui/ModelPicker.tsx');
  const usage = read('src/app/(tabs)/usage.tsx');
  const data = read('src/app/usage/data.tsx');
  const charts = read('src/ui/charts.tsx');

  it('both usage and raw-data screens use the shared picker with apply/cancel semantics', () => {
    expect(picker).toContain('export function ModelPicker');
    for (const src of [usage, data]) {
      expect(src).toContain("from '../../ui/ModelPicker'");
      expect(src).toContain('<ModelPicker');
      expect(src).not.toContain('pickModels');
    }
    expect(usage).toContain('onApply={(next) => { dismissTooltip(); setSelectedModels(next); setModelOpen(false); }}');
    expect(data).toContain('onApply={(next) => { setSelectedModels(next); setModelOpen(false); resetPage(); }}');
  });

  it('picker has search, select-all/clear, all-models toggle, apply/reset and 44pt checkbox rows', () => {
    expect(picker).toContain('model_picker_search_placeholder');
    expect(picker).toContain('model_picker_select_all');
    expect(picker).toContain('model_picker_clear');
    expect(picker).toContain("accessibilityRole=\"checkbox\"");
    expect(picker).toContain('accessibilityState={{ checked }}');
    expect(picker).toContain('model_picker_apply');
    expect(picker).toContain('model_picker_reset');
    expect(picker).toContain('model_picker_selected_count');
    expect(picker).toContain('minHeight: 44');
    expect(picker).toContain('onRequestClose={onClose}');
    // backdrop tap cancels without applying
    expect(picker).toContain('onPress={onClose}');
  });

  it('picker and other bottom sheets reserve the system navigation inset', () => {
    expect(picker).toContain('sheetBottomPadding(insets.bottom)');
    expect(picker).toContain('sheetMaxHeight(windowHeight, insets.top, insets.bottom)');
    for (const rel of ['src/app/(tabs)/usage.tsx', 'src/app/(tabs)/settings.tsx', 'src/ui/ActivitySection.tsx', 'src/app/service/[type].tsx', 'src/app/usage/data.tsx']) {
      const src = read(rel);
      expect(src).toContain('sheetBottomPadding(insets.bottom');
      expect(src).toContain('sheetMaxHeight(windowHeight, insets.top, insets.bottom');
    }
    expect(usage).toContain('paddingBottom: 140 + insets.bottom');
    expect(data).toContain('paddingBottom: 40 + insets.bottom');
  });

  it('no bottom sheet keeps a percentage maxHeight that ignores the insets', () => {
    for (const rel of ['src/app/(tabs)/usage.tsx', 'src/app/usage/data.tsx', 'src/app/service/[type].tsx']) {
      expect(read(rel)).not.toContain("maxHeight: '65%'");
      expect(read(rel)).not.toContain("maxHeight: '60%'");
      expect(read(rel)).not.toContain("maxHeight: '70%'");
    }
  });

  it('tooltip text ellipsizes instead of spilling (title, rows, legend, details)', () => {
    expect(charts).toContain('ellipsizeMode="middle"');
    expect(charts).toContain('flex: 1, flexShrink: 1, fontSize: 12, color: colors.muted');
    expect(charts).toContain('flexShrink: 0, fontSize: 12.5');
    expect(charts).toContain('adjustsFontSizeToFit minimumFontScale={0.7}');
    expect(charts).toContain('TIP_MAX_ROWS');
    expect(usage).toContain('ellipsizeMode="middle"');
    expect(data).toContain('ellipsizeMode="middle"');
  });

  it('picker strings exist in all three locales', () => {
    const keys = [
      'model_picker_title', 'model_picker_select_all', 'model_picker_clear',
      'model_picker_search_placeholder', 'model_picker_apply', 'model_picker_reset',
      'model_picker_selected_count', 'model_picker_all_count', 'model_picker_no_results', 'model_picker_no_models',
    ];
    for (const table of Object.values(RES)) {
      for (const k of keys) expect(table[k]).toBeTruthy();
    }
  });

  it('demo fixture carries a long provider-prefixed model id for overflow screenshots', () => {
    expect(read('src/domain/demo.ts')).toContain('anthropic/claude-sonnet-4.5-20250929-thinking-long');
  });
});
