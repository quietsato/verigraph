import { execFile } from 'node:child_process';

export interface RunCommandOptions {
  timeoutMs: number;
  maxBuffer?: number;
  cwd?: string;
  /** Written to the command's stdin, which is then closed. */
  input?: string;
}

/** Runs `bin` and resolves its stdout; rejects with stderr as the message, keeping the error's code so ENOENT says the command is not installed. */
export const runCommand = (bin: string, args: string[], { timeoutMs, maxBuffer, cwd, input }: RunCommandOptions): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = execFile(bin, args, { timeout: timeoutMs, ...(maxBuffer ? { maxBuffer } : {}), ...(cwd ? { cwd } : {}) }, (error, stdout, stderr) =>
      error ? reject(Object.assign(new Error(stderr.trim() || error.message), { code: error.code })) : resolve(stdout),
    );
    if (input !== undefined) child.stdin?.end(input);
  });
