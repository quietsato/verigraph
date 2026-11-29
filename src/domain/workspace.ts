import type { HypothesisStatus, Timestamp } from './types';

/**
 * Workspace model: projects group investigations, and each investigation
 * owns one Hypothesis DAG. Several agent sessions may write to the same
 * investigation; `ActorMeta` attributes each change to the session that
 * made it.
 *
 * Like the rest of `src/domain`, this module is transport- and
 * storage-agnostic.
 */

/** The agent session (or human) responsible for a change. */
export interface ActorMeta {
  sessionId: string;
  /** Human-readable name such as `claude-db` or `agy-app`. */
  label?: string;
}

export type InvestigationStatus = 'active' | 'resolved' | 'archived';

export const INVESTIGATION_STATUSES: readonly InvestigationStatus[] = ['active', 'resolved', 'archived'];

export interface ProjectMeta {
  id: string;
  name: string;
  description?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface InvestigationMeta {
  id: string;
  projectId: string;
  title: string;
  status: InvestigationStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface SessionPresence {
  sessionId: string;
  label?: string;
  lastSeenAt: Timestamp;
  /** Number of graph events attributed to this session. */
  writes: number;
}

export type InvestigationSummary = InvestigationMeta & {
  nodeCount: number;
  edgeCount: number;
  graphVersion: number;
  /** Hypothesis counts grouped by status, used for project-level status proportion bars. */
  hypothesisStatuses?: Readonly<Record<HypothesisStatus, number>>;
  activeSessions: readonly SessionPresence[];
  /** True when the investigation is backed by the scripted demo scenario. */
  isDemo?: boolean;
};

export type ProjectSummary = ProjectMeta & {
  investigations: readonly InvestigationSummary[];
};

export interface WorkspaceSnapshot {
  projects: readonly ProjectSummary[];
  defaultTarget: { projectId: string; investigationId: string };
}

export const WORKSPACE_ID_MAX_LENGTH = 64;

const WORKSPACE_ID_PATTERN = /^[a-z0-9_-]{1,64}$/;

/**
 * True for ids made only of lowercase ASCII letters, digits, `-` and `_`,
 * 1..64 characters long. Dots and slashes are excluded, so a valid id can
 * never express a path such as `..` or `a/b` when used as a file or URL
 * segment.
 */
export function isValidWorkspaceId(id: unknown): id is string {
  return typeof id === 'string' && WORKSPACE_ID_PATTERN.test(id);
}

/**
 * Derives a valid workspace id from free text: lowercased, runs of other
 * characters collapsed into `-`, trimmed and capped at 64 characters. When
 * nothing usable remains (e.g. a title written only in Japanese), returns
 * `${fallbackPrefix}-${random}`.
 */
export function slugifyId(input: string, fallbackPrefix = 'item'): string {
  const slug = input
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, WORKSPACE_ID_MAX_LENGTH)
    .replace(/[-_]+$/, '');
  if (slug.length > 0) return slug;

  const prefix =
    fallbackPrefix
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, WORKSPACE_ID_MAX_LENGTH - 9) || 'item';
  const random = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${prefix}-${random}`;
}
