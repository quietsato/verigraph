import { describe, expect, it } from 'vitest';
import { noteLostWrite, readDiskStatus } from '../diskSpace.ts';

describe('readDiskStatus', () => {
  it('sends nothing while the disk has room and no write was lost', () => {
    expect(readDiskStatus('/', 0, 0)).toBeUndefined();
  });

  it('warns under the warning threshold and turns critical under the critical one', () => {
    expect(readDiskStatus('/', Number.MAX_SAFE_INTEGER, 0)?.level).toBe('warning');
    expect(readDiskStatus('/', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)?.level).toBe('critical');
  });

  it('rounds the free space down to the step the header shows, so pages are not told of every block', () => {
    const { freeBytes } = readDiskStatus('/', Number.MAX_SAFE_INTEGER, 0)!;
    expect(freeBytes! % (freeBytes! < 2 ** 30 ? 2 ** 20 : Math.ceil(2 ** 30 / 10))).toBe(0);
  });

  it('reports lost writes even when the disk has room or cannot be read', () => {
    noteLostWrite();
    expect(readDiskStatus('/', 0, 0)).toMatchObject({ level: 'ok', lostWrites: 1 });
    expect(readDiskStatus('/nonexistent-dir', 0, 0)).toEqual({ level: 'ok', lostWrites: 1 });
  });
});
