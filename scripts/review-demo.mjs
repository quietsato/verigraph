// Repeatable, fictional decision and follow-up. Never attach to a user's running server.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

// Keep option IDs and criteria stable across snapshots. Display names and dispositions
// alone cannot tell a change of assessment from a choice made for another purpose.
const assessment = (criterion, text, ...basis) => ({ criterion, text, ...(basis.length ? { basis } : {}) });
const comparison = (phase, question, criteria, options) =>
  JSON.stringify({ comparison: { phase, question, criteria, options } });

const reading = '本文を続けて読めるか';
const matching = '仮説と証拠を見比べられるか';
const layoutDecision = (verify, graphImage) => comparison('decided',
  verify ? '照合時はどの表示を使うか' : '初読時はどの表示で開くか',
  [reading, matching], [
    {
      id: 'document', title: '文書', summary: '結論から根拠までを一つの文書で読みます。', status: verify ? 'rejected' : 'selected',
      reason: verify ? '複数の証拠を照合するたびに本文へ戻る手間がかかる。' : '参照のしやすさより本文を読む幅を優先した。',
      assessments: [assessment(reading, '本文を広い幅で読める。', 'C1'), assessment(matching, '関係図を見るには画面を切り替える。', 'C1')],
    },
    {
      id: 'split', title: '分割', summary: 'グラフと根拠の説明を左右に並べます。', status: verify ? 'selected' : 'deferred',
      reason: verify ? '仮説の位置を確かめながら根拠を読める。' : '初読時に本文を狭めるだけの効果は未確認。',
      assessments: [assessment(reading, '本文が狭く、折り返しが増える。', 'C1'), assessment(matching, '本文と関係図を並べて追える。', 'C1')],
      revisit: verify ? '折り返しが多く照合を妨げるとき。' : '読む順序を変えた追試で反証の見落としが減ったとき。',
    },
    {
      id: 'graph', title: 'グラフ', references: [{ title: 'グラフ上の選択肢', url: graphImage }], summary: '全体図からノードを選んで詳細を開きます。', status: 'rejected',
      reason: verify ? '証拠に付いた留保を本文と一緒に確認しにくい。' : '長い説明を読むたびに詳細を開く必要がある。',
      assessments: [assessment(reading, '長い論拠を読む欄が狭い。', 'C1'), assessment(matching, '関係を見渡せるが本文との往復が必要。', 'C1')],
    },
  ]);

const missed = '反証に気づけるか';
const initialReview = (followedUp) => comparison('review', '初読時の既定を文書から分割に変えるか',
  [reading, missed], [
    {
      id: 'document', title: '文書', status: 'recommended', reason: '幅を確保できる現状を維持する案を推す。',
      assessments: [
        assessment(reading, '本文を広い幅で読める。', 'C1'),
        followedUp
          ? assessment(missed, '初見の一人が文書だけで反証を説明できた。', 'C2')
          : assessment(missed, '参照を開けたが、反証を理解したかは不明。', 'C1'),
      ],
    },
    {
      id: 'split', title: '分割', status: 'considering', reason: '関係図を並べる利点が、本文の狭さを補うかを確かめたい。',
      assessments: [assessment(reading, '本文が狭く、折り返しが増える。', 'C1'), assessment(missed, '配置による効果は未確認。', 'C1')],
      revisit: '別の参加者に読む順序を変えてもらい、分割で反証の見落としが減るかを比べる。',
    },
  ]);

const waiting = '接続待ち';
const completion = '決済の完了率';
const recoveryDecision = (reconsidered) => comparison('decided', '接続枯渇にどう対処するか', [waiting, completion], [
    {
      id: 'reduce', title: '再試行を減らす', status: reconsidered ? 'rejected' : 'selected',
      reason: reconsidered ? '決済失敗が続く懸念がある。' : 'AI への委譲範囲内で接続の占有時間を短くできる。',
      assessments: [
        assessment(waiting, '待機中の占有を短くできる見込み。', 'C1'),
        reconsidered
          ? assessment(completion, '変更後に完了率が下がった。', 'C2')
          : assessment(completion, '再試行で救えた決済が失敗するおそれがある。', 'C1'),
      ],
      revisit: reconsidered ? '再試行の削減とは別の原因を特定したとき。' : '完了率が低下したとき。',
    },
    {
      id: 'rollback', title: '旧版に戻す', status: reconsidered ? 'selected' : 'rejected',
      reason: reconsidered ? '新版の機能を止めてでも、失敗が増える前の状態に戻す。' : 'AI に委譲された範囲を超える。',
      assessments: [assessment(waiting, '旧版での接続待ちは未計測。'), assessment(completion, '切り戻しの効果は未確認。')],
    },
  ]);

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
  const graphImage = JSON.parse(cli('upload-image', 'docs/images/decision-branches-all.png')).url;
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
    '--from', 'H1:初回の結果だけでは、読む順序と配置の影響を切り分けられない。,H2:参照を開けることと、反証を説明できることは別に確かめる必要がある。',
    '--title', '分割表示で反証の見落としが減るかは分からない',
    '--summary', '分割すると仮説と証拠を見比べやすい一方、本文の幅は狭くなる。今の結果では初読時にも分割を勧める根拠が足りない。',
    '--detail', '文書では全体像の確認に操作が増える。グラフ中心では長い論拠を読みづらい。別の事例で順序を入れ替えても分割で反証の見落としが減るなら、既定を見直す。');
  run('add-decision', '--from', 'C1', '--json', layoutDecision(false, graphImage), '--title', '初読時は文書を開く', '--decider', 'human',
    '--decider-name', '製品担当者', '--priority', '長い論拠を続けて読めること',
    '--summary', '分割で反証を見落としにくくなるかは分かりません。初めて読むときは、全体図を別に開く手間よりも、長い論拠を広い幅で読み進められることを重視しました。',
    '--tradeoff', '全体像を見るにはグラフを開く操作が増える。',
    '--alternatives', 'グラフ中心の表示は長い論拠を読む欄が狭いため見送った。',
    '--deferred', '初読時も分割を既定にするかは保留。', '--revisit', '初見の参加者で順序を変えても見落としが減る場合。');
  run('add-decision', '--from', 'C1', '--json', layoutDecision(true, graphImage), '--title', '検証時は分割で開く', '--decider', 'human',
    '--decider-name', '製品担当者', '--priority', '対応する仮説と証拠を見比べること',
    '--summary', '文書では仮説と証拠を照合するたびに画面を切り替えます。分割すると本文の折り返しは増えますが、仮説と証拠を並べて確認できます。', '--tradeoff', '本文が折り返される。');
  run('add-decision', '--id', 'D3', '--from', 'C1', '--json', initialReview(false),
    '--title', '初読時の既定を見直すか', '--priority', '反証の見落としを減らすこと',
    '--summary', '分割すると本文が狭くなります。反証の見落としが減ると確認できるまでは、本文を広く読める文書を推奨します。');
  cli('create-investigation', '--id', 'recovery', '--title', '【架空の障害】暫定対処後に決済失敗が増えた');
  const recovery = (...args) => cli('--investigation', 'recovery', ...args);
  recovery('add-hypothesis', '--title', '再試行中に接続を占有している');
  recovery('add-evidence', '--title', '再試行の待機中に接続を保持', '--supports', 'H1', '--source', '架空のスタック記録');
  recovery('set-status', '--id', 'H1', '--status', 'validated');
  recovery('add-conclusion', '--from', 'H1:接続が返却されず後続処理が待たされる', '--title', '再試行中に接続が枯渇した',
    '--summary', '接続枯渇を確認した時点では、決済の完了率への影響は不明だった。');
  recovery('add-decision', '--from', 'C1', '--decider', 'ai', '--decider-name', '運用エージェント',
    '--json', recoveryDecision(false), '--title', '再試行を一時的に減らす', '--summary', '再試行を減らすと一部の決済が失敗するおそれがありますが、接続を早く返して後続の決済の待ち時間を減らすことを優先しました。',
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
    '--json', recoveryDecision(true), '--title', '原因が分かるまで旧版に戻す', '--summary', '再試行を減らした後に決済の完了率が下がりました。原因の特定を待つ間も決済の失敗が続くおそれがあるため、新機能を一時停止して旧版に戻します。',
    '--priority', '決済の完了率', '--tradeoff', '新版の機能を一時停止する。', '--alternatives', '現状維持は決済失敗が続く懸念がある。');
  const incident = '/api/projects/demo/investigations/inc-4127/scenario/run-all';
  const res = await fetch(url + incident, { method: 'POST', headers: { Origin: url } });
  if (!res.ok) throw new Error(await res.text());
  console.log('原因究明', url + '/?project=demo&investigation=inc-4127&node=C1&trial=A');
  console.log('設計選択', url + '/?project=demo&investigation=layout&node=C1&trial=B');
  console.log('初読時の比較', url + '/?project=demo&investigation=layout&node=D1&trial=B');
  console.log('照合時の比較', url + '/?project=demo&investigation=layout&node=D2&trial=B');
  console.log('検討中の比較', url + '/?project=demo&investigation=layout&node=D3&trial=B');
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
      run('update-node', '--id', 'H2', '--summary', '追試で一人が反証を説明できた。頻度は比較できない。');
      run('add-conclusion', '--id', 'C2', '--from', 'H2:初見の人が反証を説明できた一例に限る。',
        '--title', '文書だけで反証を説明できた例がある', '--summary', '追試で確認したのは一人。分割との差は未確認。');
      run('add-decision', '--id', 'D4', '--from', 'C1,C2', '--replaces', 'D3', '--json', initialReview(true),
        '--title', '初読時の既定を見直すか', '--priority', '反証の見落としを減らすこと',
        '--summary', '文書だけで反証を説明できた人もいます。分割で見落としが減るかはまだ分からないため、本文を広く読める文書を引き続き推奨します。');
      console.log('追試後の比較', url + '/?project=demo&investigation=layout&node=D4&trial=B');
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
