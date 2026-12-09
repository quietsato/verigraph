import { describe, expect, it } from 'vitest';
import type { Preset } from '../../domain/presets.ts';
import { activePresetCount, deliveredChars } from '../PresetsPanel.tsx';

const preset = (id: string, text: string, when: string, projects: string[], enabled = true): Preset => ({
  id,
  text,
  when,
  projects,
  enabled,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

describe('deliveredChars', () => {
  const presets = [
    preset('P1', 'abcd', 'ef', []),
    preset('P2', 'xyz', '', ['demo']),
    preset('P3', 'other', '', ['elsewhere']),
    preset('P4', 'paused', '', [], false),
    { ...preset('P5', 'archived', '', []), archivedAt: '2026-01-02T00:00:00.000Z' },
  ];

  it('counts text and when of the enabled presets that reach the project', () => {
    expect(deliveredChars(presets, 'demo')).toBe(9);
  });

  it('counts every enabled preset when no project is open', () => {
    expect(deliveredChars(presets, undefined)).toBe(14);
  });

  it('leaves archived presets out of the tab count', () => {
    expect(activePresetCount(presets, 'demo')).toBe(2);
  });
});
