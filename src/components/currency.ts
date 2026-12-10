import { getDefaultStorage, read, write, type PrefsStorage } from '../layout/panelPrefs.ts';

/** Costs are recorded in USD; JPY is converted on display with a rate the user sets. */
export type Currency = 'USD' | 'JPY';

export const CURRENCIES: readonly Currency[] = ['USD', 'JPY'];

export const DEFAULT_CURRENCY: Currency = 'JPY';

/** Yen per dollar until the user sets their own. */
export const DEFAULT_JPY_RATE = 150;

const CURRENCY_KEY = 'verigraph.currency';
const RATE_KEY = 'verigraph.currencyJpyRate';

export function loadCurrency(storage: PrefsStorage | undefined = getDefaultStorage()): Currency {
  const stored = read(CURRENCY_KEY, storage);
  return stored === 'USD' || stored === 'JPY' ? stored : DEFAULT_CURRENCY;
}

export function saveCurrency(currency: Currency, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(CURRENCY_KEY, currency, storage);
}

/** A rate that is not a positive finite number falls back to the default. */
export function clampRate(rate: number): number {
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_JPY_RATE;
}

export function loadJpyRate(storage: PrefsStorage | undefined = getDefaultStorage()): number {
  const stored = read(RATE_KEY, storage);
  return stored === null || stored.trim() === '' ? DEFAULT_JPY_RATE : clampRate(Number(stored));
}

export function saveJpyRate(rate: number, storage: PrefsStorage | undefined = getDefaultStorage()): boolean {
  return write(RATE_KEY, String(clampRate(rate)), storage);
}

/** Formats a USD amount in the chosen currency: cents for USD, whole yen for JPY. */
export function formatCost(usd: number, currency: Currency, jpyRate: number, locale: string): string {
  const amount = currency === 'JPY' ? usd * jpyRate : usd;
  const digits = currency === 'JPY' ? 0 : 2;
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
}
