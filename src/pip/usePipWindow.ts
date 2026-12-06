import { useCallback, useState } from 'react';

// ponytail: Chrome only (Document Picture-in-Picture). Other browsers are out of scope for now.
declare global {
  interface Window {
    documentPictureInPicture: {
      requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
    };
  }
}

/**
 * The PiP document starts empty, so copy every stylesheet of the opener.
 * Readable sheets are inlined, which covers Vite's dev `<style>` tags and
 * the built `<link>`; a sheet that blocks reading its rules is linked instead.
 */
export function copyStyles(target: Document): void {
  for (const sheet of document.styleSheets) {
    try {
      const style = target.createElement('style');
      style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n');
      target.head.append(style);
    } catch {
      if (!sheet.href) continue;
      const link = target.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      target.head.append(link);
    }
  }
}

/** Opens and closes the always-on-top PiP window. `toggle` must run from a click. */
export function usePipWindow() {
  const [pipWindow, setPipWindow] = useState<Window | null>(null);

  const toggle = useCallback(async () => {
    if (pipWindow) {
      pipWindow.close();
      return;
    }
    const win = await window.documentPictureInPicture.requestWindow({ width: 380, height: 340 });
    copyStyles(win.document);
    win.document.documentElement.lang = document.documentElement.lang;
    win.addEventListener('pagehide', () => setPipWindow(null), { once: true });
    setPipWindow(win);
  }, [pipWindow]);

  return { pipWindow, toggle };
}
