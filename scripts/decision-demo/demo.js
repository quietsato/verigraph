// Both projections use one history. Switching models must never duplicate a choice.
const cases = {
  design: {
    fact: '表示方法による反証の見落としやすさの差は不明',
    basis: '文書だけで反証を説明できた人はいた。人数が少なく、見落としの頻度は比較できない。',
    choices: [
      { scope: '初めて調査を読むとき', review: '初読時の見落としに差が出たら見直す。',
        versions: [
          ['文書を開く', '長い説明を読む幅を優先した。全体像を見るには操作が一度増える。', '分割は本文の幅が狭くなる。'],
          ['分割で開く', '初読時も仮説の位置を確認できることを優先した。本文の幅は狭くなる。', '文書だけでは全体像を開き直す必要がある。'],
        ] },
      { scope: '調査を検証するとき', review: '参照先を開き直す回数と読解の正確さを確認する。',
        versions: [
          ['分割で開く', '仮説と証拠を同時に見比べられることを優先し、本文の狭さを受け入れた。', '文書だけでは参照先との往復が増える。'],
          ['文書を開く', '長い出典の精読を優先し、参照先との往復を受け入れた。', '分割では長い出典の折り返しが増える。'],
        ] },
    ],
  },
  incident: {
    fact: '決済の再試行中にデータベース接続が枯渇した',
    basis: '待機中も接続を保持していた。再試行の影響と、決済の完了率への影響は分けて検証する必要がある。',
    additional: '旧版では決済を再試行する前に接続を解放していた。',
    choices: [
      { scope: '復旧までの暫定対処', review: '接続の待ち時間と決済の完了率を監視する。',
        delegation: '運用責任者が定めた復旧方針 第2版。AI は再試行回数を一時的に減らせる。',
        versions: [
          ['再試行を一時的に減らす', '接続の解放を優先し、一部の決済が失敗する可能性を受け入れた。', '旧版への切り戻しは委譲範囲外だった。'],
          ['旧版に戻す', '決済の完了率を優先した。新版で追加した機能は一時的に使えなくなる。', '再試行を減らし続けると、一部の決済が完了しない恐れがある。'],
        ] },
    ],
  },
  fact: { fact: '出力ファイルの文字コードは UTF-8', basis: '検証用ファイルを UTF-8 として読み、元の文字列との一致を確認した。', choices: [] },
};
const $ = selector => document.querySelector(selector);
const params = new URLSearchParams(location.search);
let example = Object.hasOwn(cases, params.get('case')) ? params.get('case') : 'design';
let separate = params.get('model') !== 'embedded';
const key = () => 'verigraph:decision-demo:v1:' + example;
const message = (text = '', error = false) => {
  $('#status').textContent = text;
  $('#status').toggleAttribute('data-error', error);
};
function changed() {
  try {
    const value = JSON.parse(localStorage.getItem(key()) || '[]');
    if (Array.isArray(value) && value.every(i => Number.isInteger(i) && cases[example].choices[i]) && new Set(value).size === value.length) return value;
  } catch { /* show a recovery action below */ }
  return null;
}
function save(ids) {
  try {
    localStorage.setItem(key(), JSON.stringify(ids));
    render();
    message(ids.length ? 'このブラウザに保存しました。再読み込み後も履歴を確認できます。' : 'この事例を最初に戻しました。');
  } catch { message('保存できませんでした。ブラウザの保存設定を確認してください。', true); }
}
function render() {
  message();
  const data = cases[example];
  const ids = changed();
  const model = separate ? 'separate' : 'embedded';
  history.replaceState(null, '', '?case=' + example + '&model=' + model);
  for (const b of document.querySelectorAll('nav button')) {
    b.setAttribute('aria-pressed', b.dataset.case ? b.dataset.case === example : b.dataset.model === model);
  }
  $('#reset').hidden = ids?.length === 0;
  if (!ids) {
    $('#view').replaceChildren();
    message('履歴を読み込めません。この事例を最初に戻すと再開できます。', true);
    return;
  }
  const version = separate ? 1 : ids.length + 1;
  const finding = `<b>C1　第${version}版　調査結果</b><h2>${data.fact}</h2><p>${data.basis}</p>`;
  const additional = data.additional ? `<article><b>C2　第1版　調査結果</b><h2>${data.additional}</h2>
    <p>${separate ? 'この結果を使った判断　D1' : 'この結果を使った判断　C1 内の判断1'}</p></article>` : '';
  const cards = data.choices.map((choice, i) => {
    const updated = ids.includes(i);
    const ref = v => separate ? `D${i + 1} 第${v + 1}版` : `C1 第${v ? ids.indexOf(i) + 2 : 1}版の判断${i + 1}`;
    const revision = v => {
      const [what, reason, rejected] = choice.versions[v];
      const agent = choice.delegation && v === 0;
      const actor = agent ? '運用エージェント（AI）' : example === 'incident' ? '運用責任者（人間）' : '製品担当者（人間）';
      const writer = example === 'incident' ? '運用エージェント' : '調査エージェント';
      const context = '判断時の前提　C1 第1版　' + data.fact +
        (data.additional ? ' ／ C2 第1版　' + data.additional : '');
      const lines = [ref(v) + '　' + choice.scope, what, '決定者　' + actor + '　記録者　' + writer, context, data.basis,
        agent && choice.delegation, reason, '見送り理由　' + rejected, '見直し条件　' + choice.review].filter(Boolean);
      return `<b>${lines[0]}</b><h3>${what}</h3><small>${lines[2]}</small>
        <p>${reason}</p><details><summary>判断時の前提・見送り理由</summary>
        <p>${context}</p>${agent ? '<p>' + choice.delegation + '</p>' : ''}
        <p>見送り理由　${rejected}</p><p>見直し条件　${choice.review}</p></details>
        <details><summary>この判断だけを共有</summary><textarea readonly aria-label="共有する内容">${lines.join('\n\n')}</textarea>
        <button data-copy>Markdown をコピー</button></details>`;
    };
    const body = `<section class="${model}">${revision(Number(updated))}
      ${updated ? `<details><summary>変更前の判断を見る</summary>${revision(0)}</details>`
        : `<details><summary>この判断だけを変更</summary><p>変更後　${choice.versions[1][0]}</p>
        <p>${choice.versions[1][1]}</p><button class="primary" data-change="${i}">人間の再判断として保存</button></details>`}
      </section>`;
    return separate ? '<article>' + body + '</article>' : body;
  }).join('');
  $('#view').innerHTML = (separate ? '<article>' + finding + '</article>' + additional + cards : '<article>' + finding + cards + '</article>' + additional) +
    (ids.length ? `<aside>${separate ? '調査結果は C1 第1版のまま。変更した判断だけが第2版になります。' :
      'C1 全体の版が進みました。調査結果の本文は同じです。各判断には最後に変更した版を示しています。'}</aside>` : '');
}
document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.hasAttribute('data-copy')) {
    const text = b.previousElementSibling;
    try { await navigator.clipboard.writeText(text.value); message('コピーしました。'); }
    catch { text.select(); message('選択された文章をコピーしてください。', true); }
    return;
  }
  if (b.id === 'reset') return save([]);
  if (b.dataset.change !== undefined) {
    const ids = changed();
    const i = Number(b.dataset.change);
    if (!ids || ids.includes(i)) return render();
    return save([...ids, i]);
  }
  if (b.dataset.case) example = b.dataset.case;
  if (b.dataset.model) separate = b.dataset.model === 'separate';
  render();
});
window.addEventListener('storage', e => { if (e.key === key()) render(); });
render();
