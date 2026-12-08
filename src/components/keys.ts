import { useEffect, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';

/**
 * True while an IME is composing: the key belongs to the conversion, not to the form or dialog.
 * Takes a DOM or a React event. keyCode 229 covers Safari, which ends composition before keydown.
 */
export function isImeKey(e: Pick<KeyboardEvent, 'isComposing' | 'keyCode'> | Pick<ReactKeyboardEvent, 'nativeEvent' | 'keyCode'>): boolean {
  return ('nativeEvent' in e ? e.nativeEvent.isComposing : e.isComposing) || e.keyCode === 229;
}

/** True for the platform's submit chord: Cmd+Enter on macOS, Ctrl+Enter elsewhere. */
export function isSubmitChord(e: Pick<ReactKeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'nativeEvent' | 'keyCode'>): boolean {
  return e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !isImeKey(e);
}

/** True for the submit chord with Shift, which keeps an answer as a draft instead of sending it. */
export function isDraftChord(e: Pick<ReactKeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'nativeEvent' | 'keyCode'>): boolean {
  return isSubmitChord(e) && e.shiftKey;
}

/**
 * Closes a popover on Escape or on a pointer press outside `ref`, while `enabled`. `ignore` is a
 * selector for what also counts as inside, e.g. the toggle that closes it on its own. Listens on the
 * document the popover is in, which may be another window's.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, onDismiss: () => void, { enabled = true, ignore }: { enabled?: boolean; ignore?: string } = {}): void {
  useEffect(() => {
    if (!enabled) return;
    const doc = ref.current?.ownerDocument ?? document;
    const onKey = (e: KeyboardEvent) => {
      // Ignore Escape that cancels an IME conversion, e.g. in a search box.
      if (e.key === 'Escape' && !isImeKey(e)) onDismiss();
    };
    const onPointerDown = (e: PointerEvent) => {
      // Not instanceof: a node of another window is not an instance of this window's Node.
      const target = e.target as Element | null;
      if (!target || ref.current?.contains(target) || (ignore && target.closest?.(ignore))) return;
      onDismiss();
    };
    doc.addEventListener('keydown', onKey);
    doc.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [ref, onDismiss, enabled, ignore]);
}
