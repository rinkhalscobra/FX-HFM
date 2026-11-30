import { useSyncExternalStore } from 'react';
import i18n from '../i18n';

export const supportedLanguages = ['en', 'de', 'fr', 'es', 'it'] as const;
export type SiteLanguage = typeof supportedLanguages[number];
const locales: Record<SiteLanguage, string> = {
  en: 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT',
};
const copyCache = new Map<string, string>();
let cachedLanguage = '';

export function getLanguage(): SiteLanguage {
  const language = (i18n.resolvedLanguage || i18n.language || 'en').toLowerCase().split(/[-_]/)[0];
  return supportedLanguages.includes(language as SiteLanguage) ? language as SiteLanguage : 'en';
}

export function getLocale(): string {
  return locales[getLanguage()];
}

function subscribe(listener: () => void) {
  i18n.on('languageChanged', listener);
  return () => { i18n.off('languageChanged', listener); };
}

/** Subscribe in place so changing language preserves account/form state. */
export function useLocale(): string {
  return useSyncExternalStore(subscribe, getLocale, () => locales.en);
}

/** Translate registered interface copy. Non-string values pass through.
 * English source phrases are stable keys, including interpolation placeholders.
 */
export function translate<T>(value: T, values?: Record<string, unknown>): T {
  if (typeof value !== 'string') return value;
  const language = getLanguage();
  if (cachedLanguage !== language) { copyCache.clear(); cachedLanguage = language; }
  if (!values && copyCache.has(value)) return copyCache.get(value) as T;
  let key = value.trim();
  const options = { ...values, ns: 'interface', keySeparator: false as const, nsSeparator: false as const };
  if (!key) return value;
  if (!i18n.exists(key, options)) {
    key = key.toLowerCase();
    if (!i18n.exists(key, options)) return value;
  }
  const translated = i18n.t(key, {
    ...values, ns: 'interface', keySeparator: false, nsSeparator: false,
    defaultValue: key,
  });
  const leading = value.match(/^\s*/)?.[0] || '';
  const trailing = value.match(/\s*$/)?.[0] || '';
  const result = `${leading}${translated}${trailing}`;
  if (!values) copyCache.set(value, result);
  return result as T;
}
