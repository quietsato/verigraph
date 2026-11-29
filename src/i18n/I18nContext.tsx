import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { localizeText } from './demoContent';
import { LOCALES, applyDocumentLocale, loadLocale, saveLocale, type Locale } from './locale';
import { MESSAGES, type Messages } from './messages';

export interface I18nValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  /** UI strings for the current locale. */
  t: Messages;
  /** Localizes demo content (titles, summaries, edge labels); passes other text through. */
  content: {
    (text: string): string;
    (text: string | undefined): string | undefined;
  };
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? loadLocale());

  useEffect(() => {
    applyDocumentLocale(locale);
    document.title = MESSAGES[locale].documentTitle;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    saveLocale(next);
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      locale,
      setLocale,
      t: MESSAGES[locale],
      content: ((text: string | undefined) => localizeText(text, locale)) as I18nValue['content'],
    }),
    [locale, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside <I18nProvider>');
  return value;
}

/**
 * UI strings for components that may also render outside `<I18nProvider>`
 * (e.g. static rendering in tests); falls back to Japanese, the default locale.
 */
export function useMessages(): Messages {
  return useContext(I18nContext)?.t ?? MESSAGES.ja;
}

const LOCALE_LABEL: Record<Locale, { short: string; full: string }> = {
  ja: { short: '日本語', full: '日本語' },
  en: { short: 'EN', full: 'English' },
};

/** Compact segmented toggle for the app header. */
export function LanguageToggle() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div className="lang-toggle" role="group" aria-label={t.header.languageGroup}>
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          className={locale === l ? 'is-on' : ''}
          aria-pressed={locale === l}
          title={LOCALE_LABEL[l].full}
          onClick={() => setLocale(l)}
        >
          {LOCALE_LABEL[l].short}
        </button>
      ))}
    </div>
  );
}
