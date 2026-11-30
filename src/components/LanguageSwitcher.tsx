import { translate, useLocale, getLanguage, supportedLanguages } from '../lib/localization';
import { Globe2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AppSelect from './AppSelect';

const languageNames = { en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano' };

const LanguageSwitcher = ({ compact = false }: { compact?: boolean }) => {
  useLocale();
  const { i18n } = useTranslation();
  return (
    <div className="workspace-language flex shrink-0 items-center gap-2">
      <Globe2 size={16} aria-hidden="true" />
      <AppSelect
        aria-label={translate('Language')}
        value={getLanguage()}
        onChange={event => { void i18n.changeLanguage(event.target.value); }}
        className={compact ? 'workspace-language-select' : 'app-control rounded-lg px-3 py-2 text-sm'}
      >
        {supportedLanguages.map(language => <option key={language} value={language}>
          {compact ? language.toUpperCase() : languageNames[language]}
        </option>)}
      </AppSelect>
    </div>
  );
};

export default LanguageSwitcher;
