import { useSyncExternalStore } from 'react';

/**
 * Narrow screens such as phones and portrait tablets. Keep in step with the
 * `@media (max-width: 820px)` blocks in the stylesheets.
 */
export const COMPACT_QUERY = '(max-width: 820px)';

/** Whether `query` matches now, re-rendering when it starts or stops matching. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener('change', onChange);
      return () => list?.removeEventListener('change', onChange);
    },
    () => window.matchMedia?.(query).matches ?? false,
  );
}

/** Whether the screen is narrow right now, for state that only picks its starting value from it. */
export function isCompactNow(): boolean {
  return typeof window !== 'undefined' && (window.matchMedia?.(COMPACT_QUERY).matches ?? false);
}
