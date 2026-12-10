// `verigraph-cli structure-diff`: compares a change with the built-in Projections extractors
// that apply to it, without writing anything into the repository under review.

import { matchesGlob } from 'node:path';

const MAX_SUMMARY_LINES = 40;

/**
 * Candidates from `projections explore --list --json` worth comparing for a change: those that
 * neither run the repository's code (`requiresTrust`) nor need setup first (`needs`), and whose
 * relevance globs match a changed file.
 */
export function pickCandidates(explore, changedFiles) {
  // ponytail: matchesGlob skips dot-directories for `**` (e.g. `.config/package.json`); handle it if such a miss shows up.
  return (explore?.candidates ?? []).filter(
    (c) =>
      !c.requiresTrust &&
      !c.needs?.length &&
      changedFiles.some((file) => (c.definition?.relevance ?? []).some((glob) => matchesGlob(file, glob))),
  );
}

/** The change list from `projections compare` output, capped in length, or null when it found no changes. */
export function compareSummary(stdout) {
  const lines = stdout.split('\n');
  if (lines.some((l) => l.trim() === 'No changes.')) return null;
  const start = lines.findIndex((l) => /^\d+ changes? in /.test(l));
  if (start < 0) return null;
  const changes = lines.slice(start).join('\n').trim().split('\n');
  if (changes.length <= MAX_SUMMARY_LINES) return changes.join('\n');
  return [...changes.slice(0, MAX_SUMMARY_LINES), `… and ${changes.length - MAX_SUMMARY_LINES} more lines`].join('\n');
}

/**
 * Markdown sections, one per candidate whose comparison found changes, with the run's outcome and
 * the number of candidates compared. `run(cmd, args)` returns stdout and throws on failure;
 * `upload(file, alt)` returns image Markdown. A candidate that fails is reported through `warn`
 * and skipped, so the others still come out.
 */
export async function structureDiffSections({ range, pngPath, run, upload, warn }) {
  let explore;
  try {
    explore = JSON.parse(run('projections', ['explore', '--list', '--json']));
  } catch (error) {
    if (error.code === 'ENOENT') return { outcome: 'no-tool', candidates: 0, sections: [] };
    warn(`projections explore failed: ${firstLine(error)}`);
    return { outcome: 'failed', candidates: 0, sections: [] };
  }
  const changed = run('git', ['-c', 'core.quotePath=false', 'diff', '--name-only', range]).split('\n').filter(Boolean);
  const candidates = pickCandidates(explore, changed);
  const sections = [];
  let failed = 0;
  for (const candidate of candidates) {
    try {
      const png = pngPath(candidate.id);
      const summary = compareSummary(run('projections', ['compare', range, '-p', candidate.id, '--png', png]));
      if (!summary) continue;
      const image = await upload(png, `${candidate.title}: ${range}`);
      sections.push(`### ${candidate.title}\n\n\`\`\`\n${summary}\n\`\`\`\n\n${image}`);
    } catch (error) {
      failed += 1;
      warn(`${candidate.id}: ${firstLine(error)}`);
    }
  }
  const outcome = sections.length ? 'drawn' : failed ? 'failed' : candidates.length ? 'no-change' : 'no-candidate';
  return { outcome, candidates: candidates.length, sections };
}

const firstLine = (error) => String(error.stderr || error.message).trim().split('\n')[0];
