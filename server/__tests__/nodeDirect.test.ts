import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const serverDir = fileURLToPath(new URL('..', import.meta.url));

// The server runs on Node's type stripping, which needs explicit `.ts` extensions and
// erasable syntax only. Vite and tsc accept extensionless imports, so only Node catches them.
describe('server modules on plain Node', () => {
  it('import without a bundler', () => {
    // main.ts starts a server on import; main.test.ts runs it in a temporary data dir instead.
    const modules = readdirSync(serverDir).filter((f) => f.endsWith('.ts') && f !== 'main.ts');
    const code = modules.map((f) => `await import(${JSON.stringify(new URL(f, `file://${serverDir}`).href)});`).join('\n');
    expect(() => execFileSync(process.execPath, ['--input-type=module', '-e', code], { stdio: 'pipe' })).not.toThrow();
  });
});
