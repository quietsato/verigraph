import { describe, expect, it } from 'vitest';
import { resumeCommand } from '../workspace.ts';

describe('resumeCommand', () => {
  it('builds per-client commands and quotes the directory for the shell', () => {
    expect(resumeCommand({ client: 'antigravity', sessionId: '6e01dd1d-8da0' })).toBe('agy --conversation 6e01dd1d-8da0');
    expect(resumeCommand({ client: 'claude-code', sessionId: 'b029-08b9', cwd: "/work/it's here" })).toBe(
      `cd '/work/it'\\''s here' && claude --resume b029-08b9`,
    );
  });

  it('returns undefined when the command cannot be built safely', () => {
    expect(resumeCommand(undefined)).toBeUndefined();
    expect(resumeCommand({ client: 'claude-code', sessionId: 'b029' })).toBeUndefined();
    expect(resumeCommand({ client: 'antigravity', sessionId: 'x; rm -rf ~' })).toBeUndefined();
  });
});
