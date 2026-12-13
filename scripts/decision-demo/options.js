// Options are shared. Disposition, reasoning and revisit conditions belong to each comparison.
const options = ['文書', '分割', 'グラフ'];
const rows = [
  ['本文を続けて読めるか', '広い幅で読み進められる', '本文が狭く、折り返しが増える', '詳細を開くたびに読む流れが途切れる'],
  ['仮説と証拠を見比べられるか', '参照のたびに本文を離れる', '本文と関係図を並べて追える', '関係は見渡せるが、本文との往復が必要'],
];
const judgments = [
  {
    question: '初読時はどの表示で開くか',
    priority: '長い説明を続けて読めることを優先',
    options: [
      ['採用', '全体像を開く手間は増えるが、初読では参照のしやすさより、本文を読み続けられる幅を優先した。', '初見の人が分割で反証を見落としにくいと確かめられたら、分割を再検討する。'],
      ['保留', '仮説と証拠を同時に見られる。ただし、初読時に本文を狭めるだけの効果はまだ確かめられていない。', '読む順序の影響を避け、別々の参加者で見落としの頻度を比べる。'],
      ['見送り', '全体の構造をつかむには便利だが、根拠の説明を読むたびに詳細を開く必要がある。', '初読の目的が全体の把握に変わる場合に見直す。'],
    ],
  },
  {
    question: '照合時はどの表示を使うか',
    priority: '仮説と証拠の対応を見失わないことを優先',
    options: [
      ['見送り', '長い説明は読みやすいが、複数の証拠を照合するたびに元の位置へ戻る手間がかかる。', '本文中の参照だけで複数の証拠を照合できるようになれば見直す。'],
      ['採用', '本文の折り返しは増えるが、対応する仮説と証拠を横に置ける。反証の見落としを減らす効果は未確認。', '狭い画面で読み直しが増え、照合を妨げる場合は文書に戻す。'],
      ['見送り', 'どの仮説に証拠がつながるかは見えるが、その証拠の留保を本文と一緒に読めない。', '留保まで図上で無理なく読める場合に見直す。'],
    ],
  },
];
const modes = [...document.querySelectorAll('nav button')];
const nodes = [...document.querySelectorAll('thead button')];
const matrix = document.querySelector('#matrix');
const detail = document.querySelector('#detail');
let current;
function inspect(i) {
  const [state, reason, revisit] = current.options[i];
  nodes.forEach((button, index) => button.setAttribute('aria-pressed', String(index === i)));
  detail.innerHTML = `<h2>${options[i]}を${state === '見送り' ? '見送った' : state + 'した'}理由</h2>
    <p>${reason}</p><p>${revisit}</p>
    <details><summary>共通の調査結果と限界を確認</summary>
    <p>C1　分割表示で反証の見落としが減るかは分からない。</p>
    <p>E1　初回は分割でのみ反証に気づいた。同じ事例を二度読んだため、配置の効果と区別できず取り下げた。</p>
    <p>E3　文書を先に読んだ別の参加者が反証を説明できた。一人の結果から頻度は比較できない。</p></details>`;
}
function show(index) {
  current = judgments[index];
  modes.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  document.querySelector('#id').textContent = 'D' + (index + 1) + '　製品担当者の判断';
  document.querySelector('#question').textContent = current.question;
  document.querySelector('#priority').textContent = current.priority;
  nodes.forEach((button, i) => {
    const state = current.options[i][0];
    button.dataset.state = state;
    button.innerHTML = options[i] + '<span>' + state + '</span>';
  });
  const selected = current.options.findIndex(([state]) => state === '採用');
  const indices = [selected, ...nodes.map((_, i) => i).filter(i => i !== selected)];
  for (const i of indices) {
    const cell = nodes[i].closest('th');
    cell.parentElement.append(cell);
  }
  const ordered = index === 0 ? rows : [...rows].reverse();
  matrix.innerHTML = ordered.map(([criterion, ...values]) =>
    `<tr><th colspan="3">${criterion}</th></tr><tr>${indices.map(i => '<td>' + values[i] + '</td>').join('')}</tr>`
  ).join('');
  inspect(selected);
}
modes.forEach((button, i) => button.onclick = () => show(i));
nodes.forEach((button, i) => button.onclick = () => inspect(i));
show(0);
