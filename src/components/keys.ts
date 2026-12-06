import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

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
