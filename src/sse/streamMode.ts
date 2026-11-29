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

/** Mirrors the mode into the URL; pushes a history entry by default for Back/Forward navigation. */
export function writeModeToUrl(mode: StreamMode, options: { push?: boolean } = {}): void {
  const url = new URL(window.location.href);
  if (mode === DEFAULT_STREAM_MODE) url.searchParams.delete('mode');
  else url.searchParams.set('mode', mode);
  url.searchParams.delete('node');
  if (url.toString() === window.location.href) return;
  if (options.push === false) window.history.replaceState(window.history.state, '', url);
  else window.history.pushState(null, '', url);
}
