/** Graph version of the last Markdown copy, per investigation, so the next copy can be a diff since then. */
const key = (projectId: string, investigationId: string) =>
  `verigraph.mdExport.since:${projectId}/${investigationId}`;

export function readMarkdownCheckpoint(
  projectId: string,
  investigationId: string,
): number | null {
  try {
    const raw = window.localStorage.getItem(key(projectId, investigationId));
    return raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
}

/** Moves the checkpoint to `version`; with `from`, only when it is still there. */
export function advanceMarkdownCheckpoint(
  projectId: string,
  investigationId: string,
  version: number,
  from?: number,
): void {
  if (
    from !== undefined &&
    readMarkdownCheckpoint(projectId, investigationId) !== from
  )
    return;
  try {
    window.localStorage.setItem(
      key(projectId, investigationId),
      String(version),
    );
  } catch {
    // Storage can be unavailable in private browsing; ignore.
  }
}
