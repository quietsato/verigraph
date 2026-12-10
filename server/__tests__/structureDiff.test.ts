import { describe, expect, it } from 'vitest';
import { compareSummary, pickCandidates, structureDiffSections } from '../../scripts/structureDiff.mjs';

const candidates = [
  { id: 'openapi', title: 'OpenAPI', definition: { relevance: ['openapi.json'] } },
  { id: 'deps', title: 'Deps', definition: { relevance: ['**/package.json'] } },
  { id: 'go', title: 'Go', requiresTrust: true, definition: { relevance: ['**/*.go'] } },
  { id: 'ts', title: 'TS', needs: [{ kind: 'install' }], definition: { relevance: ['**/*.ts'] } },
];

describe('pickCandidates', () => {
  it('keeps only candidates that need no trust or setup and match a changed file', () => {
    const ids = (files: string[]) => pickCandidates({ candidates }, files).map((c) => c.id);
    expect(ids(['openapi.json', 'web/package.json', 'main.go', 'src/a.ts'])).toEqual(['openapi', 'deps']);
    expect(ids(['README.md'])).toEqual([]);
  });
});

describe('compareSummary', () => {
  it('returns the change list without the header, caps its length, and is null when nothing changed', () => {
    expect(compareSummary('OpenAPI\nComparing commit a with commit b.\n2 changes in 1 step: 2 added.\n\nStep 1 of 1 (add)\n  Added entity X\n')).toBe(
      '2 changes in 1 step: 2 added.\n\nStep 1 of 1 (add)\n  Added entity X',
    );
    const long = compareSummary(`50 changes in 1 step: 50 added.\n${Array.from({ length: 50 }, (_, i) => `  Added entity ${i}`).join('\n')}`)!.split('\n');
    expect(long).toHaveLength(41);
    expect(long.at(-1)).toBe('… and 11 more lines');
    expect(compareSummary('Deps\n\nNo changes.\n')).toBeNull();
  });
});

describe('structureDiffSections', () => {
  it('skips a candidate whose comparison fails and still returns the others', async () => {
    const warnings: string[] = [];
    const run = (cmd: string, args: string[]) => {
      if (cmd === 'git') return 'openapi.json\npackage.json\n';
      if (args[0] === 'explore') return JSON.stringify({ candidates });
      if (args.includes('openapi')) throw Object.assign(new Error('exit 1'), { stderr: 'compare broke\nmore' });
      return '1 change in 1 step: 1 added.\n  Added entity left-pad\n';
    };
    const result = await structureDiffSections({ range: 'a...b', pngPath: (id) => `/tmp/${id}.png`, run, upload: async (f) => `![x](${f})`, warn: (m) => warnings.push(m) });
    expect(result.outcome).toBe('drawn');
    expect(result.candidates).toBe(2);
    expect(result.sections).toEqual(['### Deps\n\n```\n1 change in 1 step: 1 added.\n  Added entity left-pad\n```\n\n![x](/tmp/deps.png)']);
    expect(warnings).toEqual(['openapi: compare broke']);
  });

  it('returns nothing and stays quiet when projections is not installed', async () => {
    const warnings: string[] = [];
    const run = () => {
      throw Object.assign(new Error('spawn projections ENOENT'), { code: 'ENOENT' });
    };
    expect(await structureDiffSections({ range: 'a...b', pngPath: () => '', run, upload: async () => '', warn: (m) => warnings.push(m) })).toEqual({ outcome: 'no-tool', candidates: 0, sections: [] });
    expect(warnings).toEqual([]);
  });

  it('tells apart no candidate, no change and every comparison failing', async () => {
    const outcome = async (changed: string, compare: () => string) =>
      (
        await structureDiffSections({
          range: 'a...b',
          pngPath: () => '',
          run: (cmd, args) => (cmd === 'git' ? changed : args[0] === 'explore' ? JSON.stringify({ candidates }) : compare()),
          upload: async () => '',
          warn: () => {},
        })
      ).outcome;
    expect(await outcome('README.md\n', () => '')).toBe('no-candidate');
    expect(await outcome('openapi.json\n', () => 'OpenAPI\n\nNo changes.\n')).toBe('no-change');
    expect(
      await outcome('openapi.json\n', () => {
        throw new Error('exit 1');
      }),
    ).toBe('failed');
  });
});
