import { statfsSync } from 'node:fs';
import type { DiskStatus } from '../src/domain/workspace.ts';

const GIB = 2 ** 30;

// ponytail: one count for the whole process, as stores are created per call; per-file counts if the tooltip needs them.
let lostWrites = 0;

/** Counts a line that could not be written and is lost, e.g. on a full disk. */
export function noteLostWrite(): void {
  lostWrites++;
}

/**
 * The free space of the volume holding `dir` and the writes lost since the
 * server started, or undefined while there is nothing to warn about. The
 * thresholds are absolute, as a percentage of a large disk leaves too much
 * room.
 */
export function readDiskStatus(dir: string, warningBytes = 10 * GIB, criticalBytes = 2 * GIB): DiskStatus | undefined {
  let freeBytes: number;
  try {
    const stats = statfsSync(dir);
    freeBytes = stats.bavail * stats.bsize;
  } catch {
    return lostWrites ? { level: 'ok', lostWrites } : undefined;
  }
  const level = freeBytes < criticalBytes ? 'critical' : freeBytes < warningBytes ? 'warning' : 'ok';
  if (level === 'ok' && !lostWrites) return undefined;
  // Rounded down to the step the header shows, so a page is told only when what it shows changes.
  const step = freeBytes < GIB ? 2 ** 20 : Math.ceil(GIB / 10); // whole bytes, and never shown one step lower
  return { level, freeBytes: Math.floor(freeBytes / step) * step, lostWrites };
}
