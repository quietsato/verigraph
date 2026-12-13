import { useRef, type MouseEvent } from 'react';

function outside(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const r = event.currentTarget.getBoundingClientRect();
  return event.clientX < r.left || event.clientX >= r.right || event.clientY < r.top || event.clientY >= r.bottom;
}

// A selection or drag that starts inside the dialog must not dismiss it.
export function useBackdropDismiss() {
  const startedOutside = useRef(false);
  return {
    onPointerDown(event: MouseEvent<HTMLDialogElement>) { startedOutside.current = outside(event); },
    onPointerCancel() { startedOutside.current = false; },
    onClick(event: MouseEvent<HTMLDialogElement>) {
      if (event.detail && startedOutside.current && outside(event)) event.currentTarget.close();
      startedOutside.current = false;
    },
  };
}
