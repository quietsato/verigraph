import { describe, expect, it } from 'vitest';
import { runCommand } from '../runCommand.ts';

describe('runCommand', () => {
  it('passes input on stdin and resolves stdout', async () => {
    await expect(runCommand(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], { timeoutMs: 10_000, input: 'hello' })).resolves.toBe('hello');
  });

  it('rejects with stderr as the message', async () => {
    await expect(runCommand(process.execPath, ['-e', 'console.error(" boom ");process.exit(1)'], { timeoutMs: 10_000 })).rejects.toThrow(/^boom$/);
  });

  it('keeps ENOENT on the error when the command is missing', async () => {
    await expect(runCommand('verigraph-no-such-command', [], { timeoutMs: 10_000 })).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
