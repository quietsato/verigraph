import { useCallback, useEffect, useState } from 'react';
import { copyStyles } from './usePipWindow.ts';

/** Copies the root element's attributes, which carry the theme, font scale, input mode and language. */
function mirrorRoot(from: HTMLElement, to: HTMLElement): void {
  for (const { name } of Array.from(to.attributes)) if (!from.hasAttribute(name)) to.removeAttribute(name);
  for (const { name, value } of Array.from(from.attributes)) to.setAttribute(name, value);
}

/**
 * A plain browser window the details panel is portaled into, for a second monitor.
 * Not saved: a window can only open from a click, so a reload returns the panel to the page.
 */
export function usePopoutWindow() {
  const [popout, setPopout] = useState<Window | null>(null);

  /** Must run from a click, or the popup blocker stops it. */
  const open = useCallback((width: number, height: number) => {
    // An empty URL rather than about:blank, which fires unload at once in Firefox (as VS Code notes).
    const win = window.open('', 'verigraph-panel', `popup,width=${Math.round(width)},height=${Math.round(height)}`);
    if (!win) return;
    // The name finds a window left from before a reload; start it over.
    win.document.head.replaceChildren();
    win.document.body.replaceChildren();
    copyStyles(win.document);
    win.document.title = document.title;
    win.addEventListener('pagehide', () => setPopout(null), { once: true });
    win.focus();
    setPopout(win);
  }, []);

  const close = useCallback(() => popout?.close(), [popout]);

  useEffect(() => {
    if (!popout) return;
    const root = document.documentElement;
    mirrorRoot(root, popout.document.documentElement);
    const observer = new MutationObserver(() => mirrorRoot(root, popout.document.documentElement));
    observer.observe(root, { attributes: true });
    // The panel lives in this tab's React tree, so it cannot outlive the tab.
    const closePopout = () => popout.close();
    window.addEventListener('pagehide', closePopout);
    return () => {
      observer.disconnect();
      window.removeEventListener('pagehide', closePopout);
    };
  }, [popout]);

  return { popout, open, close };
}
