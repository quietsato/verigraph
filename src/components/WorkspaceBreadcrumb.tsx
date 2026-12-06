import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { WorkspacesResult } from '../sse/useWorkspaces.ts';
import { idsForChat } from './CopyIdsMenu.tsx';
import { displayStatus } from '../domain/workspace.ts';
import { InvestigationStatusIcon } from './InvestigationStatusIcon.tsx';
import { WORKSPACE_SIDEBAR_ID } from './WorkspaceSidebar.tsx';
import { IconButton } from './IconButton.tsx';

/**
 * Header breadcrumb `Project / Investigation`. Switching happens in the left
 * sidebar; clicking here opens it, or points at the shown investigation there.
 */
export function WorkspaceBreadcrumb({
  workspaces,
  sidebarOpen,
  onActivate,
}: {
  workspaces: WorkspacesResult;
  sidebarOpen: boolean;
  onActivate: () => void;
}) {
  const { t, content } = useI18n();
  const { state, project, investigation } = workspaces;
  const projectName = project?.name ?? (state === 'error' ? t.workspace.unavailable : t.workspace.loading);
  const investigationTitle = investigation ? content(investigation.title) : '';
  const title = investigation
    ? sidebarOpen
      ? t.workspace.breadcrumbShowInSidebar(projectName, investigationTitle)
      : t.workspace.breadcrumbOpenSidebar(projectName, investigationTitle)
    : projectName;

  return (
    <>
      <button
        type="button"
        className="ws-breadcrumb"
        title={title}
        aria-label={title}
        aria-controls={WORKSPACE_SIDEBAR_ID}
        aria-expanded={sidebarOpen}
        onClick={onActivate}
      >
        {investigation && <InvestigationStatusIcon status={displayStatus(investigation)} />}
        <span className="ws-project-name">{projectName}</span>
        {investigation && (
          <>
            <span className="ws-slash" aria-hidden>
              /
            </span>
            <span className="ws-investigation-title">{investigationTitle}</span>
          </>
        )}
      </button>
      {project && investigation && <CopyIdsButton projectId={project.id} investigationId={investigation.id} />}
    </>
  );
}

/** Copies both ids, since agents and the CLI need the pair to address an investigation. */
function CopyIdsButton({ projectId, investigationId }: { projectId: string; investigationId: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const text = idsForChat({ projectId, investigationId });

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard can be unavailable (insecure context); fail quietly.
    }
  };

  return (
    <IconButton
      size="xs"
      className={`ws-copy-ids ${copied ? 'is-copied' : ''}`}
      label={t.workspace.copyIds}
      title={copied ? t.inspector.resumeCopied : text}
      onClick={() => void copy()}
    >
      {copied ? <Check className="icon-xs" aria-hidden /> : <Copy className="icon-xs" aria-hidden />}
    </IconButton>
  );
}
