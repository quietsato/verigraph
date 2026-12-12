import type { EdgeRelation, GraphEdge, GraphNode, HypothesisGraph } from '../domain/types.ts';
import { DEMO_REFERENCES as REF } from './demoReferences.ts';

/**
 * Static sample incident: checkout latency regression (INC-4127).
 *
 * The graph is intentionally a DAG rather than a tree:
 * - S1 and S2 both converge on H1 (DB pool exhaustion).
 * - H5 (retry-induced connection leak) is derived from both H1 and H3.
 * - E1 supports H1 while simultaneously refuting H2.
 * - H5 and H1 converge on the conclusion C1.
 * - C1 proposes the next action A1.
 *
 * Edge direction convention: evidence edges point from the evidence to the
 * hypothesis they bear on (`E1 --supports--> H1`).
 */

const t = (minute: number): string =>
  new Date(Date.UTC(2026, 10, 30, 9, minute, 0)).toISOString();

const detailBlocks = (query?: { lang: string; body: string }, output?: string): string => {
  const sections: string[] = [];
  if (query) sections.push(`#### Query\n\`\`\`${query.lang}\n${query.body}\n\`\`\``);
  if (output) sections.push(`#### Output\n\`\`\`log\n${output}\n\`\`\``);
  return sections.join('\n\n');
};

const nodeList: GraphNode[] = [
  // ── Symptoms ──────────────────────────────────────────────────────────
  {
    id: 'S1',
    kind: 'symptom',
    title: 'API P99 Latency Spike (>4.2s)',
    severity: 'critical',
    source: 'Prometheus · api-gateway',
    summary:
      'P99 latency on /api/v2/checkout and /api/v2/cart jumped from ~380ms to 4.2s+ at 09:02 UTC, sustained for 18 minutes. P50 only moved from 92ms to 140ms, pointing to a saturated shared resource rather than uniformly slower code.',
    detail: detailBlocks(
      {
        lang: 'promql',
        body: 'histogram_quantile(0.99,\n  sum by (le, route) (\n    rate(http_server_request_duration_seconds_bucket{service="api-gateway", route=~"/api/v2/(checkout|cart)"}[5m])\n  )\n)',
      },
      'route=/api/v2/checkout  08:55 0.381s  09:00 0.402s  09:02 2.914s  09:05 4.217s  09:10 4.388s\nroute=/api/v2/cart      08:55 0.212s  09:00 0.230s  09:02 1.804s  09:05 3.952s  09:10 4.106s',
    ),
    references: [REF.prometheusHistogramQuantile],
    createdAt: t(4),
    updatedAt: t(4),
  },
  {
    id: 'S2',
    kind: 'symptom',
    title: 'Checkout 503 Error Rate 12%',
    severity: 'high',
    source: 'ALB access logs · Loki',
    summary:
      'checkout-service returning 503 Service Unavailable on ~12% of requests. Errors started within a minute of the latency spike and are concentrated on POST /orders.',
    detail: detailBlocks(
      {
        lang: 'logql',
        body: 'sum by (status) (\n  count_over_time({app="checkout-service"} | json | status=~"5.." [1m])\n)\n/ ignoring(status) group_left\nsum(count_over_time({app="checkout-service"} [1m]))',
      },
      '09:03:12 POST /orders 503 upstream_response_time=30.001 err="request timeout acquiring resource"\n09:03:12 POST /orders 503 upstream_response_time=30.000 err="request timeout acquiring resource"\n09:03:14 POST /orders 201 upstream_response_time=3.882\n09:03:15 POST /orders 503 upstream_response_time=30.002 err="request timeout acquiring resource"',
    ),
    createdAt: t(5),
    updatedAt: t(5),
  },
  {
    id: 'S3',
    kind: 'symptom',
    title: 'order-worker Queue Backlog 48k msgs',
    severity: 'medium',
    source: 'RabbitMQ exporter',
    summary:
      'orders.fulfillment queue depth grew from <200 to 48k messages. Consumer ack rate dropped 70% while publish rate stayed flat.',
    detail: detailBlocks(
      {
        lang: 'promql',
        body: 'rabbitmq_queue_messages_ready{queue="orders.fulfillment"}\n- ignoring(instance) rabbitmq_queue_messages_ready{queue="orders.fulfillment"} offset 30m',
      },
      'queue=orders.fulfillment ready=48213 unacked=64 consumers=16 ack_rate=41.2/s publish_rate=137.9/s',
    ),
    createdAt: t(9),
    updatedAt: t(9),
  },

  // ── Hypotheses ────────────────────────────────────────────────────────
  {
    id: 'H1',
    kind: 'hypothesis',
    title: 'Postgres connection pool exhaustion',
    status: 'validated',
    summary:
      'All 50 HikariCP connections on checkout-service are checked out; requests queue for a connection until the 30s acquire timeout, explaining both the P99 tail and the 503s.',
    detail: detailBlocks(
      {
        lang: 'promql',
        body: 'max by (pod) (hikaricp_connections_active{pool="checkout-primary"})\n/ max by (pod) (hikaricp_connections_max{pool="checkout-primary"})',
      },
      'pod=checkout-7d9f-2xkq  active/max=50/50  pending=187\npod=checkout-7d9f-8mvn  active/max=50/50  pending=203\npod=checkout-7d9f-qq4t  active/max=50/50  pending=176',
    ),
    references: [REF.hikariSettings, REF.pgStatActivity],
    createdAt: t(7),
    updatedAt: t(26),
  },
  {
    id: 'H2',
    kind: 'hypothesis',
    title: 'Redis cache stampede on product catalog',
    status: 'invalidated',
    summary:
      'A mass TTL expiry of catalog keys could push read load to Postgres. Ruled out: cache hit ratio stayed at 99.1% and no key-expiry burst was observed.',
    detail: detailBlocks(
      {
        lang: 'promql',
        body: 'rate(redis_keyspace_hits_total[5m])\n/ (rate(redis_keyspace_hits_total[5m]) + rate(redis_keyspace_misses_total[5m]))',
      },
      'cache_hit_ratio 08:55 0.992  09:00 0.991  09:05 0.991  09:10 0.990',
    ),
    createdAt: t(7),
    updatedAt: t(19),
  },
  {
    id: 'H3',
    kind: 'hypothesis',
    title: 'Payment gateway (Stripe) degradation',
    status: 'inconclusive',
    summary:
      'Outbound calls to the payment provider show elevated P95, but the provider status page is green and the increase is within normal variance for this hour.',
    detail: detailBlocks(
      {
        lang: 'promql',
        body: 'histogram_quantile(0.95, sum by (le) (rate(http_client_request_duration_seconds_bucket{peer="api.stripe.com"}[5m])))',
      },
      'peer=api.stripe.com p95 08:55 0.61s  09:00 0.74s  09:05 1.12s  09:10 0.98s',
    ),
    references: [REF.stripeStatus],
    createdAt: t(8),
    updatedAt: t(22),
  },
  {
    id: 'H4',
    kind: 'hypothesis',
    title: 'Analytics job holding row locks on orders',
    status: 'investigating',
    summary:
      'The nightly revenue-rollup job was rescheduled to 09:00 UTC in last week\'s cron change. Its long transaction may hold locks on `orders`, stalling checkout writes and pinning pool connections.',
    detail: detailBlocks({
      lang: 'sql',
      body: "SELECT pid, usename, state, wait_event_type, now() - xact_start AS xact_age, left(query, 80)\nFROM pg_stat_activity\nWHERE datname = 'checkout' AND xact_start < now() - interval '30 seconds'\nORDER BY xact_age DESC;",
    }),
    createdAt: t(14),
    updatedAt: t(27),
  },
  {
    id: 'H5',
    kind: 'hypothesis',
    title: 'Retry storm leaking connections in checkout v2.31',
    status: 'pending',
    summary:
      'v2.31 added a retry wrapper around payment capture that runs inside an open DB transaction. Slow gateway responses + retries could hold connections far longer than intended.',
    detail: detailBlocks(
      {
        lang: 'bash',
        body: 'git log --oneline v2.30.4..v2.31.0 -- services/checkout/src/payment/',
      },
      'a91c3f2 feat(payment): retry capture with exponential backoff (max 4)\n6be0d17 refactor(payment): move capture into OrderTransaction scope',
    ),
    references: [REF.springTransactional],
    createdAt: t(16),
    updatedAt: t(16),
  },
  {
    id: 'H6',
    kind: 'hypothesis',
    title: 'CPU throttling on order-worker pods',
    status: 'pending',
    summary:
      'Worker pods have a 500m CPU limit. Throttling could slow consumers independently of the database.',
    detail: detailBlocks({
      lang: 'promql',
      body: 'sum by (pod) (rate(container_cpu_cfs_throttled_periods_total{container="order-worker"}[5m]))\n/ sum by (pod) (rate(container_cpu_cfs_periods_total{container="order-worker"}[5m]))',
    }),
    createdAt: t(11),
    updatedAt: t(11),
  },

  // ── Evidence ──────────────────────────────────────────────────────────
  {
    id: 'E1',
    kind: 'evidence',
    title: 'Pool telemetry + pg_stat_activity snapshot',
    source: 'HikariCP metrics · Postgres',
    summary:
      'Pool pinned at 50/50 with 180–200 pending acquires per pod, while Postgres shows 147 `idle in transaction` sessions. Read traffic from the cache layer is flat, so the DB pressure is not coming from cache misses.',
    detail: detailBlocks(
      {
        lang: 'sql',
        body: "SELECT state, count(*) AS sessions, max(now() - state_change) AS longest\nFROM pg_stat_activity\nWHERE datname = 'checkout'\nGROUP BY state ORDER BY sessions DESC;",
      },
      '        state        | sessions |     longest\n---------------------+----------+-----------------\n idle in transaction |      147 | 00:04:51.204\n active              |       12 | 00:00:38.917\n idle                |        3 | 00:00:00.412\n(3 rows)\n\nhikaricp_connections_pending{pool="checkout-primary"} 203\nredis_db_keys_expired_rate_5m 3.1/s (baseline 2.9/s)',
    ),
    references: [REF.pgStatActivity, REF.hikariSettings],
    createdAt: t(18),
    updatedAt: t(18),
  },
  {
    id: 'E2',
    kind: 'evidence',
    title: 'Redis hit ratio steady at 99.1%',
    source: 'redis_exporter',
    summary:
      'No drop in hit ratio or spike in evictions/expirations during the incident window. A stampede would show a sharp miss burst.',
    detail: detailBlocks(
      {
        lang: 'promql',
        body: 'sum(rate(redis_evicted_keys_total[1m])) + sum(rate(redis_expired_keys_total[1m]))',
      },
      '09:00 3.0/s  09:02 3.2/s  09:04 3.1/s  09:06 2.9/s  09:08 3.0/s',
    ),
    createdAt: t(19),
    updatedAt: t(19),
  },
  {
    id: 'E3',
    kind: 'evidence',
    title: 'Slow query log: 38s lock wait on orders',
    source: 'postgres slow log',
    summary:
      'checkout INSERT/UPDATE statements waited up to 38s on a RowExclusiveLock held by pid 48211 (role: analytics_ro→analytics_rw).',
    detail: detailBlocks(
      {
        lang: 'logql',
        body: '{job="postgres"} |= "still waiting for" |= "orders" | logfmt',
      },
      '2026-11-30 09:04:17 UTC [51877] LOG:  process 51877 still waiting for ShareLock on transaction 99812734 after 1000.112 ms\n2026-11-30 09:04:17 UTC [51877] DETAIL:  Process holding the lock: 48211. Wait queue: 51877, 51902, 51911.\n2026-11-30 09:04:54 UTC [51877] LOG:  duration: 38012.448 ms  statement: UPDATE orders SET status = $1 WHERE id = $2',
    ),
    references: [REF.pgLogLockWaits, REF.pgExplicitLocking],
    createdAt: t(21),
    updatedAt: t(21),
  },
  {
    id: 'E4',
    kind: 'evidence',
    title: 'Stripe P95 within weekly envelope',
    source: 'Grafana · external deps',
    summary:
      'Provider latency rose to 1.12s P95 but the same hour last week peaked at 1.05s. Not enough to account for a 4s P99 on its own.',
    detail: detailBlocks(
      {
        lang: 'promql',
        body: 'histogram_quantile(0.95, sum by (le) (rate(http_client_request_duration_seconds_bucket{peer="api.stripe.com"}[5m] offset 1w)))',
      },
      'this_week_peak_p95=1.12s  last_week_peak_p95=1.05s  stddev=0.18s',
    ),
    references: [REF.stripeStatus],
    createdAt: t(22),
    updatedAt: t(22),
  },

  // ── Conclusion ────────────────────────────────────────────────────────
  {
    id: 'C1',
    kind: 'conclusion',
    title: 'Move payment capture retry outside DB transaction',
    summary:
      'v2.31 retries payment capture inside OrderTransaction, so connections stay pinned during backoff and the HikariCP pool runs dry. H5 is the root cause and H1 the failure mechanism. Fix: move PaymentCapture.captureWithRetry outside OrderTransaction.commit() and cap the HikariCP connection wait and retry backoff.',
    detail: [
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
    ].join('\n'),
    references: [REF.springTransactional, REF.hikariSettings],
    createdAt: t(29),
    updatedAt: t(29),
  },

  // ── Next action ───────────────────────────────────────────────────────
  {
    id: 'A1',
    kind: 'next_action',
    title: 'Ship fix PR: decouple capture retry and lower HikariCP timeout',
    summary:
      'Implements C1: move PaymentCapture.captureWithRetry outside OrderTransaction.commit(), lower HikariCP connectionTimeout from 30s to 3s, cap capture retries at 2, and add a pool-saturation regression test.',
    detail: [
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
    ].join('\n'),
    references: [REF.springTransactional, REF.hikariSettings],
    createdAt: t(30),
    updatedAt: t(30),
  },
];

let edgeSeq = 0;
const edge = (
  source: string,
  target: string,
  relation: EdgeRelation,
  minute: number,
  label?: string,
): GraphEdge => {
  edgeSeq += 1;
  return {
    id: `e${edgeSeq}-${source}-${target}`,
    source,
    target,
    relation,
    ...(label ? { label } : {}),
    createdAt: t(minute),
  };
};

const edgeList: GraphEdge[] = [
  // Symptoms converge on shared hypotheses
  edge('S1', 'H1', 'suggests', 7),
  edge('S2', 'H1', 'suggests', 7),
  edge('S1', 'H2', 'suggests', 7),
  edge('S2', 'H3', 'suggests', 8),
  edge('S3', 'H1', 'suggests', 10, 'consumers share pool'),
  edge('S3', 'H6', 'suggests', 11),

  // Sub-hypotheses (H5 converges from H1 and H3)
  edge('H1', 'H4', 'derives', 14, 'who holds connections?'),
  edge('H1', 'H5', 'derives', 16),
  edge('H3', 'H5', 'derives', 16, 'slow capture × retries'),

  // Evidence — E1 both supports H1 and refutes H2
  edge('E1', 'H1', 'supports', 18),
  edge('E1', 'H2', 'refutes', 18, 'cache traffic flat'),
  edge('E2', 'H2', 'refutes', 19),
  edge('E3', 'H4', 'supports', 21, 'lock holder = analytics'),
  edge('E3', 'H1', 'supports', 21),
  edge('E4', 'H3', 'refutes', 22, 'within variance'),

  // Conclusion — H5 and H1 converge on C1
  edge('H5', 'C1', 'concludes', 29, 'root cause'),
  edge('H1', 'C1', 'concludes', 29, 'mechanism'),

  // Next action — C1 proposes the fix PR A1
  edge('C1', 'A1', 'proposes', 30, 'fix PR'),
];

export const sampleGraph: HypothesisGraph = {
  nodes: Object.fromEntries(nodeList.map((n) => [n.id, n])),
  edges: Object.fromEntries(edgeList.map((e) => [e.id, e])),
  version: 1,
};
