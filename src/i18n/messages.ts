import type { InvestigationPhase } from '../agent/scenarioRunner';
import type { EdgeRelation, HypothesisStatus, NodeKind, Severity } from '../domain/types';
import type { StreamConnection } from '../sse/useGraphStream';
import type { StreamMode } from '../sse/streamMode';
import type { Locale } from './locale';

/** Every user-facing UI string. Demo graph content lives in `demoContent.ts`. */
export interface Messages {
  documentTitle: string;
  header: {
    brandSub: string;
    modeMeta: Record<StreamMode, string>;
    languageGroup: string;
  };
  kind: Record<NodeKind, string>;
  kindPlural: Record<NodeKind, string>;
  status: Record<HypothesisStatus, string>;
  severity: Record<Severity, string>;
  relation: Record<EdgeRelation, string>;
  phase: Record<InvestigationPhase, string>;
  phaseLabel: (letter: string, name: string) => string;
  confidenceTitle: (pct: number) => string;
  stream: {
    toolbar: string;
    dataSource: string;
    mode: Record<StreamMode, string>;
    connection: Record<StreamConnection, string>;
    clients: (n: number) => string;
    playback: string;
    play: string;
    replay: string;
    pause: string;
    step: string;
    runAll: string;
    reset: string;
    resetTitle: string;
    playTitle: string;
    replayTitle: string;
    nextStep: (title: string) => string;
    complete: string;
    duplicates: (n: number) => string;
    ignoredTitle: (n: number) => string;
    playing: string;
  };
  filter: {
    toolbar: string;
    kind: string;
    status: string;
    showChip: (label: string) => string;
    hideChip: (label: string) => string;
    searchPlaceholder: string;
    searchLabel: string;
    clearSearch: string;
    reset: string;
    resetTitle: string;
    visibleTitle: string;
  };
  canvas: {
    noMatchTitle: string;
    noMatchHint: string;
    layoutFailed: string;
    showMiniMap: string;
    hideMiniMap: string;
    direction: Record<'RIGHT' | 'DOWN', string>;
    directionTitle: (current: string) => string;
  };
  panel: {
    tabs: string;
    details: string;
    events: (n: number) => string;
  };
  inspector: {
    panel: string;
    overview: string;
    legend: string;
    connections: string;
    evidence: string;
    nodes: string;
    edges: string;
    distribution: string;
    keyHypotheses: string;
    keyHypothesesEmpty: string;
    selectHint: string;
    close: string;
    hidden: string;
    status: string;
    confidence: string;
    severity: string;
    source: string;
    updated: string;
    summary: string;
    references: string;
    referencesEmpty: string;
    openReference: (title: string) => string;
    query: string;
    output: string;
    copy: string;
    copied: string;
    incoming: (n: number) => string;
    outgoing: (n: number) => string;
    none: string;
  };
  emptyState: {
    eyebrow: Record<'live' | 'mock', string>;
    title: string;
    hint: (incidentId: string, total: number) => string;
    start: Record<'live' | 'mock', string>;
    stepOnce: string;
    runFull: string;
    switchToStatic: string;
    waitingBefore: string;
    waitingOr: string;
    waitingAfter: string;
  };
  eventLog: {
    region: string;
    title: string;
    meta: (received: number, ignored: number, shown: number) => string;
    empty: string;
    select: (id: string) => string;
  };
  events: {
    snapshot: (nodes: number, edges: number, version: number) => string;
    updated: string;
  };
  nodeRef: {
    jumpHint: string;
    edgeCount: (inCount: number, outCount: number) => string;
    hidden: string;
  };
}

const en: Messages = {
  documentTitle: 'Verigraph · Hypothesis DAG',
  header: {
    brandSub: 'Hypothesis DAG',
    modeMeta: { live: 'live sse', mock: 'local mock', static: 'static sample' },
    languageGroup: 'Language',
  },
  kind: { symptom: 'Symptom', hypothesis: 'Hypothesis', evidence: 'Evidence' },
  kindPlural: { symptom: 'Symptoms', hypothesis: 'Hypotheses', evidence: 'Evidence' },
  status: {
    pending: 'Pending',
    investigating: 'Investigating',
    validated: 'Validated',
    invalidated: 'Invalidated',
    inconclusive: 'Inconclusive',
  },
  severity: { low: 'LOW', medium: 'MED', high: 'HIGH', critical: 'CRIT' },
  relation: { suggests: 'suggests', derives: 'derives', supports: 'supports', refutes: 'refutes' },
  phase: {
    triage: 'Triage',
    hypotheses: 'Hypotheses',
    evidence: 'Evidence',
    convergence: 'Convergence',
    resolution: 'Resolution',
  },
  phaseLabel: (letter, name) => `Phase ${letter}: ${name}`,
  confidenceTitle: (pct) => `Confidence ${pct}%`,
  stream: {
    toolbar: 'Stream and playback',
    dataSource: 'Data source',
    mode: { live: 'Live SSE', mock: 'Local Mock', static: 'Static Sample' },
    connection: {
      connected: 'SSE Connected',
      connecting: 'Connecting',
      reconnecting: 'Reconnecting',
      disconnected: 'Disconnected',
      local: 'In-browser',
      static: 'Static',
    },
    clients: (n) => `${n} SSE client(s)`,
    playback: 'Playback',
    play: 'Play',
    replay: 'Replay',
    pause: 'Pause',
    step: 'Step',
    runAll: 'Run All',
    reset: 'Reset',
    resetTitle: 'Reset scenario',
    playTitle: 'Play the scenario',
    replayTitle: 'Replay from the first step',
    nextStep: (title) => `Next: ${title}`,
    complete: 'Scenario complete',
    duplicates: (n) => `${n} dup`,
    ignoredTitle: (n) => `${n} duplicate/stale event(s) ignored by the reducer`,
    playing: 'Playing',
  },
  filter: {
    toolbar: 'Graph filters',
    kind: 'Kind',
    status: 'Status',
    showChip: (label) => `Show ${label}`,
    hideChip: (label) => `Hide ${label}`,
    searchPlaceholder: 'Search ID, title, query…',
    searchLabel: 'Search nodes',
    clearSearch: 'Clear search',
    reset: 'Clear filters',
    resetTitle: 'Reset all filters',
    visibleTitle: 'Visible nodes / total nodes',
  },
  canvas: {
    noMatchTitle: 'No nodes match the current filters',
    noMatchHint: 'Adjust status, kind, or search — or reset filters.',
    layoutFailed: 'Layout failed',
    showMiniMap: 'Show minimap',
    hideMiniMap: 'Hide minimap',
    direction: { RIGHT: 'Left → right (LR)', DOWN: 'Top → bottom (TB)' },
    directionTitle: (current) => `Layout: ${current} · click to switch`,
  },
  panel: {
    tabs: 'Side panel',
    details: 'Details',
    events: (n) => `Events (${n})`,
  },
  inspector: {
    panel: 'Node inspector',
    overview: 'Graph overview',
    legend: 'Edge legend',
    connections: 'Causal connections',
    evidence: 'Technical evidence',
    nodes: 'Nodes',
    edges: 'Edges',
    distribution: 'Hypothesis status distribution',
    keyHypotheses: 'Key hypotheses',
    keyHypothesesEmpty: 'No hypotheses to show with the current filters.',
    selectHint: 'Click any node to see its query, output, and connections.',
    close: 'Close inspector',
    hidden: 'Hidden by current filters',
    status: 'Status',
    confidence: 'Confidence',
    severity: 'Severity',
    source: 'Source',
    updated: 'Updated',
    summary: 'Summary',
    references: 'References',
    referencesEmpty: 'No source links yet. Attach primary docs, dashboards, or PR URLs to ground this node.',
    openReference: (title) => `Open “${title}” in a new tab`,
    query: 'Query',
    output: 'Output',
    copy: 'Copy',
    copied: 'Copied',
    incoming: (n) => `Incoming (${n})`,
    outgoing: (n) => `Outgoing (${n})`,
    none: 'None',
  },
  emptyState: {
    eyebrow: { live: 'Live SSE · localhost', mock: 'Local mock stream' },
    title: 'The investigation hasn’t started yet',
    hint: (id, total) =>
      `Drive the ${id} agent through its ${total || ''} steps and watch the hypothesis DAG grow event by event.`,
    start: { live: 'Start Live Stream', mock: 'Start Mock Stream' },
    stepOnce: 'Step Once',
    runFull: 'Run Full Scenario',
    switchToStatic: 'Switch to Static Sample',
    waitingBefore: 'Waiting for the SSE endpoint… run ',
    waitingOr: ' or ',
    waitingAfter: '.',
  },
  eventLog: {
    region: 'Event log',
    title: 'Event stream',
    meta: (received, ignored, shown) => `${received} received · ${ignored} ignored · showing latest ${shown}`,
    empty: 'No events yet. Press Play or Step to drive the investigation.',
    select: (id) => `Select ${id}`,
  },
  events: {
    snapshot: (nodes, edges, version) => `${nodes} nodes · ${edges} edges · v${version}`,
    updated: 'updated',
  },
  nodeRef: {
    jumpHint: 'Click to jump in graph',
    edgeCount: (inCount, outCount) => `${inCount} in · ${outCount} out`,
    hidden: 'Hidden by current filters',
  },
};

const ja: Messages = {
  documentTitle: 'Verigraph · 仮説 DAG',
  header: {
    brandSub: '仮説 DAG',
    modeMeta: { live: 'ライブ SSE', mock: 'ローカルモック', static: '静的サンプル' },
    languageGroup: '表示言語',
  },
  kind: { symptom: '事象', hypothesis: '仮説', evidence: '証拠' },
  kindPlural: { symptom: '事象', hypothesis: '仮説', evidence: '証拠' },
  status: {
    pending: '未検証',
    investigating: '検証中',
    validated: '立証済み',
    invalidated: '棄却',
    inconclusive: '判断保留',
  },
  severity: { low: '低', medium: '中', high: '高', critical: '重大' },
  relation: { suggests: '示唆', derives: '派生', supports: '支持', refutes: '反証' },
  phase: {
    triage: 'トリアージ',
    hypotheses: '仮説立案',
    evidence: '証拠収集',
    convergence: '仮説の収束',
    resolution: '特定完了',
  },
  phaseLabel: (letter, name) => `Phase ${letter}: ${name}`,
  confidenceTitle: (pct) => `確信度 ${pct}%`,
  stream: {
    toolbar: 'ストリームと再生操作',
    dataSource: 'データソース',
    mode: { live: 'ライブ SSE', mock: 'ローカルモック', static: '静的サンプル' },
    connection: {
      connected: 'SSE 接続中',
      connecting: '接続中',
      reconnecting: '再接続中',
      disconnected: '未接続',
      local: 'ローカル動作',
      static: '静的データ',
    },
    clients: (n) => `接続中クライアント: ${n} 件`,
    playback: '再生操作',
    play: '再生',
    replay: '再実行',
    pause: '一時停止',
    step: '1ステップ',
    runAll: 'すべて実行',
    reset: 'リセット',
    resetTitle: 'シナリオをリセット',
    playTitle: '調査シナリオを自動再生',
    replayTitle: '最初のステップからやり直す',
    nextStep: (title) => `次のステップ: ${title}`,
    complete: '全ステップ完了',
    duplicates: (n) => `重複 ${n}`,
    ignoredTitle: (n) => `重複・古いイベント ${n} 件を冪等スキップしました`,
    playing: '再生中',
  },
  filter: {
    toolbar: 'グラフフィルタ',
    kind: '種別',
    status: 'ステータス',
    showChip: (label) => `${label}を表示する`,
    hideChip: (label) => `${label}を非表示にする`,
    searchPlaceholder: 'ID・タイトル・クエリで検索…',
    searchLabel: 'ノードを検索',
    clearSearch: '検索をクリア',
    reset: 'フィルタ解除',
    resetTitle: 'フィルタ条件をすべてリセット',
    visibleTitle: '表示中ノード数 / 全ノード数',
  },
  canvas: {
    noMatchTitle: '条件に一致するノードがありません',
    noMatchHint: '種別・ステータス・検索語を調整するか、フィルタをリセットしてください。',
    layoutFailed: 'レイアウトの計算に失敗しました',
    showMiniMap: 'ミニマップを表示',
    hideMiniMap: 'ミニマップを隠す',
    direction: { RIGHT: '左 → 右 (LR)', DOWN: '上 → 下 (TB)' },
    directionTitle: (current) => `レイアウト方向: ${current} · クリックで切り替え`,
  },
  panel: {
    tabs: 'サイドパネル',
    details: '詳細',
    events: (n) => `イベント (${n})`,
  },
  inspector: {
    panel: 'ノード詳細インスペクタ',
    overview: 'グラフ概要',
    legend: 'エッジの凡例',
    connections: '因果関係',
    evidence: '技術的根拠',
    nodes: 'ノード',
    edges: 'エッジ',
    distribution: '仮説ステータスの内訳',
    keyHypotheses: '注目の仮説',
    keyHypothesesEmpty: '現在のフィルタで表示できる仮説はありません。',
    selectHint: 'ノードをクリックすると、検証サマリーやクエリ、接続を確認できます。',
    close: 'インスペクタを閉じる',
    hidden: '現在のフィルタで非表示中',
    status: 'ステータス',
    confidence: '確信度',
    severity: '重要度',
    source: '取得元',
    updated: '更新日時',
    summary: '検証サマリー',
    references: '出典',
    referencesEmpty: '出典リンクは未登録です。根拠となるドキュメント・ダッシュボード・PR の URL を紐づけられます。',
    openReference: (title) => `「${title}」を新しいタブで開く`,
    query: 'クエリ',
    output: '出力ログ',
    copy: 'コピー',
    copied: 'コピー済み',
    incoming: (n) => `入力エッジ (${n})`,
    outgoing: (n) => `出力エッジ (${n})`,
    none: 'なし',
  },
  emptyState: {
    eyebrow: { live: 'ライブ SSE · localhost', mock: 'ローカルモック配信' },
    title: '調査シナリオは待機中です',
    hint: (id, total) =>
      `${id} の調査シナリオ${total ? `（全 ${total} ステップ）` : ''}を実行すると、仮説 DAG がイベント単位でリアルタイムに構築されます。`,
    start: { live: 'ライブ配信を開始', mock: 'モック配信を開始' },
    stepOnce: '1ステップ進める',
    runFull: '最後まで実行',
    switchToStatic: '静的サンプルを表示',
    waitingBefore: 'SSE サーバーへの接続を待機しています。',
    waitingOr: ' または ',
    waitingAfter: ' を起動してください。',
  },
  eventLog: {
    region: 'イベントログ',
    title: 'イベントストリーム',
    meta: (received, ignored, shown) => `受信 ${received} 件 · 冪等スキップ ${ignored} 件 · 最新 ${shown} 件を表示`,
    empty: 'イベントはまだ受信していません。「再生」または「1ステップ」で調査を開始してください。',
    select: (id) => `${id} を選択`,
  },
  events: {
    snapshot: (nodes, edges, version) => `${nodes} ノード · ${edges} エッジ · v${version}`,
    updated: '更新',
  },
  nodeRef: {
    jumpHint: 'クリックでグラフへ移動',
    edgeCount: (inCount, outCount) => `入力 ${inCount} · 出力 ${outCount}`,
    hidden: '現在のフィルタで非表示中',
  },
};

export const MESSAGES: Record<Locale, Messages> = { ja, en };
