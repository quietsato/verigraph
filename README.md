# Verigraph — Hypothesis DAG Visualizer

インシデント調査や原因究明のプロセスを、単なるツリーではなく **DAG（有向非巡回グラフ）** としてリアルタイムに可視化する `localhost` ツールです。  
`@xyflow/react` と `elkjs` による自動レイアウト描画、サイクル検出を含む DAG 整合性検証、エージェント責務を限定したドメイン層、およびローカル SSE ストリームによる冪等な差分更新を備えています。

---

## 可視化スクリーンショット（動作確認結果）

### 1. Live SSE ストリーム・単一証拠による同時支持／反証・インスペクタ & イベントログ
`localhost:5173/api/events` 経由で全 19 ステップ（34 イベント）を受信した状態。単一の証拠ノード `E1` が `H1` を **supports**（緑）しつつ `H2` を **refutes**（赤破線）しており、右パネルに `summary` / `query` / `snippet`、下部パネルにリアルタイム受信した `status_changed` / `edge_removed` / `edge_added` / `node_added` イベント列を表示しています。

![Live SSE Evidence Inspector](docs/images/01-live-sse-evidence-inspector.png)

### 2. 複数症状の合流と仮説インスペクタ（`Validated` 仮説 `H1`）
複数症状（`S1`, `S2`）が `H1` に合流し、下流のサブ仮説 `H5` および証拠 `E1` / `E3` へつながる DAG 構造と、確信度バー・検証サマリー・PromQL クエリ・出力スニペットを確認できます。

![Live SSE Validated Hypothesis](docs/images/02-live-sse-validated-hypothesis.png)

### 3. 全ノード種別・全 5 ステータスの視覚的区別（Static Sample）
`symptom` / `hypothesis` / `evidence` の種別スタイルと、仮説の 5 ステータス（`pending` / `investigating` / `validated` / `invalidated` / `inconclusive`）を一覧表示。`invalidated` の仮説（`H2`）は低コントラスト＋取り消し線で控えめに表示されます。

![Static Sample All Statuses](docs/images/03-static-sample-all-statuses.png)

### 4. ステータスフィルタ（Hide invalidated）＋ レイアウト方向切替（TB）
「Hide invalidated」で棄却済み仮説を非表示にし、レイアウト方向を `TB`（上→下）に切り替えて再計算した状態。複数仮説（`H1`, `H3`）がサブ仮説 `H5` へ合流する構造を確認できます。

![Filter Hide Invalidated TB Layout](docs/images/04-filter-hide-invalidated-tb.png)

---

## 設計方針と責務分離

```text
ScenarioController ──▶ InvestigationAgent ──▶ GraphStore ──(GraphEvent)──▶ SseBroker ──(HTTP SSE)──▶ useGraphStream ──▶ applyGraphEvent ──▶ React Flow + ELKjs
   [src/agent/]            [src/agent/]        [src/domain/]                [server/]                  [src/sse/]         [src/domain/]        [src/components/]
```

1. **エージェント責務の限定 (`src/agent/`, `src/domain/`)**
   - `InvestigationAgent` および `GraphStore` には SSE の接続管理・HTTP コンテキスト・React 依存を一切持たせていません。
   - エージェントが扱うのは `symptom` / `hypothesis` / `evidence` の追加、DAG エッジの追加・削除、仮説のステータス（`pending` / `investigating` / `validated` / `invalidated` / `inconclusive`）・確信度（`confidence`）・検証サマリー（`summary`）の更新のみです。
2. **DAG モデルと整合性検証 (`src/domain/dagValidator.ts`)**
   - 複数症状・複数仮説の合流や、1 つの証拠が複数仮説を同時に `supports` / `refutes` する構造に対応しています。
   - 自己ループ・間接サイクル（`H1 → H2 → H3 → H1`）を DFS で検出し、循環パス付きの `CycleDetectedError` で拒否します。不正な変更はアトミックに破棄され、ストア状態やイベント列を汚染しません。
3. **可視化 UI (`src/components/`, `src/layout/elkLayout.ts`)**
   - `@xyflow/react` + `elkjs`（`layered` アルゴリズム）により `LR` / `TB` の自動レイアウトを描画します。
   - ノード種別・仮説ステータス別フィルタ、`Hide invalidated` クイック切替、全文検索、クリックしたノードの `summary` / `query` / `snippet`・関連エッジを表示するインスペクタパネルを備えています。
4. **ローカル SSE 配信と冪等クライアント更新 (`server/`, `src/sse/`, `src/domain/graphReducer.ts`)**
   - `server/sseBroker.ts` が `GraphStore` の純粋なドメインイベントを購読し、接続時の初期 `snapshot` 送信、`Last-Event-ID` による取りこぼしリプレイ、6 種の差分イベント（`snapshot`, `node_added`, `node_updated`, `status_changed`, `edge_added`, `edge_removed`）の配信とハートビートを担当します。
   - クライアント側の `applyGraphEvent` はイベント ID・`seq`・既存ノード／エッジ検査により冪等に状態を更新します。

---

## ディレクトリ構成

| パス | 役割 |
|---|---|
| `src/domain/types.ts` | ノード・エッジ・仮説ステータス・グラフのドメイン型定義 |
| `src/domain/dagValidator.ts` | サイクル検出（`findCycle`, `wouldCreateCycle`）、端点種別・参照整合性検証 |
| `src/domain/events.ts` | 6 種のドメインイベント型（`snapshot` 等）定義 |
| `src/domain/graphStore.ts` | 検証付きインメモリグラフストアと購読 API（SSE 非依存） |
| `src/domain/graphReducer.ts` | クライアント側でイベントを冪等に適用する純粋関数 |
| `src/agent/investigationAgent.ts` | エージェント向け操作 API（追加・ステータス／確信度／サマリー更新のみ） |
| `src/agent/scenarioRunner.ts` | INC-4127 調査シナリオ（19 ステップ・5 フェーズ）と `ScenarioController` |
| `src/data/sampleGraph.ts` | 静的サンプル DAG（13 ノード・15 エッジ・全 5 ステータス網羅） |
| `src/layout/elkLayout.ts` | `elkjs` による DAG 自動レイアウト計算 |
| `src/graph/filter.ts`, `direction.ts` | フィルタ・統計・描画向き投影の純粋関数 |
| `src/sse/protocol.ts`, `streamMode.ts`, `useGraphStream.ts` | `EventSource` 受信・`Live SSE` / `Local Mock` / `Static Sample` モード管理フック |
| `src/components/*` | `DagCanvas`, `DagNode`, `FilterBar`, `InspectorPanel`, `StreamBar`, `EventLog`, `StreamEmptyState` |
| `server/sseBroker.ts` | SSE 接続管理・フレーム整形・`Last-Event-ID` リプレイ |
| `server/scenarioServer.ts`, `sseVitePlugin.ts` | `localhost` 用 `/api/events` および `/api/scenario/*` エンドポイント |

---

## `localhost` での起動・動作確認手順

### 前提条件
- Node.js 20 以上 / npm

### 1. 依存パッケージのインストールと起動
```bash
npm install
npm run dev
```
ブラウザで `http://localhost:5173` を開きます（`npm run build && npm run preview` でも同一の SSE エンドポイントが動作します）。

### 2. ブラウザ UI での確認
1. **Live SSE モード（デフォルト）**: ヘッダに `SSE Connected` が表示されます。`Play` / `Step` / `Run All` / `Reset` で 19 ステップの調査シナリオをリアルタイムに再生し、DAG の増分描画と下部 `Events (...)` パネルのイベント受信を確認できます。
2. **インスペクタ & 関連ノード移動**: 任意のノード（例: `E1` や `H1`）をクリックすると、右パネルに `summary` / `query` / `snippet` および入出力エッジが表示され、関連ノードをクリックしてジャンプできます。
3. **フィルタ & レイアウト**: 上部バーでノード種別・仮説ステータス・`Hide invalidated`・検索・`LR` / `TB` 切替を確認できます。
4. **Static Sample / Local Mock モード**: 上部タブから `Static Sample`（全 5 ステータス網羅）や `Local Mock`（ブラウザ内模擬ストリーム）へ即座に切り替えられます。

### 3. CLI (`curl`) からの SSE ストリーム確認
別ターミナルで `curl` を実行すると、初期 `snapshot` と操作に伴う差分イベントを生の SSE フレームとして確認できます。

```bash
# SSE ストリームを購読（接続直後に retry と event: snapshot が届く）
curl -N http://localhost:5173/api/events

# もう1つのターミナルから 1 ステップ進める（node_added 等の差分が即座に配信される）
curl -X POST http://localhost:5173/api/scenario/step

# 全ステップ完了 / リセット
curl -X POST http://localhost:5173/api/scenario/run-all
curl -X POST http://localhost:5173/api/scenario/reset
```

### 4. テスト・型チェック・ビルド
```bash
npx tsc --noEmit
npm test
npm run build
```
