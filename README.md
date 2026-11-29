# Verigraph

インシデント調査や原因究明における事象・仮説・証拠の因果関係を、有向非巡回グラフ（Hypothesis DAG）としてリアルタイムに可視化するローカルツールです。

複数の事象・仮説の合流や、1 つの証拠による複数仮説の同時支持・反証を自動レイアウトで描画し、仮説ステータス・確信度・検証サマリー・クエリ／出力ログをインスペクタで確認できます。AI エージェントからは MCP またはローカル API / CLI を通じて調査結果をリアルタイムに反映できます。

![Live SSE による可視化・出典リンク・ノード参照ポップアップ](docs/images/02-live-sse-validated-hypothesis.png)

![全ノード種別・全ステータスの仮説 DAG と注目の仮説](docs/images/03-static-sample-all-statuses.png)
