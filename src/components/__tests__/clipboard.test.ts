import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from '../clipboard.ts';

const originalNavigator = globalThis.navigator;
const originalDocument = globalThis.document;

afterEach(() => {
  Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true, writable: true });
  vi.restoreAllMocks();
});

function mockDocument(execResult: boolean) {
  const appended: Record<string, unknown>[] = [];
  const fakeTextarea = {
    value: '',
    style: {} as Record<string, string>,
    setAttribute: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
    remove: vi.fn(),
  };
  const execCommand = vi.fn(() => execResult);
  Object.defineProperty(globalThis, 'document', {
    value: {
      activeElement: null,
      body: { appendChild: (el: Record<string, unknown>) => appended.push(el) },
      createElement: () => fakeTextarea,
      execCommand,
    },
    configurable: true,
    writable: true,
  });
  return { fakeTextarea, execCommand, appended };
}

describe('copyTextToClipboard', () => {
  it('uses navigator.clipboard.writeText when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText } },
      configurable: true,
      writable: true,
    });
    expect(await copyTextToClipboard('# Hello')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('# Hello');
  });

  it('falls back to textarea + execCommand when navigator.clipboard is absent (non-HTTPS LAN)', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
    const { fakeTextarea, execCommand } = mockDocument(true);

    expect(await copyTextToClipboard('# LAN copy')).toBe(true);
    expect(fakeTextarea.value).toBe('# LAN copy');
    expect(fakeTextarea.setSelectionRange).toHaveBeenCalledWith(0, '# LAN copy'.length);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(fakeTextarea.remove).toHaveBeenCalled();
  });

  it('falls back to execCommand when navigator.clipboard.writeText rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText } },
      configurable: true,
      writable: true,
    });
    const { execCommand } = mockDocument(true);

    expect(await copyTextToClipboard('fallback text')).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('mounts the fallback textarea inside an open modal dialog so it is not inert', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
    const dialogChildren: unknown[] = [];
    const fakeDialog = { appendChild: (el: unknown) => dialogChildren.push(el) };
    const { fakeTextarea, execCommand } = mockDocument(true);
    Object.defineProperty(globalThis, 'document', {
      value: {
        activeElement: { closest: (sel: string) => (sel === 'dialog[open]' ? fakeDialog : null) },
        body: { appendChild: vi.fn() },
        querySelector: () => null,
        createElement: () => fakeTextarea,
        execCommand,
      },
      configurable: true,
      writable: true,
    });

    expect(await copyTextToClipboard('# Inside dialog')).toBe(true);
    expect(dialogChildren).toEqual([fakeTextarea]);
  });

  it('returns false when both Clipboard API and execCommand fail', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
    mockDocument(false);

    expect(await copyTextToClipboard('blocked')).toBe(false);
  });
});
