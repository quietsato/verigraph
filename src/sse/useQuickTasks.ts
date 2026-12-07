import { useEffect, useState } from 'react';
import type { QuickTask } from '../domain/quickTasks.ts';
import { requestJson, sendJson } from './http.ts';
import { QUICK_TASKS_API_PATH, type QuickTasksInfo } from './protocol.ts';

const CHANGED = 'verigraph:quick-tasks-changed';

/** The user's quick tasks. Saving in one place, such as the settings, updates every other place that shows them. */
export function useQuickTasks(): { info: QuickTasksInfo | null; save: (tasks: QuickTask[]) => Promise<void> } {
  const [info, setInfo] = useState<QuickTasksInfo | null>(null);
  useEffect(() => {
    let live = true;
    // A server without the route, such as an older one, simply has no quick tasks.
    const load = () => void requestJson<QuickTasksInfo>(QUICK_TASKS_API_PATH).then((next) => live && setInfo(next), () => {});
    const onChanged = (e: Event) => setInfo((e as CustomEvent<QuickTasksInfo>).detail);
    load();
    window.addEventListener(CHANGED, onChanged);
    return () => {
      live = false;
      window.removeEventListener(CHANGED, onChanged);
    };
  }, []);
  const save = async (tasks: QuickTask[]) => {
    const next = await sendJson<QuickTasksInfo>('PUT', QUICK_TASKS_API_PATH, { tasks });
    window.dispatchEvent(new CustomEvent<QuickTasksInfo>(CHANGED, { detail: next }));
  };
  return { info, save };
}
