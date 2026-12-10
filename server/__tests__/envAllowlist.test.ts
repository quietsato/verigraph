import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BEHAVIOR_ENV } from '../behaviorSettings.ts';

/** The only environment variables the server may read besides the behavior settings' ones, each with why it cannot be a setting. */
const ALLOWED: Record<string, 'secret' | 'read at start'> = {
  VERIGRAPH_DATA_DIR: 'read at start',
  VERIGRAPH_HOST: 'read at start',
  VERIGRAPH_PORT: 'read at start',
  VERIGRAPH_ALLOWED_HOSTS: 'read at start',
  VERIGRAPH_USAGE_DIR: 'read at start',
  VERIGRAPH_CLAUDE_PROJECTS_DIR: 'read at start',
  HERDR_WORKSPACE_ID: 'read at start',
  VERIGRAPH_INVARIANTS_ENFORCE_CODES: 'read at start',
  TYPESAFE_API_KEY: 'secret',
  VERIGRAPH_AGENT_VIEW_PASSWORD: 'secret',
  GITHUB_TOKEN: 'secret',
  GH_TOKEN: 'secret',
};

const serverDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sources = readdirSync(serverDir, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.split(path.sep).includes('__tests__'))
  .map((file) => ({ file, text: readFileSync(path.join(serverDir, file), 'utf8') }));

describe('environment variables the server reads', () => {
  it('are only secrets, values read at start, and the behavior settings', () => {
    const allowed = new Set([...Object.keys(ALLOWED), ...Object.values(BEHAVIOR_ENV)]);
    const unknown = sources.flatMap(({ file, text }) =>
      [...text.matchAll(/\benv(?:\.|\?\.)([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]!).filter((name) => !allowed.has(name)).map((name) => `${name} in server/${file}`),
    );
    expect(
      unknown,
      'A setting that changes what the server does belongs in the UI settings: add it to BehaviorSettings and server/behaviorSettings.ts. Add a variable to ALLOWED here only for a secret or a value read at start.',
    ).toEqual([]);
  });

  it('are read by name, so the check above sees every one', () => {
    const dynamic = sources.filter(({ file, text }) => file !== 'behaviorSettings.ts' && /\benv\[/.test(text)).map(({ file }) => `server/${file}`);
    expect(dynamic, 'Read environment variables as process.env.NAME').toEqual([]);
    // process.env handed on whole goes only to functions that read it by name as \`env.NAME\`.
    const handedOn = new Set(['main.ts:behaviorFromEnv(process.env)', 'persistence.ts:env: NodeJS.ProcessEnv = process.env)']);
    const whole = sources.flatMap(({ file, text }) =>
      [...text.matchAll(/.{0,40}\bprocess\.env\b(?!\??\.[A-Za-z_])\)?/g)]
        .map((m) => `${file}:${m[0].replace(/^.*?(?=\w+\(process|env: NodeJS)/, '')}`)
        .filter((use) => !handedOn.has(use)),
    );
    expect(whole, 'Read environment variables as process.env.NAME, not by destructuring or through an alias').toEqual([]);
  });
});
