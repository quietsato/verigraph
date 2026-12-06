import { CircleAlert, CircleHelp, CirclePause, LoaderCircle } from 'lucide-react';
import { canPoke, type HerdrAgent, type HerdrAgentStatus, type InvestigationSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

/** Most in need of attention first: an approval dialog, then agents that stopped, then busy ones. */
const PRIORITY: readonly HerdrAgentStatus[] = ['blocked', 'done', 'idle', 'unknown', 'working'];

export const HERDR_STATUS_ICONS = {
  working: LoaderCircle,
  blocked: CircleAlert,
  idle: CirclePause,
  done: CirclePause,
  unknown: CircleHelp,
} as const;

/** The one agent whose status the badge shows. */
export function primaryAgent(agents: readonly HerdrAgent[]): HerdrAgent | undefined {
  return [...agents].sort((a, b) => PRIORITY.indexOf(a.status) - PRIORITY.indexOf(b.status))[0];
}

/** Answers or requests wait for the agent, yet the agent sits idle: nothing will pick them up unless someone nudges it. */
export function isStalled(investigation: Pick<InvestigationSummary, 'agentTurnSince'>, agent: HerdrAgent): boolean {
  return investigation.agentTurnSince !== undefined && canPoke(agent);
}

/** Status of the herdr agents working on an investigation; renders nothing when herdr reports none. */
export function HerdrAgentBadge({ investigation }: { investigation: InvestigationSummary }) {
  const { t } = useI18n();
  const agents = investigation.agents ?? [];
  const agent = primaryAgent(agents);
  if (!agent) return null;
  const stalled = isStalled(investigation, agent);
  const Icon = HERDR_STATUS_ICONS[agent.status];
  const label = t.herdr.badge(t.herdr.status[agent.status], agents.length);
  const lines = [
    label,
    ...(stalled ? [t.herdr.stalled] : []),
    ...agents.map((a) => `${a.name ?? t.herdr.unnamed} (${t.herdr.status[a.status]})${a.title ? `: ${a.title}` : ''}`),
  ];
  return (
    <span className={`ws-herdr-agent is-${agent.status}${stalled ? ' is-stalled' : ''}`} title={lines.join('\n')}>
      <Icon className="icon-xs" strokeWidth={2.5} aria-hidden />
      {agents.length > 1 && <span aria-hidden>{agents.length}</span>}
      <span className="visually-hidden">{stalled ? `${label} · ${t.herdr.stalled}` : label}</span>
    </span>
  );
}
