import { HardDrive } from 'lucide-react';
import type { DiskStatus } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

/** Rounded down, so the warning never shows more room than there is; MiB under 1 GiB, where GiB would read 0. */
function sizeText(bytes: number): string {
  return bytes < 2 ** 30 ? `${Math.floor(bytes / 2 ** 20)} MiB` : `${Math.floor((bytes / 2 ** 30) * 10) / 10} GiB`;
}

/**
 * Warns while the server's disk runs low or a log line was lost, so the user frees space before
 * writes fail. Absent otherwise: the server sends no status while all is well.
 */
export function HeaderDisk({ disk }: { disk: DiskStatus | undefined }) {
  const { t } = useI18n();
  if (!disk) return null;
  const free = disk.freeBytes === undefined ? undefined : sizeText(disk.freeBytes);
  const label = [t.disk.level[disk.level](free), ...(disk.lostWrites ? [t.disk.lostWrites(disk.lostWrites)] : [])].join('\n');
  return (
    <span className={`header-disk is-${disk.level === 'critical' ? 'critical' : 'warning'}`} role="img" aria-label={label} title={label}>
      <HardDrive />
    </span>
  );
}
