import * as fs from 'fs';
import * as path from 'path';
import resources from '../i18n/resources.json';

const RES = resources as Record<string, Record<string, string>>;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('i18n resource integrity', () => {
  it('three locales have identical key sets', () => {
    const en = Object.keys(RES.en).sort();
    expect(Object.keys(RES['zh-Hans']).sort()).toEqual(en);
    expect(Object.keys(RES['zh-Hant']).sort()).toEqual(en);
  });

  it('no literal \\n or \\\' escapes remain in resource values', () => {
    for (const [loc, table] of Object.entries(RES)) {
      for (const [k, v] of Object.entries(table)) {
        expect({ loc, k, has: v.includes('\\n') || v.includes("\\'") }).toEqual({ loc, k, has: false });
      }
    }
  });

  it('every literal t() key exists in all locales, and no dynamic key concatenation', () => {
    const srcDir = path.join(__dirname, '..');
    const files = walk(srcDir).filter((f) => !f.includes('__tests__'));
    const literalKeyRe = /\bt\(\s*'([^']+)'/g;
    const dynamicRe = /\bt\(\s*'[^']*'\s*\+/;
    const missing: string[] = [];
    const dynamic: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      if (dynamicRe.test(text)) dynamic.push(path.relative(srcDir, file));
      let m: RegExpExecArray | null;
      literalKeyRe.lastIndex = 0;
      while ((m = literalKeyRe.exec(text)) !== null) {
        const key = m[1];
        // template-ish keys used with counts (tip_N_*) are constructed via t(`tip_${n}_x`) - not literals
        for (const loc of ['en', 'zh-Hans', 'zh-Hant']) {
          if (RES[loc][key] === undefined) missing.push(`${loc}:${key} (${path.relative(srcDir, file)})`);
        }
      }
    }
    expect(dynamic).toEqual([]);
    expect(missing).toEqual([]);
  });

  it('tips 2/6/9/11/13 describe v1 features (no widget claims)', () => {
    for (const loc of ['en', 'zh-Hans', 'zh-Hant']) {
      for (const n of [2, 6, 9, 11, 13]) {
        const combined = `${RES[loc][`tip_${n}_title`]} ${RES[loc][`tip_${n}_detail`]}`;
        expect(combined).not.toMatch(/widget|小组件|小組件|桌面/i);
        expect(RES[loc][`tip_${n}_hint`].length).toBeGreaterThan(0);
      }
    }
  });
});
