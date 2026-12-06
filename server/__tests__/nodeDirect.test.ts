import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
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

  // The server shares the domain model with the UI but must not pull in UI code. Packages are
  // listed one by one, so adding a dependency to the server is a visible decision.
  it('reach only the shared parts of src/', () => {
    const repo = path.resolve(serverDir, '..');
    const allowed = ['src/domain/', 'src/sse/protocol.ts', 'src/agent/', 'src/data/demoReferences.ts', 'src/graph/search.ts'];
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'/gm)) {
        if (spec!.startsWith('.')) visit(path.resolve(path.dirname(file), spec!));
        else expect(spec, `${path.relative(repo, file)} imports a package`).toMatch(/^(node:|zod$|@modelcontextprotocol\/(server|node)$)/);
      }
    };
    visit(path.join(serverDir, 'main.ts'));
    const outside = [...seen]
      .map((f) => path.relative(repo, f))
      .filter((f) => f.startsWith('src/') && !allowed.some((a) => f.startsWith(a)));
    expect(outside).toEqual([]);
  });
});
