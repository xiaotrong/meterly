import resources from './resources.json';
import * as Localization from 'expo-localization';

export type AppLocale = 'en' | 'zh-Hans' | 'zh-Hant';
export type LocalePref = 'system' | AppLocale;

const RES = resources as Record<AppLocale, Record<string, string>>;

export function resolveLocale(pref: LocalePref): AppLocale {
  if (pref !== 'system') return pref;
  try {
    const locales = Localization.getLocales();
    for (const l of locales) {
      const lang = (l.languageCode ?? '').toLowerCase();
      const script = ((l as any).scriptCode ?? '').toLowerCase();
      if (lang === 'zh') {
        if (script === 'hant' || l.regionCode === 'TW' || l.regionCode === 'HK' || l.regionCode === 'MO') return 'zh-Hant';
        return 'zh-Hans';
      }
      if (lang === 'en') return 'en';
    }
  } catch {
    // fall through
  }
  return 'en';
}

export function translate(locale: AppLocale, key: string, ...args: (string | number)[]): string {
  let s = RES[locale]?.[key] ?? RES.en[key] ?? key;
  // %1$s indexed placeholders
  s = s.replace(/%(\d+)\$[sd]/g, (_m, idx) => {
    const v = args[parseInt(idx, 10) - 1];
    return v === undefined ? '' : String(v);
  });
  // sequential %s / %d
  let i = 0;
  s = s.replace(/%[sd]/g, () => {
    const v = args[i++];
    return v === undefined ? '' : String(v);
  });
  s = s.replace(/%%/g, '%');
  return s;
}
