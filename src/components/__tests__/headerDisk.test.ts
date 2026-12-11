import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DiskStatus } from '../../domain/workspace.ts';
import { I18nProvider } from '../../i18n/I18nContext.tsx';
import { HeaderDisk } from '../HeaderDisk.tsx';

const GIB = 2 ** 30;
const render = (disk: DiskStatus | undefined) =>
  renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'en', children: createElement(HeaderDisk, { disk }) }));

describe('HeaderDisk', () => {
  it('shows nothing while the server sends no status', () => {
    expect(render(undefined)).toBe('');
  });

  it('names the free space alone while no write was lost', () => {
    const html = render({ level: 'warning', freeBytes: 7.46 * GIB, lostWrites: 0 });
    expect(html).toContain('is-warning');
    expect(html).toContain('title="The disk is getting full: 7.4 GiB free"');
  });

  it('names the lost writes alone when the disk has room', () => {
    const html = render({ level: 'ok', freeBytes: 50 * GIB, lostWrites: 1 });
    expect(html).toContain('is-warning');
    expect(html).toContain('50 GiB free on the disk\n1 log line could not be written');
  });

  it('names both, in red, when the disk is almost full and writes were lost', () => {
    const html = render({ level: 'critical', freeBytes: 0.5 * GIB, lostWrites: 3 });
    expect(html).toContain('is-critical');
    expect(html).toContain('512 MiB free. Writes may fail soon\n3 log lines');
  });
});
