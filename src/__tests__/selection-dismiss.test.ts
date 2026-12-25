import * as fs from 'fs';
import * as path from 'path';
import { resolveTapSelect } from '../domain/selection';

const ROOT = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('chart selection toggle logic', () => {
  it('tapping the selected bucket closes the tooltip (null)', () => {
    expect(resolveTapSelect(1000, 1000)).toBeNull();
  });

  it('tapping another bucket selects it', () => {
    expect(resolveTapSelect(1000, 2000)).toBe(2000);
    expect(resolveTapSelect(null, 2000)).toBe(2000);
  });
});

describe('tooltip outside-dismiss wiring (1.0.3)', () => {
  const usage = read('src/app/(tabs)/usage.tsx');
  const charts = read('src/ui/charts.tsx');
  // 1.0.5: activity merged into the Usage page (ActivitySection component).
  const activity = read('src/ui/ActivitySection.tsx');

  it('usage page dismisses on outside touch capture without claiming the responder', () => {
    expect(usage).toContain('onStartShouldSetResponderCapture');
    expect(usage).toContain('if (selectedTs !== null || activityDay !== null || activityWeekStart !== null) dismissTooltip(); return false;');
  });

  it('usage page dismisses on scroll drag, filter change, blur and Android back', () => {
    expect(usage).toContain('onScrollBeginDrag={dismissTooltip}');
    expect(usage).toContain('dismissTooltip()');
    expect(usage).toContain('useFocusEffect');
    expect(usage).toContain("BackHandler.addEventListener('hardwareBackPress'");
  });

  it('stacked bars resolve tap-toggle through the pure helper, scrub never toggles', () => {
    expect(charts).toContain('resolveTapSelect(selectedTs ?? null, ts)');
    expect(charts).toContain('viaTap');
  });

  it('activity selections dismiss on outside touch and scroll, and tap toggles', () => {
    // Dismiss wiring lives on the merged Usage page; toggle logic in the section.
    expect(usage).toContain('onStartShouldSetResponderCapture');
    expect(usage).toContain('onScrollBeginDrag={dismissTooltip}');
    expect(activity).toContain('selectedWeekStart === w.weekStartTs ? null : w.weekStartTs');
    expect(charts).toContain('selectedDayTs === d.dayTs ? null : d');
    expect(charts).toContain('selectedWeekStart === wk.weekStartTs ? null : wk');
  });

  it('center dialogs close on backdrop tap (detail, trigger result, record detail)', () => {
    const triples: [string, string][] = [
      ['src/app/(tabs)/usage.tsx', "onPress={() => setDetailKind(null)}"],
      ['src/app/service/[type].tsx', "onPress={() => setTriggerResult(null)}"],
      ['src/app/usage/data.tsx', "onPress={() => setDetail(null)}"],
    ];
    for (const [file, needle] of triples) {
      const src = read(file);
      expect(src).toContain(needle);
      expect(src).toContain('onTouchEnd={(e) => e.stopPropagation()}');
      expect(src).toContain('onRequestClose');
    }
  });
});
