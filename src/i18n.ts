import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import en from './locales/en/translation.json';
import de from './locales/de/translation.json';
import fr from './locales/fr/translation.json';
import es from './locales/es/translation.json';
import it from './locales/it/translation.json';
import enInterface from './locales/en/interface.json';
import deInterface from './locales/de/interface.json';
import frInterface from './locales/fr/interface.json';
import esInterface from './locales/es/interface.json';
import itInterface from './locales/it/interface.json';

const languages = ['en', 'de', 'fr', 'es', 'it'];
const normalize = (language: string) => language.toLowerCase().split(/[-_]/)[0];

function updateDocument(language: string) {
  const normalized = normalize(language);
  document.documentElement.lang = languages.includes(normalized) ? normalized : 'en';
  document.documentElement.dir = 'ltr';
}

i18n.on('languageChanged', updateDocument);

// Bundle supported languages: no locale HTTP requests or regional-variant 404s.
void i18n.use(LanguageDetector).use(initReactI18next).init({
  resources: {
    en: { translation: en, interface: enInterface },
    de: { translation: de, interface: deInterface },
    fr: { translation: fr, interface: frInterface },
    es: { translation: es, interface: esInterface },
    it: { translation: it, interface: itInterface },
  },
  fallbackLng: 'en',
  supportedLngs: languages,
  load: 'languageOnly',
  initImmediate: false,
  interpolation: { escapeValue: false },
  detection: {
    order: ['localStorage', 'navigator', 'htmlTag'],
    caches: ['localStorage'],
    lookupLocalStorage: 'i18nextLng',
    convertDetectedLanguage: normalize,
  },
  ns: ['translation', 'interface'],
  defaultNS: 'translation',
});
updateDocument(i18n.resolvedLanguage || 'en');

window.addEventListener('storage', event => {
  if (event.key !== 'i18nextLng' || !event.newValue) return;
  const language = normalize(event.newValue);
  if (languages.includes(language) && normalize(i18n.language) !== language) void i18n.changeLanguage(language);
});

export default i18n;
