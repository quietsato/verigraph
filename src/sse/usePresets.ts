import { useCallback, useEffect, useState } from 'react';
import type { Preset, PresetInput } from '../domain/presets.ts';
import { PRESETS_API_PATH } from './protocol.ts';
import { requestJson, sendJson } from './http.ts';

const presetPath = (id: string) => `${PRESETS_API_PATH}/${encodeURIComponent(id)}`;

export interface PresetsState {
  /** null until the first load succeeds. */
  presets: Preset[] | null;
  loadFailed: boolean;
  reload: () => void;
  /** Each write resolves to the server's copy, or null when it failed and nothing changed. */
  create: (input: PresetInput) => Promise<Preset | null>;
  update: (id: string, patch: PresetInput) => Promise<Preset | null>;
  /** Flips the switch at once and puts it back if the server refuses. */
  setEnabled: (id: string, enabled: boolean) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
}

/** The user's presets as the server holds them; only the UI writes them. */
export function usePresets(): PresetsState {
  const [presets, setPresets] = useState<Preset[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setLoadFailed(false);
    requestJson<{ presets: Preset[] }>(PRESETS_API_PATH)
      .then((body) => live && setPresets(body.presets))
      .catch(() => live && setLoadFailed(true));
    return () => {
      live = false;
    };
  }, [attempt]);

  const replace = (preset: Preset) => setPresets((list) => (list ?? []).map((p) => (p.id === preset.id ? preset : p)));

  const create = useCallback(async (input: PresetInput) => {
    try {
      const { preset } = await sendJson<{ preset: Preset }>('POST', PRESETS_API_PATH, input);
      setPresets((list) => [...(list ?? []), preset]);
      return preset;
    } catch {
      return null;
    }
  }, []);

  const update = useCallback(async (id: string, patch: PresetInput) => {
    try {
      const { preset } = await sendJson<{ preset: Preset }>('PATCH', presetPath(id), patch);
      replace(preset);
      return preset;
    } catch {
      return null;
    }
  }, []);

  const setEnabled = useCallback(async (id: string, enabled: boolean) => {
    setPresets((list) => (list ?? []).map((p) => (p.id === id ? { ...p, enabled } : p)));
    try {
      const { preset } = await sendJson<{ preset: Preset }>('PATCH', presetPath(id), { enabled });
      replace(preset);
      return true;
    } catch {
      setPresets((list) => (list ?? []).map((p) => (p.id === id ? { ...p, enabled: !enabled } : p)));
      return false;
    }
  }, []);

  const remove = useCallback(async (id: string) => {
    try {
      await sendJson('DELETE', presetPath(id));
      setPresets((list) => (list ?? []).filter((p) => p.id !== id));
      return true;
    } catch {
      return false;
    }
  }, []);

  return { presets, loadFailed, reload: () => setAttempt((n) => n + 1), create, update, setEnabled, remove };
}
