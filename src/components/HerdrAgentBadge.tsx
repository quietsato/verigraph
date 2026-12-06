import { CircleAlert, CircleHelp, CirclePause, LoaderCircle, Pause, Square } from 'lucide-react';
import { canPoke, isArchived, type HerdrAgent, type HerdrAgentStatus, type InvestigationSummary, type ProjectSummary } from '../domain/workspace.ts';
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
export function isStalled(investigation: Pick<InvestigationSummary, 'agentTurnSince' | 'agents'>): boolean {
  const agent = primaryAgent(investigation.agents ?? []);
  return investigation.agentTurnSince !== undefined && agent !== undefined && canPoke(agent);
}

/**
 * Statuses a project row counts: the ones that move or need the user. Stopped
 * agents already show there as the agent's-turn and stalled pills.
 */
const COUNTED: readonly HerdrAgentStatus[] = ['blocked', 'working'];

/** How many agents on the project's open investigations are in each counted status. */
export function countAgents(project: ProjectSummary): Partial<Record<HerdrAgentStatus, number>> {
  const counts: Partial<Record<HerdrAgentStatus, number>> = {};
  for (const inv of project.investigations) {
    if (isArchived(project, inv)) continue;
    for (const { status } of inv.agents ?? []) {
      if (COUNTED.includes(status)) counts[status] = (counts[status] ?? 0) + 1;
    }
  }
  return counts;
}

/** Per-status agent counts for a project row; renders nothing when no agent is assigned there. */
export function HerdrAgentCounts({ project }: { project: ProjectSummary }) {
  const { t } = useI18n();
  const counts = countAgents(project);
  return COUNTED.filter((status) => counts[status]).map((status) => {
    const Icon = HERDR_STATUS_ICONS[status];
    const label = t.herdr.count(t.herdr.status[status], counts[status]!);
    return (
      <span key={status} className={`ws-herdr-agent is-${status}`} title={label}>
        <Icon className="icon-xs" strokeWidth={2.5} aria-hidden />
        <span aria-hidden>{counts[status]}</span>
        <span className="visually-hidden">{label}</span>
      </span>
    );
  });
}

/** Status of the herdr agents working on an investigation; renders nothing when herdr reports none. */
export function HerdrAgentBadge({ investigation }: { investigation: InvestigationSummary }) {
  const { t } = useI18n();
  const agents = investigation.agents ?? [];
  const agent = primaryAgent(agents);
  if (!agent) return null;
  const Icon = HERDR_STATUS_ICONS[agent.status];
  const label = t.herdr.badge(t.herdr.status[agent.status], agents.length);
  const lines = [
    label,
    ...agents.map((a) => `${a.name ?? t.herdr.unnamed} (${t.herdr.status[a.status]})${a.title ? `: ${a.title}` : ''}`),
  ];
  return (
    <span className={`ws-herdr-agent is-${agent.status}`} title={lines.join('\n')}>
      <Icon className="icon-xs" strokeWidth={2.5} aria-hidden />
      {agents.length > 1 && <span aria-hidden>{agents.length}</span>}
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

/**
 * Stopped is a bare pause, apart from the circled pause of an idle agent, in red
 * to match the stop button; terminated is a muted filled square, as nothing runs.
 */
export function StopStateIcon({ terminated }: { terminated: boolean }) {
  return terminated ? (
    <Square className="icon-xs stop-state-icon is-terminated" strokeWidth={2.5} fill="currentColor" aria-hidden />
  ) : (
    <Pause className="icon-xs stop-state-icon is-stopped" strokeWidth={2.5} aria-hidden />
  );
}
