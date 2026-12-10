import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { DEFAULT_CURRENCY, DEFAULT_JPY_RATE, clampRate, formatCost, loadCurrency, loadJpyRate, saveCurrency, saveJpyRate, type Currency } from './currency.ts';

export interface CurrencyValue {
  currency: Currency;
  jpyRate: number;
  setCurrency: (currency: Currency) => void;
  setJpyRate: (rate: number) => void;
}

// Outside a provider (static renders, tests) costs use the defaults and the setters are no-ops.
const CurrencyContext = createContext<CurrencyValue>({ currency: DEFAULT_CURRENCY, jpyRate: DEFAULT_JPY_RATE, setCurrency: () => {}, setJpyRate: () => {} });

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrencyState] = useState<Currency>(() => loadCurrency());
  const [jpyRate, setJpyRateState] = useState<number>(() => loadJpyRate());

  const setCurrency = useCallback((next: Currency) => {
    setCurrencyState(next);
    saveCurrency(next);
  }, []);
  const setJpyRate = useCallback((next: number) => {
    setJpyRateState(clampRate(next));
    saveJpyRate(next);
  }, []);

  const value = useMemo<CurrencyValue>(() => ({ currency, jpyRate, setCurrency, setJpyRate }), [currency, jpyRate, setCurrency, setJpyRate]);
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyValue {
  return useContext(CurrencyContext);
}

/** Formats USD amounts in the chosen currency, with the rate used for a tooltip (empty for USD). */
export function useCostFormat(): { cost: (usd: number) => string; rateNote: string } {
  const { currency, jpyRate } = useCurrency();
  const { t, locale } = useI18n();
  return {
    cost: (usd) => formatCost(usd, currency, jpyRate, locale),
    rateNote: currency === 'JPY' ? t.kpis.costRate(jpyRate.toLocaleString(locale)) : '',
  };
}
