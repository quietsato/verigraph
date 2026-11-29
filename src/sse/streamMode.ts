export type StreamMode = 'live' | 'mock' | 'static';

export const STREAM_MODES: readonly StreamMode[] = ['live', 'mock', 'static'];

export const DEFAULT_STREAM_MODE: StreamMode = 'live';

const isStreamMode = (value: string | null): value is StreamMode =>
  value !== null && (STREAM_MODES as readonly string[]).includes(value);

/** Reads `?mode=live|mock|static`, falling back to the default. */
export function readModeFromUrl(search: string = window.location.search): StreamMode {
  const mode = new URLSearchParams(search).get('mode');
  return isStreamMode(mode) ? mode : DEFAULT_STREAM_MODE;
}

/** Mirrors the mode into the URL without adding a history entry. */
export function writeModeToUrl(mode: StreamMode): void {
  const url = new URL(window.location.href);
  if (mode === DEFAULT_STREAM_MODE) url.searchParams.delete('mode');
  else url.searchParams.set('mode', mode);
  window.history.replaceState(window.history.state, '', url);
}
