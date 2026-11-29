import { useI18n } from '../i18n/I18nContext';
import type { WorkspacesResult } from '../sse/useWorkspaces';
import { WORKSPACE_SIDEBAR_ID } from './WorkspaceSidebar';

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
    <button
      type="button"
      className="ws-breadcrumb"
      title={title}
      aria-label={title}
      aria-controls={WORKSPACE_SIDEBAR_ID}
      aria-expanded={sidebarOpen}
      onClick={onActivate}
    >
      {investigation && <span className={`inv-status-dot inv-status-${investigation.status}`} aria-hidden />}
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
  );
}
