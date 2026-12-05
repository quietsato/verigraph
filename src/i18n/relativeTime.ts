import type { Locale } from './locale.ts';

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
  ['second', 1000],
];

/** "3 minutes ago" / "3 分前" for an ISO timestamp; the raw string when it does not parse. */
export function formatRelativeTime(iso: string, locale: Locale, now: number = Date.now()): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return iso;
  const diff = time - now;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms || unit === 'second') return format.format(Math.round(diff / ms), unit);
  }
  return iso;
}

/** "12 min" / "12 分": time elapsed since an ISO timestamp, in its largest whole unit, never below one minute. */
export function formatElapsed(iso: string, locale: Locale, now: number = Date.now()): string {
  const elapsed = Math.max(now - new Date(iso).getTime(), 60_000);
  const [unit, ms] = UNITS.find(([, ms]) => elapsed >= ms)!;
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(Math.floor(elapsed / ms));
}
