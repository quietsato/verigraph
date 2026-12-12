import type { GraphEdge, GraphNode, HypothesisGraph, NodeReference } from '../domain/types.ts';
import type { Locale } from './locale.ts';

/**
 * Presentation-only translations for the built-in INC-4127 demo.
 *
 * The domain, agent and server stay locale-agnostic and always emit the
 * English originals. The UI swaps in a Japanese rendering by exact string
 * match, so text from any other agent passes through untouched and switching
 * locale never requires reconnecting the stream. Source names and raw
 * code-block details are technical identifiers and are deliberately left
 * as-is. A demo `detail` with prose is translated as one whole Markdown string.
 */
const JA: Readonly<Record<string, string>> = {
  // ── Incident ───────────────────────────────────────────────────────────
  'Checkout latency regression': 'チェックアウト API レイテンシ悪化',

  // ── Node titles ────────────────────────────────────────────────────────
  'API P99 Latency Spike (>4.2s)': 'API P99 レイテンシ急騰 (>4.2s)',
  'Checkout 503 Error Rate 12%': 'チェックアウト 503 エラー率 12%',
  'order-worker Queue Backlog 48k msgs': 'order-worker キュー滞留（4.8万件）',
  'Postgres connection pool exhaustion': 'Postgres コネクションプール枯渇',
  'Redis cache stampede on product catalog': '商品カタログの Redis キャッシュスタンピード',
  'Payment gateway (Stripe) degradation': '決済ゲートウェイ (Stripe) 性能劣化',
  'Analytics job holding row locks on orders': '分析ジョブによる orders 行ロック滞留',
  'Retry storm leaking connections in checkout v2.31': 'checkout v2.31 のリトライ多発による接続リーク',
  'CPU throttling on order-worker pods': 'order-worker Pod の CPU スロットリング',
  'Pool telemetry + pg_stat_activity snapshot': 'プールメトリクス & pg_stat_activity 採取',
  'Redis hit ratio steady at 99.1%': 'Redis キャッシュヒット率 99.1% で安定',
  'Slow query log: 38s lock wait on orders': 'スロークエリ: orders で最大 38 秒のロック待ち',
  'Stripe P95 within weekly envelope': 'Stripe P95 は週次通常レンジ内',
  'Thread dump: capture retries inside OrderTransaction': 'スレッドダンプ: OrderTransaction 内の決済リトライ滞留',
  'Move payment capture retry outside DB transaction': '決済確定のリトライを DB トランザクションの外へ移す',
  'Ship fix PR: decouple capture retry and lower HikariCP timeout':
    '修正 PR を出す: 決済確定リトライの切り離しと HikariCP タイムアウトの短縮',

  // ── Reference titles (URLs are never translated) ─────────────────────
  'Prometheus docs: histogram_quantile()': 'Prometheus ドキュメント: histogram_quantile()',
  'HikariCP README: frequently used settings': 'HikariCP README: よく使う設定項目',
  'PostgreSQL docs: pg_stat_activity view': 'PostgreSQL ドキュメント: pg_stat_activity ビュー',
  'PostgreSQL docs: explicit locking': 'PostgreSQL ドキュメント: 明示的ロック',
  'PostgreSQL docs: log_lock_waits': 'PostgreSQL ドキュメント: log_lock_waits 設定',
  'Spring Framework docs: @Transactional settings': 'Spring Framework ドキュメント: @Transactional の設定',
  'Stripe system status': 'Stripe システムステータス',

  // ── Node summaries (static sample) ─────────────────────────────────────
  'P99 latency on /api/v2/checkout and /api/v2/cart jumped from ~380ms to 4.2s+ at 09:02 UTC, sustained for 18 minutes. P50 only moved from 92ms to 140ms, pointing to a saturated shared resource rather than uniformly slower code.':
    '09:02 UTC に /api/v2/checkout と /api/v2/cart の P99 レイテンシが約 380ms から 4.2s 超へ急騰し、18 分間継続。一方 P50 は 92ms → 140ms 程度にとどまっており、処理全体の低速化ではなく共有リソースの飽和が疑われる。',
  'checkout-service returning 503 Service Unavailable on ~12% of requests. Errors started within a minute of the latency spike and are concentrated on POST /orders.':
    'checkout-service でリクエストの約 12% が 503 Service Unavailable を返却。レイテンシ急騰の 1 分以内に発生し、POST /orders に集中している。',
  'orders.fulfillment queue depth grew from <200 to 48k messages. Consumer ack rate dropped 70% while publish rate stayed flat.':
    'orders.fulfillment キューの滞留数が 200 件未満から 4.8 万件へ増加。publish レートは横ばいだが、コンシューマーの ack レートが 70% 低下している。',
  'All 50 HikariCP connections on checkout-service are checked out; requests queue for a connection until the 30s acquire timeout, explaining both the P99 tail and the 503s.':
    'checkout-service の HikariCP コネクション 50 本すべてが使用中（枯渇状態）。後続リクエストは 30 秒の取得タイムアウトまで待機キューに滞留しており、P99 テール遅延と 503 の双方を矛盾なく説明できる。',
  'A mass TTL expiry of catalog keys could push read load to Postgres. Ruled out: cache hit ratio stayed at 99.1% and no key-expiry burst was observed.':
    '商品カタログキーの一斉 TTL 失効により Postgres へ読み取り負荷が集中する可能性を検証。棄却: ヒット率は 99.1% を維持しており、キー失効の急増も確認されなかった。',
  'Outbound calls to the payment provider show elevated P95, but the provider status page is green and the increase is within normal variance for this hour.':
    '決済プロバイダ向け通信の P95 はやや上昇しているが、ステータスページは正常であり、同時間帯の通常変動レンジ内に収まっている。',
  "The nightly revenue-rollup job was rescheduled to 09:00 UTC in last week's cron change. Its long transaction may hold locks on `orders`, stalling checkout writes and pinning pool connections.":
    '先週の cron 変更で夜間 revenue-rollup ジョブが 09:00 UTC 実行へ移動。長時間トランザクションが `orders` テーブルのロックを保持し、チェックアウトの書き込みとプール接続を滞留させている可能性がある。',
  'v2.31 added a retry wrapper around payment capture that runs inside an open DB transaction. Slow gateway responses + retries could hold connections far longer than intended.':
    'v2.31 で DB トランザクションを開いたまま決済確定をリトライするラッパーが導入された。決済応答の遅延とリトライが重なると、コネクションが想定以上に長時間占有される。',
  'Worker pods have a 500m CPU limit. Throttling could slow consumers independently of the database.':
    'ワーカー Pod の CPU 上限は 500m。DB 負荷とは独立して、CPU スロットリングがコンシューマー処理を遅延させている可能性がある。',
  'Pool pinned at 50/50 with 180–200 pending acquires per pod, while Postgres shows 147 `idle in transaction` sessions. Read traffic from the cache layer is flat, so the DB pressure is not coming from cache misses.':
    '全 Pod でプール使用率が 50/50 に張り付き、取得待ちが Pod あたり 180〜200 件発生。Postgres 側でも `idle in transaction` セッションが 147 件に達している。一方キャッシュ層からの参照負荷は横ばいであり、キャッシュミス起因ではない。',
  'No drop in hit ratio or spike in evictions/expirations during the incident window. A stampede would show a sharp miss burst.':
    '障害時間帯にヒット率低下や eviction・TTL 失効のスパイクは確認されず。キャッシュスタンピードであれば急激なミス増が現れるはずであり、仮説と矛盾する。',
  'checkout INSERT/UPDATE statements waited up to 38s on a RowExclusiveLock held by pid 48211 (role: analytics_ro→analytics_rw).':
    'checkout の INSERT/UPDATE 文が、pid 48211（ロール: analytics_ro→analytics_rw）の保持する RowExclusiveLock で最大 38 秒待機していた。',
  'Provider latency rose to 1.12s P95 but the same hour last week peaked at 1.05s. Not enough to account for a 4s P99 on its own.':
    'プロバイダ P95 は 1.12s まで上昇したが、先週同時間帯のピークも 1.05s であり、単独で 4 秒超の P99 悪化を引き起こす要因とは言えない。',

  // ── Node summaries (streamed scenario) ─────────────────────────────────
  'P99 on /api/v2/checkout and /api/v2/cart jumped from ~380ms to 4.2s+ at 09:02 UTC while P50 barely moved, pointing to a saturated shared resource.':
    '09:02 UTC に /api/v2/checkout と /api/v2/cart の P99 が約 380ms から 4.2s 超へ急騰した一方、P50 はほぼ横ばい。共有リソースの飽和が疑われる。',
  'checkout-service returns 503 on ~12% of POST /orders, starting within a minute of the latency spike.':
    'checkout-service で POST /orders の約 12% が 503 を返却。レイテンシ急騰の 1 分以内に発生した。',
  'A 30s "timeout acquiring resource" matches the HikariCP acquire timeout and would explain both the tail and the 503s.':
    '30 秒の "timeout acquiring resource" は HikariCP の取得タイムアウト設定と一致し、P99 テール遅延と 503 の双方を説明できる。',
  'A mass TTL expiry of catalog keys could push read load onto Postgres.':
    '商品カタログキーの一斉 TTL 失効により、Postgres へ読み取り負荷が集中している可能性がある。',
  'POST /orders captures payment synchronously; a slow provider would stall order creation.':
    'POST /orders は決済確定を同期実行しているため、プロバイダ遅延が注文作成を滞留させる可能性がある。',
  'Pool pinned at 50/50 with ~200 pending acquires per pod and 147 `idle in transaction` sessions, while cache-driven read traffic stayed flat.':
    '全 Pod でプール使用率が 50/50 に張り付き、取得待ち約 200 件・`idle in transaction` 147 セッションを観測。一方、キャッシュ経由の読み取り負荷は横ばいだった。',
  'Ruled out: cache hit ratio stayed at 99.1% and no key-expiry burst was observed.':
    '棄却: キャッシュヒット率は 99.1% を維持しており、キー失効スパイクも観測されなかった。',
  'All 50 HikariCP connections are checked out on every pod; requests queue until the 30s acquire timeout.':
    '全 Pod で HikariCP コネクション 50 本すべてが使用中となり、リクエストが 30 秒の取得タイムアウトまで待機キューに滞留している。',
  'v2.31 retries payment capture inside an open DB transaction; slow captures plus retries would pin connections.':
    'v2.31 では DB トランザクション内で決済確定をリトライしており、決済遅延とリトライの重複で接続が長時間占有される。',
  "Last week's cron change moved the revenue-rollup job to 09:00 UTC; a long transaction could pin pool connections.":
    '先週の cron 変更で revenue-rollup ジョブが 09:00 UTC 実行へ移動。長時間トランザクションによるプール占有の可能性がある。',
  'Provider P95 peaked at 1.12s vs 1.05s at the same hour last week; not enough for a 4s P99 alone.':
    'プロバイダ P95 のピークは 1.12s（先週同時間帯は 1.05s）で、単独では 4 秒超の P99 悪化を説明できない。',
  'Provider latency is elevated but within normal variance; it may amplify retries but is not a root cause on its own.':
    'プロバイダ遅延はやや高めだが通常変動レンジ内。リトライを増幅する副次要因にはなり得るが、単独の根本原因ではない。',
  '46 of 50 pool-holding threads are sleeping in RetryPolicy.backoff() inside OrderTransaction.commit().':
    'プール接続を保持中の 50 スレッドのうち 46 本が、OrderTransaction.commit() 内の RetryPolicy.backoff() で待機状態になっていた。',
  'Root cause: v2.31 retries payment capture inside the order transaction, pinning pool connections during backoff.':
    '根本原因を特定: v2.31 が注文トランザクション内で決済確定をリトライし、バックオフ待機中も DB 接続を占有し続けていた。',
  'Pool exhaustion caused by connections held across payment retries (H5) explains both the P99 spike and the 503s.':
    '決済リトライ中の接続占有（H5）に起因するコネクションプール枯渇により、P99 急騰と 503 エラーの双方が発生していた。',

  // ── Conclusion summary and verification details ────────────────────────
  'v2.31 retries payment capture inside OrderTransaction, so connections stay pinned during backoff and the HikariCP pool runs dry. H5 is the root cause and H1 the failure mechanism. Fix: move PaymentCapture.captureWithRetry outside OrderTransaction.commit() and cap the HikariCP connection wait and retry backoff.':
    'v2.31 は OrderTransaction の中で決済確定をリトライしており、バックオフ待機中も接続を占有し続けたため HikariCP のプールが枯渇した。H5 が根本原因、H1 が障害メカニズムである。対処として PaymentCapture.captureWithRetry を OrderTransaction.commit() の外へ移し、HikariCP の接続待ち時間とリトライのバックオフに上限を設ける。',
  [[
    '**Causal chain**',
    '',
    '1. v2.31 calls `PaymentCapture.captureWithRetry` inside `OrderTransaction.commit()` (H5).',
    '2. Each retry sleeps in `RetryPolicy.backoff()` while holding a pool connection.',
    '3. The 50-connection HikariCP pool runs dry and requests wait up to 30s for a connection (H1).',
    '4. Checkout P99 exceeds 4.2s and ~12% of `POST /orders` fail with 503 (S1, S2).',
    '',
    '**Why move the retry?**',
    '',
    'Adding connections would absorb a short burst but still hold connections during backoff (H5). Moving the retry releases them earlier. The trade-off is that an order can commit before capture succeeds. Check that a retry cannot charge twice before rollout.',
    '',
    'The lock wait in E3 may also contribute. If checkout still stalls after connections are released, revisit H4 before attributing all delays to payment retries.',
    '',
    '**Remediation**',
    '',
    '- Commit the order first, then capture payment outside the transaction.',
    '- Lower HikariCP `connectionTimeout` from 30s to 3s so callers fail fast instead of queuing.',
    '- Cap capture retries at 2 with jittered backoff, keeping the total budget below the request timeout.',
  ].join('\n')]: [
    '**因果関係**',
    '',
    '1. v2.31 が `OrderTransaction.commit()` の中で `PaymentCapture.captureWithRetry` を呼んでいる。H5 に該当する。',
    '2. リトライのたびに、プール接続を保持したまま `RetryPolicy.backoff()` で待機する。',
    '3. 50 本の HikariCP プールが枯渇し、リクエストは接続取得のために最大 30 秒待たされる。H1 に該当する。',
    '4. その結果、チェックアウトの P99 が 4.2 秒を超え、`POST /orders` の約 12% が 503 で失敗した。S1 と S2 に該当する。',
    '',
    '**なぜリトライを外に移すのか**',
    '',
    '接続数を増やせば一時的な集中には耐えられるが、リトライを待つ間も接続を占有する（H5）。接続を早く返す方を優先したい。ただし、決済に成功する前に注文が確定し得る。リリース前に、再試行しても二重に請求されないことを確かめる。',
    '',
    'E3 のロック待ちも遅延の一因かもしれない。接続を返しても遅延が続くなら、すべての原因を決済リトライに求めず、H4 を再検証する。',
    '',
    '**対処**',
    '',
    '- 先に注文をコミットし、決済確定はトランザクションの外で行う。',
    '- HikariCP の `connectionTimeout` を 30 秒から 3 秒に下げ、待ち行列に並ばず早期に失敗させる。',
    '- 決済確定のリトライは最大 2 回とし、ジッター付きバックオフの合計時間をリクエストタイムアウト未満に収める。',
  ].join('\n'),

  // ── Next action summary and verification details ───────────────────────
  'Implements C1: move PaymentCapture.captureWithRetry outside OrderTransaction.commit(), lower HikariCP connectionTimeout from 30s to 3s, cap capture retries at 2, and add a pool-saturation regression test.':
    'C1 の対処を実装する。PaymentCapture.captureWithRetry を OrderTransaction.commit() の外へ移し、HikariCP の connectionTimeout を 30 秒から 3 秒に下げ、決済確定のリトライを最大 2 回に制限したうえで、プール飽和を再現する回帰テストを追加する。',
  [[
    '**Implementation**',
    '',
    '1. Commit the order in `OrderTransaction.commit()`, then call `PaymentCapture.captureWithRetry` after the commit.',
    '2. Lower HikariCP `connectionTimeout` from 30s to 3s.',
    '3. Cap capture retries at 2 with jittered backoff.',
    '4. Add a regression test that saturates the pool with slow captures and asserts no connection is held during backoff.',
    '',
    '**Rollout verification**',
    '',
    '1. Canary at 10% and watch HikariCP pending threads stay near 0.',
    '2. Confirm checkout P99 returns below 1s and the `POST /orders` 503 rate below 0.1%.',
    '3. Roll out to 100% and close INC-4127.',
  ].join('\n')]: [
    '**実装**',
    '',
    '1. `OrderTransaction.commit()` で注文を先にコミットし、`PaymentCapture.captureWithRetry` はコミット後に呼ぶ。',
    '2. HikariCP の `connectionTimeout` を 30 秒から 3 秒に下げる。',
    '3. 決済確定のリトライをジッター付きバックオフで最大 2 回に制限する。',
    '4. 遅い決済確定でプールを飽和させ、バックオフ中に接続を保持しないことを確かめる回帰テストを追加する。',
    '',
    '**ロールアウト時の確認**',
    '',
    '1. 10% のカナリアで、HikariCP の待機スレッド数がほぼ 0 のままであることを確認する。',
    '2. チェックアウトの P99 が 1 秒未満に、`POST /orders` の 503 率が 0.1% 未満に戻ることを確認する。',
    '3. 100% にロールアウトし、INC-4127 をクローズする。',
  ].join('\n'),

  // ── Custom edge labels ─────────────────────────────────────────────────
  'root cause': '根本原因',
  'mechanism': '障害メカニズム',
  'fix PR': '修正 PR',
  'consumers share pool': '同一プールを共有',
  'who holds connections?': '接続保持元の特定',
  'slow capture × retries': '決済遅延 × リトライ',
  'cache traffic flat': 'キャッシュ負荷は横ばい',
  'lock holder = analytics': 'ロック保持元 = 分析ジョブ',
  'within variance': '通常レンジ内',
  'acquire timeout = 30s': '取得タイムアウト = 30s',
  'retries hold connections': 'リトライ中の接続占有',
  'amplifier only': '増幅要因のみ',

  // ── Scenario step titles ───────────────────────────────────────────────
  'Alert: API P99 latency spike': 'アラート検知: API P99 レイテンシ急騰',
  'Alert: checkout 503 error rate': 'アラート検知: チェックアウト 503 エラー率上昇',
  'Both symptoms point at DB pool exhaustion': '2 つの事象から DB プール枯渇を立案',
  'Latency could come from a cache stampede': 'キャッシュスタンピードを原因候補に追加',
  '503s could come from the payment gateway': '決済ゲートウェイ劣化を原因候補に追加',
  'Start investigating H1 and H2': 'H1・H2 の検証を開始',
  'Start investigating H3': 'H3 の検証を開始',
  'Pool telemetry supports H1 and refutes H2': 'プールメトリクスが H1 を支持・H2 を反証',
  'Rule out the cache stampede': 'キャッシュスタンピード仮説を棄却',
  'Record pool saturation on H1': 'H1 にプール枯渇の検証結果を記録',
  'H1 and H3 converge on a retry-induced connection leak': 'H1・H3 からリトライ起因の接続リークへ収束',
  'Alternative holder: analytics job row locks': '別仮説を追加: 分析ジョブによる行ロック',
  'Stripe latency is within its weekly envelope': 'Stripe 遅延は週次通常レンジ内と確認',
  'Gateway degradation stays inconclusive': '決済ゲートウェイ劣化は判断保留に更新',
  'Start investigating H5': 'H5 の検証を開始',
  'Thread dump shows retries inside open transactions': 'スレッドダンプでトランザクション内リトライを確認',
  'Downgrade H3 -> H5 to an amplifier link': 'H3 → H5 を「増幅要因」として再関連付け',
  'Validate H5 as root cause': 'H5 を根本原因として立証',
  'Validate H1 as the failure mechanism': 'H1 を障害メカニズムとして立証',
  'Conclude: decouple payment retry from the transaction': '結論: 決済リトライをトランザクションから切り離す',
  'Propose next action: ship the fix PR': 'ネクストアクションを提案: 修正 PR を出す',
};

const DICTIONARIES: Readonly<Record<Locale, Readonly<Record<string, string>> | null>> = {
  en: null,
  ja: JA,
};

/** Translates a known demo string; anything else is returned unchanged. */
export function localizeText(text: string, locale: Locale): string;
export function localizeText(text: string | undefined, locale: Locale): string | undefined;
export function localizeText(text: string | undefined, locale: Locale): string | undefined {
  if (text === undefined) return undefined;
  const dict = DICTIONARIES[locale];
  return (dict && Object.hasOwn(dict, text) ? dict[text] : undefined) ?? text;
}

// Cache per source object so unchanged nodes and edges keep their identity
// across renders, which keeps memoized node components from re-rendering.
const nodeCache: Record<Locale, WeakMap<GraphNode, GraphNode>> = { ja: new WeakMap(), en: new WeakMap() };
const edgeCache: Record<Locale, WeakMap<GraphEdge, GraphEdge>> = { ja: new WeakMap(), en: new WeakMap() };

export function localizeNode(node: GraphNode, locale: Locale): GraphNode {
  if (!DICTIONARIES[locale]) return node;
  const cached = nodeCache[locale].get(node);
  if (cached) return cached;
  const title = localizeText(node.title, locale);
  const summary = localizeText(node.summary, locale);
  const detail = localizeText(node.detail, locale);
  const references = localizeReferences(node.references, locale);
  const localized =
    title === node.title && summary === node.summary && detail === node.detail && references === node.references
      ? node
      : {
          ...node,
          title,
          ...(summary !== undefined ? { summary } : {}),
          ...(detail !== undefined ? { detail } : {}),
          ...(references !== undefined ? { references } : {}),
        };
  nodeCache[locale].set(node, localized);
  return localized;
}

/** Translates known reference titles; returns the same array when nothing changes. */
function localizeReferences(
  references: readonly NodeReference[] | undefined,
  locale: Locale,
): readonly NodeReference[] | undefined {
  if (!references) return references;
  let changed = false;
  const out = references.map((ref) => {
    const title = localizeText(ref.title, locale);
    if (title === ref.title) return ref;
    changed = true;
    return { ...ref, title };
  });
  return changed ? out : references;
}

export function localizeEdge(edge: GraphEdge, locale: Locale): GraphEdge {
  if (!DICTIONARIES[locale] || edge.label === undefined) return edge;
  const cached = edgeCache[locale].get(edge);
  if (cached) return cached;
  const label = localizeText(edge.label, locale);
  const localized = label === edge.label ? edge : { ...edge, label };
  edgeCache[locale].set(edge, localized);
  return localized;
}

/** Display copy of a graph. Returns the same object for untranslated locales. */
export function localizeGraph(graph: HypothesisGraph, locale: Locale): HypothesisGraph {
  if (!DICTIONARIES[locale]) return graph;
  return {
    ...graph,
    nodes: Object.fromEntries(Object.entries(graph.nodes).map(([id, n]) => [id, localizeNode(n, locale)])),
    edges: Object.fromEntries(Object.entries(graph.edges).map(([id, e]) => [id, localizeEdge(e, locale)])),
  };
}

/**
 * Extra text a search should match for a node: its localized title and summary
 * in the given locale, so a search hits both the original and the translation.
 */
export function localizedSearchText(node: GraphNode, locale: Locale): string[] {
  const out: string[] = [];
  const title = localizeText(node.title, locale);
  const summary = localizeText(node.summary, locale);
  if (title !== node.title) out.push(title);
  if (summary !== undefined && summary !== node.summary) out.push(summary);
  return out;
}
