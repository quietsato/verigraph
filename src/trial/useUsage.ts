import { useEffect, useState } from 'react';
import { add, clock, type Stage, type Usage, type View } from './usage.ts';

// The caller keys this component by investigation. Only aggregate counters
// survive a reload; no graph content, input events or timestamps are logged.
export function useUsage(scope: string, stage: Stage | null, view: View, inspecting: boolean) {
  const key = 'verigraph.trial.usage.' + scope;
  const [enabled, setEnabled] = useState(() => {
    try { return sessionStorage.getItem('verigraph.trial.record') === 'yes'; } catch { return false; }
  });
  const [usage] = useState<Usage>(() => {
    try {
      const data = JSON.parse(sessionStorage.getItem(key) ?? '{}');
      return data && typeof data === 'object' ? data : {};
    } catch { return {}; }
  });
  const [timer] = useState(() => clock(usage, performance.now()));
  const [snapshot, setSnapshot] = useState<Usage>({});
  const [volatile, setVolatile] = useState(false);
  function save() {
    try { sessionStorage.setItem(key, JSON.stringify(usage)); } catch { setVolatile(true); }
  }
  function read() {
    timer.flush(performance.now());
    setSnapshot(structuredClone(usage));
  }
  useEffect(() => {
    if (!enabled || !stage || inspecting) return;
    const active = () => document.visibilityState === 'visible' && document.hasFocus();
    const update = () => timer.switch(performance.now(), active() ? stage : null, view);
    const activity = () => { if (active()) timer.activity(performance.now()); };
    const focus = () => { update(); activity(); };
    const stop = () => { timer.switch(performance.now(), null, view); save(); };
    update();
    const input = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
    for (const name of input) window.addEventListener(name, activity, { capture: true, passive: true });
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', focus);
    window.addEventListener('blur', stop);
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', focus);
    return () => {
      stop();
      for (const name of input) window.removeEventListener(name, activity, true);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', focus);
      window.removeEventListener('blur', stop);
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('pageshow', focus);
    };
  }, [enabled, stage, view, inspecting, timer, key]);
  return {
    enabled, snapshot, read, volatile,
    toggle() {
      try { sessionStorage.setItem('verigraph.trial.record', enabled ? 'no' : 'yes'); } catch { setVolatile(true); }
      timer.activity(performance.now());
      setEnabled(!enabled);
    },
    pick(next: View) {
      if (enabled && stage && next !== view) add(usage, stage, next, 0, 1);
    },
    clear() {
      for (const k of Object.keys(usage)) delete usage[k as Stage];
      save();
      read();
    },
  };
}
