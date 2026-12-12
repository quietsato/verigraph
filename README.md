# Verigraph

インシデント調査や原因究明における事象・仮説・証拠の因果関係を、有向非巡回グラフ（Hypothesis DAG）としてリアルタイムに可視化するローカルツールです。

複数の事象・仮説の合流や、1 つの証拠による複数仮説の同時支持・反証を自動レイアウトで描画し、仮説ステータス・検証サマリー・検証詳細・出典をインスペクタで確認できます。AI エージェントからは MCP またはローカル API / CLI を通じて調査結果をリアルタイムに反映できます。

[開発マイルストーン](docs/roadmap.md) ・ [機能の整理方針](docs/refinement.md)

## 結論の根拠を確かめる

結論を選ぶと、インスペクタで関連する仮説、支持・反証、取り下げた証拠、出典を確認できます。前回確認した後で根拠が変わっていれば、変更箇所も読めます。表示には調査の記録を使います。リンクのない資料や、書かれていない判断理由は自動で補いません。

担当のターミナルを開いて直接話すことも、この調査を開ける相手に結論の参照を渡すこともできます。調査を開けない相手には、結論と関連する記録の Markdown をプレビューし、内容とリンクを確認してからコピーしてください。自動で送信されることはありません。

![デモの調査を最後まで再生した仮説 DAG と、仮説の検証サマリーを開いた詳細パネル](docs/images/01-overview.png)

![同じ画面のダークテーマ](docs/images/02-dark.png)

![エージェントからの確認を待つ調査がサイドバーの要対応に並び、詳細パネルから回答できる画面](docs/images/03-awaiting-human.png)

スクリーンショットは `npm run screenshots` で撮り直せます。空の一時データでサーバーを起動し、デモの調査だけを写します。インストール済みの Google Chrome を使います。

## 選択肢を比べる

判断を開くと、記録された選択肢を同じ基準で比較できます。案名で採否の理由、各評価で関連する結論と追試の依頼文を確認できます。案をクリックしても採否は変わりません。「エージェントに依頼」を開くと、選んだ評価をもとに編集可能な依頼文が入ります。

「検討中」の推奨は未決定です。決定後の記録では、誰が何を優先したかと実行状況を別々に確認できます。「説明・共有」では必要に応じて前回の記録も含められます。

`npm run build && node scripts/review-demo.mjs --follow-up` で架空の事例を試せます。[比較の記録方法と確認手順](docs/roadmap.md#比較の動作確認)

## 利用枠の表示

Claude Code の利用枠の使用率とリセット時刻、消費のペースをヘッダーに表示できます。既定ではオフです。設定の「Claude Code 利用枠」でオンにすると `~/.claude/verigraph-usage` ができ、オフにすると中身ごと消えます。

値は Claude Code のステータスラインのスクリプトが書き出します。スクリプトが標準入力を `INPUT=$(cat)` のように読んだ後に、次の行を足してください。ディレクトリがある間だけ書き、書くのはセッションごとの数と時刻だけです。

```bash
# Verigraph の設定で利用枠の表示をオンにしている間だけ、数を書き出す。
_vg_dir="$HOME/.claude/verigraph-usage"
_vg_sid=$(echo "$INPUT" | jq -r '.session_id // empty')
if [ -d "$_vg_dir" ] && [ -n "$_vg_sid" ]; then
  echo "$INPUT" | jq -c '{at: (now|floor), rate_limits, context: {used_percentage: .context_window.used_percentage, tokens: .context_window.total_input_tokens, size: .context_window.context_window_size}}' \
    > "$_vg_dir/$_vg_sid.json" 2>/dev/null || true
fi
```

利用枠の値が届くのは Pro と Max のプランで、セッションの最初の応答の後からです。ステータスラインはセッションが動いているときだけ実行されるので、どのセッションも動いていない間は値が止まります。最後の更新から 10 分を過ぎると、ヘッダーの表示が薄くなり、何分前の値かを添えます。

## エージェントの通知と読み上げ

手元のスクリプトによるエージェントの通知や読み上げを、設定の「Agent notifications & read-aloud」にある 2 つのスイッチで切り替えられます。既定ではオンです。Verigraph 自体は音を鳴らさず、スイッチの状態だけを持ちます。スクリプトの先頭で次のように確かめると、スイッチがオフの間は何もせずに終わります。

```sh
# 通知フックのスクリプト。パスは Verigraph をクローンした場所に合わせる。
node ~/src/verigraph/scripts/verigraph-cli.mjs alerts --check notifications || exit 0
# 読み上げのスクリプト
node ~/src/verigraph/scripts/verigraph-cli.mjs alerts --check speech || exit 0
```

`--check` はスイッチがオンなら 0、オフなら 1 で終わります。サーバーに届かないときは 0 で終わるので、Verigraph を起動していなくてもスクリプトはこれまでどおり動きます。スイッチを変えられるのは、サーバーが動いているマシンのブラウザからだけです。
