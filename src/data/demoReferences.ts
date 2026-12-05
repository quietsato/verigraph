import type { NodeReference } from '../domain/types.ts';

/**
 * Public primary sources cited by the INC-4127 demo (static sample and
 * scripted scenario). Titles are English originals; the UI translates them
 * through `src/i18n/demoContent.ts`. URLs are never localized.
 */
export const DEMO_REFERENCES = {
  prometheusHistogramQuantile: {
    title: 'Prometheus docs: histogram_quantile()',
    url: 'https://prometheus.io/docs/prometheus/latest/querying/functions/#histogram_quantile',
  },
  hikariSettings: {
    title: 'HikariCP README: frequently used settings',
    url: 'https://github.com/brettwooldridge/HikariCP#frequently-used',
  },
  pgStatActivity: {
    title: 'PostgreSQL docs: pg_stat_activity view',
    url: 'https://www.postgresql.org/docs/current/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW',
  },
  pgExplicitLocking: {
    title: 'PostgreSQL docs: explicit locking',
    url: 'https://www.postgresql.org/docs/current/explicit-locking.html',
  },
  pgLogLockWaits: {
    title: 'PostgreSQL docs: log_lock_waits',
    url: 'https://www.postgresql.org/docs/current/runtime-config-logging.html#GUC-LOG-LOCK-WAITS',
  },
  springTransactional: {
    title: 'Spring Framework docs: @Transactional settings',
    url: 'https://docs.spring.io/spring-framework/reference/data-access/transaction/declarative/annotations.html',
  },
  stripeStatus: {
    title: 'Stripe system status',
    url: 'https://status.stripe.com/',
  },
} as const satisfies Record<string, NodeReference>;
