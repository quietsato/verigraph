import { useCallback, useEffect, useState } from 'react';
import type { Preset, PresetInput, PresetSuggestion } from '../domain/presets.ts';
import { PRESET_SUGGESTIONS_API_PATH, PRESETS_API_PATH } from './protocol.ts';
import { requestJson, sendJson } from './http.ts';

const presetPath = (id: string) => `${PRESETS_API_PATH}/${encodeURIComponent(id)}`;
const suggestionPath = (id: string) => `${PRESET_SUGGESTIONS_API_PATH}/${encodeURIComponent(id)}`;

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
  /** Suggestions agents made that wait for the user; empty until the first load. */
  suggestions: PresetSuggestion[];
  /** Turns a suggestion into a preset, with the user's edits if any. */
  adopt: (id: string, edits?: PresetInput) => Promise<Preset | null>;
  reject: (id: string) => Promise<boolean>;
}

/**
 * The user's presets as the server holds them; only the UI writes them.
 * `revision` comes from the workspace stream and changes whenever presets or
 * suggestions change on the server, e.g. when an agent proposes one.
 */
export function usePresets(revision?: number): PresetsState {
  const [presets, setPresets] = useState<Preset[] | null>(null);
  const [suggestions, setSuggestions] = useState<PresetSuggestion[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setLoadFailed(false);
    requestJson<{ presets: Preset[]; suggestions?: PresetSuggestion[] }>(PRESETS_API_PATH)
      .then((body) => {
        if (!live) return;
        setPresets(body.presets);
        setSuggestions(body.suggestions ?? []);
      })
      .catch(() => live && setLoadFailed(true));
    return () => {
      live = false;
    };
  }, [attempt, revision]);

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

  const adopt = useCallback(async (id: string, edits: PresetInput = {}) => {
    try {
      const { preset } = await sendJson<{ preset: Preset }>('POST', `${suggestionPath(id)}/accept`, edits);
      setPresets((list) => [...(list ?? []), preset]);
      setSuggestions((list) => list.filter((s) => s.id !== id));
      return preset;
    } catch {
      return null;
    }
  }, []);

  const reject = useCallback(async (id: string) => {
    try {
      await sendJson('POST', `${suggestionPath(id)}/reject`, {});
      setSuggestions((list) => list.filter((s) => s.id !== id));
      return true;
    } catch {
      return false;
    }
  }, []);

  return { presets, loadFailed, reload: () => setAttempt((n) => n + 1), create, update, setEnabled, remove, suggestions, adopt, reject };
}
