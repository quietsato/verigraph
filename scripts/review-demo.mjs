// Repeatable, fictional decision and follow-up. Never attach to a user's running server.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const dir = mkdtempSync(join(tmpdir(), 'verigraph-review-'));
const server = spawn(process.execPath, ['server/main.ts'], {
  env: { ...process.env, VERIGRAPH_PRESET_EXTRACT_HOURS: '0', VERIGRAPH_HOST: '127.0.0.1', VERIGRAPH_PORT: '', VERIGRAPH_DATA_DIR: dir,
    VERIGRAPH_USAGE_DIR: join(dir, 'usage'), VERIGRAPH_CLAUDE_PROJECTS_DIR: join(dir, 'projects') },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const closed = new Promise(resolve => server.once('close', resolve));
const stop = () => server.kill('SIGTERM');
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
const input = createInterface({ input: process.stdin });
input.once('SIGINT', stop);
try {
  const file = join(dir, 'server.json');
  for (let i = 0; i < 100 && !existsSync(file) && server.exitCode === null; i++) await delay(100);
  if (!existsSync(file)) throw new Error('Review demo server failed to start');
  const { url } = JSON.parse(readFileSync(file, 'utf8'));
  const cli = (...args) => execFileSync(process.execPath, ['scripts/verigraph-cli.mjs', '--url', url,
    '--actor', 'demo-review', '--project', 'demo', ...args], { encoding: 'utf8' });
  const run = (...args) => cli('--investigation', 'layout', ...args);
  cli('create-investigation', '--id', 'layout', '--title', '【架空の比較】グラフを常に表示するべきか');
  run('add-objective', '--id', 'O1', '--title', '結論の弱点を見落としにくい配置を選ぶ',
    '--done-when', '初見の人が反証と判断を変える条件を説明できる', '--constraint', '読解速度より説明の正確さを優先する');
  run('add-hypothesis', '--id', 'H1', '--from', 'O1', '--title', '分割なら反証を見落としにくい');
  run('add-hypothesis', '--id', 'H2', '--from', 'O1', '--title', '文書だけでも反証を追える');
  run('add-hypothesis', '--id', 'H3', '--from', 'O1', '--title', '配色が読みやすさを左右する');
  run('add-evidence', '--id', 'E1', '--title', '初回は分割でのみ反証に気づいた', '--supports', 'H1',
    '--refutes', 'H2', '--source', '架空の比較試験・初回', '--detail', '同じ人が文書、分割の順に同じ調査を読んだ。');
  run('add-evidence', '--id', 'E2', '--title', '文書でも仮説の参照を開けた', '--supports', 'H2',
    '--source', '架空の操作記録', '--summary', '仮説まで移動できた。');
  for (const id of ['H1', 'H2']) run('set-status', '--id', id, '--status', 'inconclusive');
  run('add-conclusion', '--id', 'C1',
    '--from', 'H1:見落としが減るか分からず、本文の幅を狭めてまで分割を既定にする理由が弱い。,H2:文書でも仮説をたどれるため、分割が必須とは言えない。',
    '--title', '分割表示で反証の見落としが減るかは分からない',
    '--summary', '分割なら関係を見比べやすいが、本文の幅が狭くなる。文書でも仮説をたどれるため、初回の結果だけでは読み幅を犠牲にする理由が弱い。',
    '--detail', '文書では全体像の確認に操作が増える。グラフ中心では長い論拠を読みづらい。別の事例で順序を入れ替えても分割で反証の見落としが減るなら、既定を見直す。');
  run('add-decision', '--from', 'C1', '--title', '初読時は文書を開く', '--decider', 'human',
    '--decider-name', '製品担当者', '--priority', '長い論拠を続けて読めること',
    '--summary', '反証の見落としに差があるか分からないため、まず本文の幅を確保する。',
    '--tradeoff', '全体像を見るにはグラフを開く操作が増える。',
    '--alternatives', 'グラフ中心の表示は長い論拠を読む欄が狭いため見送った。',
    '--deferred', '初読時も分割を既定にするかは保留。', '--revisit', '初見の参加者で順序を変えても見落としが減る場合。');
  run('add-decision', '--from', 'C1', '--title', '検証時は分割で開く', '--decider', 'human',
    '--decider-name', '製品担当者', '--priority', '対応する仮説と証拠を見比べること',
    '--summary', '検証時は参照先との往復が多く、同じ画面で関係を追いたい。', '--tradeoff', '本文が折り返される。');
  cli('create-investigation', '--id', 'recovery', '--title', '【架空の障害】暫定対処後に決済失敗が増えた');
  const recovery = (...args) => cli('--investigation', 'recovery', ...args);
  recovery('add-hypothesis', '--title', '再試行中に接続を占有している');
  recovery('add-evidence', '--title', '再試行の待機中に接続を保持', '--supports', 'H1', '--source', '架空のスタック記録');
  recovery('set-status', '--id', 'H1', '--status', 'validated');
  recovery('add-conclusion', '--from', 'H1:接続が返却されず後続処理が待たされる', '--title', '再試行中に接続が枯渇した',
    '--summary', '接続枯渇を確認した時点では、決済の完了率への影響は不明だった。');
  recovery('add-decision', '--from', 'C1', '--decider', 'ai', '--decider-name', '運用エージェント',
    '--title', '再試行を一時的に減らす', '--summary', '接続を早く返し、後続の決済が待たされる時間を減らす。',
    '--delegation', '運用責任者の復旧方針 第2版。再試行回数の一時変更のみ。',
    '--priority', '接続待ちの解消', '--tradeoff', '一部の決済が失敗するおそれがある。',
    '--alternatives', '旧版への切り戻しは委譲範囲外。', '--revisit', '決済の完了率が下がった場合。');
  recovery('add-next-action', '--from', 'D1', '--title', '再試行を3回から1回に減らした', '--status', 'finished');
  recovery('add-evidence', '--title', '変更後に決済失敗が増えた', '--refutes', 'A1', '--source', '架空の運用記録',
    '--summary', '変更との因果関係は未確認。');
  recovery('add-hypothesis', '--title', '決済の完了率が下がった');
  recovery('link', '--from', 'E2', '--to', 'H2', '--relation', 'supports');
  recovery('set-status', '--id', 'H2', '--status', 'validated');
  recovery('add-conclusion', '--from', 'H2:前後の観測で因果は特定できない', '--title', '決済の完了率は低下したが原因は未確定');
  recovery('add-decision', '--from', 'C1,C2', '--replaces', 'D1', '--decider', 'human', '--decider-name', '運用責任者',
    '--title', '原因が分かるまで旧版に戻す', '--summary', '失敗が続くリスクを抑えながら再試行の影響を調べる。',
    '--priority', '決済の完了率', '--tradeoff', '新版の機能を一時停止する。', '--alternatives', '現状維持は決済失敗が続く懸念がある。');
  const incident = '/api/projects/demo/investigations/inc-4127/scenario/run-all';
  const res = await fetch(url + incident, { method: 'POST', headers: { Origin: url } });
  if (!res.ok) throw new Error(await res.text());
  console.log('原因究明', url + '/?project=demo&investigation=inc-4127&node=C1&trial=A');
  console.log('設計選択', url + '/?project=demo&investigation=layout&node=C1&trial=B');
  console.log('問題から判断へ', url + '/?project=demo&investigation=recovery&node=E2&trial=B');
  console.log('再判断', url + '/?project=demo&investigation=recovery&node=D2&trial=B');
  console.log('設計選択を開いた後に Enter で追試を反映。Ctrl+C で終了し、デモの一時データを削除します。');
  const followUp = () => {
    try {
      run('update-node', '--id', 'E2', '--summary', '仮説を開いただけで、反証を読んだ記録はない。');
      run('add-evidence', '--id', 'E3', '--title', '文書を先に読んだ別の参加者が反証を説明できた',
        '--refutes', 'H1', '--supports', 'H2', '--summary', '一人の結果であり、見落としの頻度は比較できない。');
      run('add-evidence', '--id', 'E4', '--title', '配色を変更した', '--supports', 'H3');
      run('update-node', '--id', 'E1', '--json', JSON.stringify({ retracted: true,
        retractedReason: '同じ事例を二度読んだ影響と配置の効果を区別できない。' }));
      console.log('追試を反映しました。C1 の更新と、調査全体の更新を比べてください。');
    } catch (err) {
      console.error(err);
      process.exitCode = 1;
      stop();
    }
  };
  if (process.argv.includes('--follow-up')) followUp();
  else input.once('line', followUp);
  await closed;
} finally {
  input.close();
  stop();
  await closed;
  rmSync(dir, { recursive: true, force: true });
}
