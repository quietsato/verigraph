import path from 'node:path';
import { fileDraftStore, summarizeDrafts } from './answerDrafter.ts';
import { resolveDataDir } from './persistence.ts';

// How often the hidden answer drafts matched what the user answered, per project.
const file = path.join(resolveDataDir(), 'drafts.jsonl');
const summary = summarizeDrafts(fileDraftStore(file).read());
const rate = ([hit, all]: [number, number]) => (all === 0 ? '-' : `${hit}/${all} (${Math.round((hit / all) * 100)}%)`);
if (Object.keys(summary).length === 0) console.log(`No drafts in ${file} yet.`);
for (const [projectId, s] of Object.entries(summary)) {
  console.log(`${projectId}: drafted ${s.drafted}, matched ${rate([s.matched, s.compared])}; options ${rate(s.byOption)}, free text ${rate(s.byJudge)}; used ${s.tokens} tokens, USD ${s.costUsd.toFixed(2)}`);
  for (const [kind, [draft, first, all]] of Object.entries(s.byKind)) {
    console.log(`  ${kind}: draft ${rate([draft, all])}, always the first option ${rate([first, all])}`);
  }
}
