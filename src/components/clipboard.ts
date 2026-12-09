/**
 * Copies plain text to the clipboard, falling back to an offscreen `<textarea>`
 * and `document.execCommand('copy')` when `navigator.clipboard` is unavailable
 * (e.g. non-HTTPS LAN origins) or rejects.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback below.
    }
  }
  return copyViaTextareaFallback(text);
}

function copyViaTextareaFallback(text: string): boolean {
  if (typeof document === 'undefined' || !document.body || typeof document.execCommand !== 'function') {
    return false;
  }
  const active = document.activeElement as HTMLElement | null;
  // While a modal <dialog> is open, document.body is inert; mount inside the open dialog so focus/select succeed.
  const host =
    active?.closest?.('dialog[open]') ??
    document.querySelector?.('dialog[open]') ??
    document.body;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  // Avoid iOS Safari auto-zoom on focus.
  textarea.style.fontSize = '16px';
  host.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    active?.focus?.({ preventScroll: true });
  }
}
