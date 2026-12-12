import type { GraphEvent, GraphEventListener, SnapshotEvent } from '../domain/events.ts';
import { GraphStore } from '../domain/graphStore.ts';
import type { HypothesisGraph, Timestamp } from '../domain/types.ts';
import { DEMO_REFERENCES as REF } from '../data/demoReferences.ts';
import { InvestigationAgent } from './investigationAgent.ts';

/**
 * Deterministic, scripted replay of incident INC-4127 (checkout latency
 * regression). Each step talks only to `InvestigationAgent`; the controller
 * owns a `GraphStore` with a virtual clock pinned to each step's time, so a
 * replay produces identical events every run.
 */

export type InvestigationPhase = 'triage' | 'hypotheses' | 'evidence' | 'convergence' | 'resolution';

export interface InvestigationStep {
  id: string;
  phase: InvestigationPhase;
  title: string;
  /** Virtual wall-clock time at which the step happens. */
  at: Timestamp;
  run: (agent: InvestigationAgent) => void;
}

export const SCENARIO_INCIDENT = {
  id: 'INC-4127',
  title: 'Checkout latency regression',
} as const;

const at = (minute: number): Timestamp => new Date(Date.UTC(2026, 10, 30, 9, minute, 0)).toISOString();

const detailBlocks = (query?: { lang: string; body: string }, output?: string): string => {
  const sections: string[] = [];
  if (query) sections.push(`#### Query\n\`\`\`${query.lang}\n${query.body}\n\`\`\``);
  if (output) sections.push(`#### Output\n\`\`\`log\n${output}\n\`\`\``);
  return sections.join('\n\n');
};

export const SCENARIO_START: Timestamp = at(0);

export const INC_4127_STEPS: readonly InvestigationStep[] = [
  // ── Phase A: Triage ───────────────────────────────────────────────────
  {
    id: 'triage-latency',
    phase: 'triage',
    title: 'Alert: API P99 latency spike',
    at: at(4),
    run: (agent) => {
      agent.addSymptom({
        id: 'S1',
        title: 'API P99 Latency Spike (>4.2s)',
        severity: 'critical',
        source: 'Prometheus · api-gateway',
        summary:
          'P99 on /api/v2/checkout and /api/v2/cart jumped from ~380ms to 4.2s+ at 09:02 UTC while P50 barely moved, pointing to a saturated shared resource.',
        detail: detailBlocks(
          {
            lang: 'promql',
            body: 'histogram_quantile(0.99, sum by (le, route) (rate(http_server_request_duration_seconds_bucket{service="api-gateway"}[5m])))',
          },
          'route=/api/v2/checkout  08:55 0.381s  09:02 2.914s  09:05 4.217s  09:10 4.388s',
        ),
        references: [REF.prometheusHistogramQuantile],
      });
    },
  },
  {
    id: 'triage-503',
    phase: 'triage',
    title: 'Alert: checkout 503 error rate',
    at: at(5),
    run: (agent) => {
      agent.addSymptom({
        id: 'S2',
        title: 'Checkout 503 Error Rate 12%',
        severity: 'high',
        source: 'ALB access logs · Loki',
        summary: 'checkout-service returns 503 on ~12% of POST /orders, starting within a minute of the latency spike.',
        detail: detailBlocks(
          {
            lang: 'logql',
            body: 'sum by (status) (count_over_time({app="checkout-service"} | json | status=~"5.." [1m]))',
          },
          '09:03:12 POST /orders 503 upstream_response_time=30.001 err="request timeout acquiring resource"',
        ),
      });
    },
  },

  // ── Phase B: Hypotheses ───────────────────────────────────────────────
  {
    id: 'hypothesis-pool',
    phase: 'hypotheses',
    title: 'Both symptoms point at DB pool exhaustion',
    at: at(7),
    run: (agent) => {
      agent.addHypothesis({
        id: 'H1',
        title: 'Postgres connection pool exhaustion',
        summary: 'A 30s "timeout acquiring resource" matches the HikariCP acquire timeout and would explain both the tail and the 503s.',
        references: [REF.hikariSettings],
        links: [
          { fromNodeId: 'S1', relation: 'suggests' },
          { fromNodeId: 'S2', relation: 'suggests', label: 'acquire timeout = 30s' },
        ],
      });
    },
  },
  {
    id: 'hypothesis-cache',
    phase: 'hypotheses',
    title: 'Latency could come from a cache stampede',
    at: at(7),
    run: (agent) => {
      agent.addHypothesis({
        id: 'H2',
        title: 'Redis cache stampede on product catalog',
        summary: 'A mass TTL expiry of catalog keys could push read load onto Postgres.',
        links: [{ fromNodeId: 'S1', relation: 'suggests' }],
      });
    },
  },
  {
    id: 'hypothesis-gateway',
    phase: 'hypotheses',
    title: '503s could come from the payment gateway',
    at: at(8),
    run: (agent) => {
      agent.addHypothesis({
        id: 'H3',
        title: 'Payment gateway (Stripe) degradation',
        summary: 'POST /orders captures payment synchronously; a slow provider would stall order creation.',
        references: [REF.stripeStatus],
        links: [{ fromNodeId: 'S2', relation: 'suggests' }],
      });
    },
  },
  {
    id: 'investigate-pool-and-cache',
    phase: 'hypotheses',
    title: 'Start investigating H1 and H2',
    at: at(9),
    run: (agent) => {
      agent.updateHypothesisStatus('H1', 'investigating');
      agent.updateHypothesisStatus('H2', 'investigating');
    },
  },
  {
    id: 'investigate-gateway',
    phase: 'hypotheses',
    title: 'Start investigating H3',
    at: at(10),
    run: (agent) => {
      agent.updateHypothesisStatus('H3', 'investigating');
    },
  },

  // ── Phase C: Evidence & cross-impact ──────────────────────────────────
  {
    id: 'evidence-pool-telemetry',
    phase: 'evidence',
    title: 'Pool telemetry supports H1 and refutes H2',
    at: at(18),
    run: (agent) => {
      agent.addEvidence({
        id: 'E1',
        title: 'Pool telemetry + pg_stat_activity snapshot',
        source: 'HikariCP metrics · Postgres',
        summary:
          'Pool pinned at 50/50 with ~200 pending acquires per pod and 147 `idle in transaction` sessions, while cache-driven read traffic stayed flat.',
        detail: detailBlocks(
          {
            lang: 'sql',
            body: "SELECT state, count(*) FROM pg_stat_activity WHERE datname = 'checkout' GROUP BY state;",
          },
          'idle in transaction | 147\nactive              |  12\nhikaricp_connections_pending 203\nredis_hit_ratio 0.991',
        ),
        references: [REF.pgStatActivity, REF.hikariSettings],
        evaluations: [
          { targetId: 'H1', relation: 'supports' },
          { targetId: 'H2', relation: 'refutes', label: 'cache traffic flat' },
        ],
      });
    },
  },
  {
    id: 'invalidate-cache',
    phase: 'evidence',
    title: 'Rule out the cache stampede',
    at: at(19),
    run: (agent) => {
      agent.updateHypothesisStatus('H2', 'invalidated', {
        summary: 'Ruled out: cache hit ratio stayed at 99.1% and no key-expiry burst was observed.',
      });
    },
  },
  {
    id: 'record-pool-saturation',
    phase: 'evidence',
    title: 'Record pool saturation on H1',
    at: at(19),
    run: (agent) => {
      agent.updateNode('H1', {
        summary: 'All 50 HikariCP connections are checked out on every pod; requests queue until the 30s acquire timeout.',
        detail: detailBlocks(
          {
            lang: 'promql',
            body: 'max by (pod) (hikaricp_connections_active{pool="checkout-primary"}) / max by (pod) (hikaricp_connections_max{pool="checkout-primary"})',
          },
          'pod=checkout-7d9f-2xkq  active/max=50/50  pending=187\npod=checkout-7d9f-8mvn  active/max=50/50  pending=203',
        ),
        references: [REF.hikariSettings, REF.pgStatActivity],
      });
    },
  },

  // ── Phase D: Convergence & deepening ──────────────────────────────────
  {
    id: 'hypothesis-retry-leak',
    phase: 'convergence',
    title: 'H1 and H3 converge on a retry-induced connection leak',
    at: at(20),
    run: (agent) => {
      agent.addHypothesis({
        id: 'H5',
        title: 'Retry storm leaking connections in checkout v2.31',
        summary: 'v2.31 retries payment capture inside an open DB transaction; slow captures plus retries would pin connections.',
        detail: detailBlocks({
          lang: 'bash',
          body: 'git log --oneline v2.30.4..v2.31.0 -- services/checkout/src/payment/',
        }),
        references: [REF.springTransactional],
        links: [
          { fromNodeId: 'H1', relation: 'derives', label: 'who holds connections?' },
          { fromNodeId: 'H3', relation: 'derives', label: 'slow capture × retries' },
        ],
      });
    },
  },
  {
    id: 'hypothesis-analytics-locks',
    phase: 'convergence',
    title: 'Alternative holder: analytics job row locks',
    at: at(21),
    run: (agent) => {
      agent.addHypothesis({
        id: 'H4',
        title: 'Analytics job holding row locks on orders',
        summary: "Last week's cron change moved the revenue-rollup job to 09:00 UTC; a long transaction could pin pool connections.",
        links: [{ fromNodeId: 'H1', relation: 'derives' }],
      });
    },
  },
  {
    id: 'evidence-gateway-baseline',
    phase: 'convergence',
    title: 'Stripe latency is within its weekly envelope',
    at: at(22),
    run: (agent) => {
      agent.addEvidence({
        id: 'E2',
        title: 'Stripe P95 within weekly envelope',
        source: 'Grafana · external deps',
        summary: 'Provider P95 peaked at 1.12s vs 1.05s at the same hour last week; not enough for a 4s P99 alone.',
        detail: detailBlocks(undefined, 'this_week_peak_p95=1.12s  last_week_peak_p95=1.05s  stddev=0.18s'),
        references: [REF.stripeStatus],
        evaluations: [{ targetId: 'H3', relation: 'refutes', label: 'within variance' }],
      });
    },
  },
  {
    id: 'gateway-inconclusive',
    phase: 'convergence',
    title: 'Gateway degradation stays inconclusive',
    at: at(22),
    run: (agent) => {
      agent.updateHypothesisStatus('H3', 'inconclusive', {
        summary: 'Provider latency is elevated but within normal variance; it may amplify retries but is not a root cause on its own.',
      });
    },
  },
  {
    id: 'investigate-retry-leak',
    phase: 'convergence',
    title: 'Start investigating H5',
    at: at(23),
    run: (agent) => {
      agent.updateHypothesisStatus('H5', 'investigating');
    },
  },
  {
    id: 'evidence-thread-dump',
    phase: 'convergence',
    title: 'Thread dump shows retries inside open transactions',
    at: at(24),
    run: (agent) => {
      agent.addEvidence({
        id: 'E3',
        title: 'Thread dump: capture retries inside OrderTransaction',
        source: 'jstack · checkout-7d9f-8mvn',
        summary: '46 of 50 pool-holding threads are sleeping in RetryPolicy.backoff() inside OrderTransaction.commit().',
        detail: detailBlocks(
          undefined,
          '"http-nio-8080-exec-41" TIMED_WAITING\n  at RetryPolicy.backoff(RetryPolicy.java:88)\n  at PaymentCapture.captureWithRetry(PaymentCapture.java:57)\n  at OrderTransaction.commit(OrderTransaction.java:112)',
        ),
        references: [REF.springTransactional],
        evaluations: [
          { targetId: 'H5', relation: 'supports', label: 'retries hold connections' },
          { targetId: 'H1', relation: 'supports' },
        ],
      });
    },
  },

  // ── Phase E: Resolution & edge revision ───────────────────────────────
  {
    id: 'revise-gateway-link',
    phase: 'resolution',
    title: 'Downgrade H3 -> H5 to an amplifier link',
    at: at(25),
    run: (agent) => {
      agent.unlinkNodes('H3-derives-H5');
      agent.linkNodes({ source: 'H3', target: 'H5', relation: 'derives', label: 'amplifier only' });
    },
  },
  {
    id: 'validate-retry-leak',
    phase: 'resolution',
    title: 'Validate H5 as root cause',
    at: at(27),
    run: (agent) => {
      agent.updateHypothesisStatus('H5', 'validated', {
        summary: 'Root cause: v2.31 retries payment capture inside the order transaction, pinning pool connections during backoff.',
        references: [REF.springTransactional, REF.hikariSettings],
      });
    },
  },
  {
    id: 'validate-pool',
    phase: 'resolution',
    title: 'Validate H1 as the failure mechanism',
    at: at(28),
    run: (agent) => {
      agent.updateHypothesisStatus('H1', 'validated', {
        summary: 'Pool exhaustion caused by connections held across payment retries (H5) explains both the P99 spike and the 503s.',
      });
      // Validating H1 marks its downstream stale. H5 was validated as the root
      // cause behind H1 a minute ago, and H4 remains an unexamined alternative,
      // so both still hold unchanged.
      agent.clearNodeStale('H5');
      agent.clearNodeStale('H4');
    },
  },
  {
    id: 'conclude-root-cause',
    phase: 'resolution',
    title: 'Conclude: decouple payment retry from the transaction',
    at: at(29),
    run: (agent) => {
      agent.addConclusion({
        id: 'C1',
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
        links: [
          { fromNodeId: 'H5', label: 'root cause' },
          { fromNodeId: 'H1', label: 'mechanism' },
        ],
      });
    },
  },
  {
    id: 'propose-next-action',
    phase: 'resolution',
    title: 'Propose next action: ship the fix PR',
    at: at(30),
    run: (agent) => {
      agent.addNextAction({
        id: 'A1',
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
        links: [{ fromNodeId: 'C1', label: 'fix PR' }],
      });
    },
  },
];

export interface StepResult {
  step: InvestigationStep;
  /** 0-based index of the step that ran. */
  index: number;
  events: GraphEvent[];
}

export interface ScenarioProgress {
  completed: number;
  total: number;
  /** Phase of the next step, or of the last step once complete. */
  phase: InvestigationPhase | null;
  nextStep: Pick<InvestigationStep, 'id' | 'title' | 'phase'> | null;
}

/** Persisted state a controller resumes from after a restart. */
export interface ScenarioRestoreState {
  graph: HypothesisGraph;
  /** Seq of the last event emitted before the restart. */
  seq: number;
  /** Steps already applied to `graph`; clamped to the step count. */
  completedSteps: number;
}

export interface ScenarioControllerOptions {
  steps?: readonly InvestigationStep[];
  startAt?: Timestamp;
  /** Resume from saved state instead of an empty graph. `reset()` still empties it. */
  restore?: ScenarioRestoreState;
}

export class ScenarioController {
  readonly store: GraphStore;
  readonly agent: InvestigationAgent;
  readonly #steps: readonly InvestigationStep[];
  readonly #startAt: Timestamp;
  #clock: Timestamp;
  #index = 0;

  constructor(options: ScenarioControllerOptions = {}) {
    this.#steps = options.steps ?? INC_4127_STEPS;
    this.#startAt = options.startAt ?? SCENARIO_START;
    this.#clock = this.#startAt;
    const restore = options.restore;
    if (restore) {
      const completed = Number.isSafeInteger(restore.completedSteps) ? restore.completedSteps : 0;
      this.#index = Math.min(this.#steps.length, Math.max(0, completed));
      this.#clock = this.#steps[this.#index - 1]?.at ?? this.#startAt;
    }
    this.store = new GraphStore({
      now: () => this.#clock,
      ...(restore ? { restoredGraph: restore.graph, initialSeq: restore.seq } : {}),
    });
    this.agent = new InvestigationAgent(this.store);
  }

  subscribe(listener: GraphEventListener): () => void {
    return this.store.subscribe(listener);
  }

  /**
   * Runs the next step and returns the events it produced, or null when the
   * scenario is complete. If a step throws, the index does not advance.
   */
  step(): StepResult | null {
    const index = this.#index;
    const step = this.#steps[index];
    if (!step) return null;
    this.#clock = step.at;
    const events: GraphEvent[] = [];
    const unsubscribe = this.store.subscribe((e) => events.push(e));
    try {
      step.run(this.agent);
    } finally {
      unsubscribe();
    }
    this.#index = index + 1;
    return { step, index, events };
  }

  runAll(): StepResult[] {
    const results: StepResult[] = [];
    for (let r = this.step(); r; r = this.step()) results.push(r);
    return results;
  }

  /**
   * Moves the store clock to `at`. Used when something other than a scenario
   * step (e.g. an external investigation agent) mutates the graph, so its
   * events carry real timestamps instead of the last scenario step's time.
   */
  setClock(at: Timestamp): void {
    this.#clock = at;
  }

  /** Empties the graph, rewinds to the first step and emits a `snapshot`. */
  reset(): SnapshotEvent {
    this.#index = 0;
    this.#clock = this.#startAt;
    return this.store.reset();
  }

  isComplete(): boolean {
    return this.#index >= this.#steps.length;
  }

  getProgress(): ScenarioProgress {
    const next = this.#steps[this.#index];
    const last = this.#steps[this.#steps.length - 1];
    return {
      completed: this.#index,
      total: this.#steps.length,
      phase: next?.phase ?? (this.#index > 0 ? (last?.phase ?? null) : null),
      nextStep: next ? { id: next.id, title: next.title, phase: next.phase } : null,
    };
  }
}
