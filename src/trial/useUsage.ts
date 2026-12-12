import { useEffect, useMemo, useState } from 'react';
import { add, clock, type Stage, type Usage, type View } from './usage.ts';

// Each investigation has a separate clock. Only aggregate counters
// survive a reload; no graph content, input events or timestamps are logged.
export function useUsage(scope: string | null, stage: Stage | null, view: View | null, inspecting: boolean) {
  const key = 'verigraph.trial.usage.' + scope;
  const [enabled, setEnabled] = useState(() => {
    try { return sessionStorage.getItem('verigraph.trial.record') === 'yes'; } catch { return false; }
  });
  const usage = useMemo<Usage>(() => {
    if (!scope) return {};
    try {
      const data = JSON.parse(sessionStorage.getItem(key) ?? '{}');
      return data && typeof data === 'object' ? data : {};
    } catch { return {}; }
  }, [key, scope]);
  const timer = useMemo(() => clock(usage, performance.now()), [usage]);
  const [snapshot, setSnapshot] = useState<Usage>({});
  const [volatile, setVolatile] = useState(false);
  function save() {
    try { sessionStorage.setItem(key, JSON.stringify(usage)); } catch { setVolatile(true); }
  }
  useEffect(() => {
    if (!scope || !view) return;
    if (inspecting) {
      // Include the interval flushed by the previous effect on opening settings.
      setSnapshot(structuredClone(usage));
      return;
    }
    if (!enabled || !stage) return;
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
  }, [enabled, stage, view, inspecting, timer, key, scope, usage]);
  return {
    enabled, snapshot, volatile,
    toggle(next: boolean) {
      try { sessionStorage.setItem('verigraph.trial.record', next ? 'yes' : 'no'); } catch { setVolatile(true); }
      timer.activity(performance.now());
      setEnabled(next);
    },
    pick(next: View) {
      if (enabled && stage && view && !inspecting && next !== view) add(usage, stage, next, 0, 1);
    },
    clear() {
      for (const k of Object.keys(usage)) delete usage[k as Stage];
      save();
      setSnapshot({});
    },
  };
}
