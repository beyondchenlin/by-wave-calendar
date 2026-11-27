import {
  makeT, LOCALES, SITE_LOCALE_OPTIONS, localeOptionLabel, type LocaleCode,
} from "../../src/lib/i18n.js";

/**
 * The production locale surface used by server.ts when rendering a view.
 * Integration fixtures render real translated templates and submit their forms;
 * returning translation keys would bypass the text that browsers actually see.
 */
export function viewI18nContext(currentLocale: LocaleCode = "zh-CN") {
  return {
    t: makeT(currentLocale),
    currentLocale,
    locales: LOCALES,
    siteLocaleOptions: SITE_LOCALE_OPTIONS,
    siteDefaultLocale: currentLocale,
    localeLabel: (
      entry: { code: string; label: string; labelEn: string },
      gloss = false,
    ) => localeOptionLabel(entry, currentLocale, gloss),
  };
}
