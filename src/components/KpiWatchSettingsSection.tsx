import { useEffect, useRef, useState } from 'react';
import type { InvestigationMeta, ProjectMeta, ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { requestJson, sendJson } from '../sse/http.ts';
import { WORKSPACE_API_PATHS, workspacePaths } from '../sse/protocol.ts';
import { showToast } from './CopyIdsMenu.tsx';

/** Which investigation of a project the KPI watch leaves a memo in; choosing one saves at once. */
export function KpiWatchSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.kpiWatch;
  const [projects, setProjects] = useState<readonly ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [loaded, setLoaded] = useState<{ target: string; investigations: InvestigationMeta[]; canEdit: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // The project on screen, so a late answer for another project is dropped.
  const shown = useRef('');

  useEffect(() => {
    let live = true;
    requestJson<{ projects: ProjectSummary[] }>(WORKSPACE_API_PATHS.projects).then(
      (res) => {
        if (!live) return;
        const open = res.projects.filter((p) => !p.archived);
        setProjects(open);
        setProjectId((current) => current || open[0]?.id || '');
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    shown.current = projectId;
    setLoaded(null);
    if (!projectId) return;
    requestJson<{ project: ProjectMeta; investigations: InvestigationMeta[]; canEdit: boolean }>(workspacePaths.project(projectId)).then(
      (res) => shown.current === projectId && setLoaded({ target: res.project.kpiWatchInvestigation ?? '', investigations: res.investigations, canEdit: res.canEdit }),
      () => {},
    );
  }, [projectId]);

  const choose = (target: string) => {
    if (!loaded) return;
    setBusy(true);
    sendJson('PATCH', workspacePaths.project(projectId), { kpiWatchInvestigation: target || null })
      .then(
        () => {
          if (shown.current === projectId) setLoaded({ ...loaded, target });
          showToast(target ? s.saved : s.cleared);
        },
        (error: unknown) => showToast(error instanceof Error ? error.message : String(error), 'error'),
      )
      .finally(() => setBusy(false));
  };

  if (projects.length === 0) return null;
  const choices = loaded?.investigations.filter((inv) => inv.status !== 'archived' || inv.id === loaded.target) ?? [];
  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      <label className="settings-row">
        <span className="settings-row-label">{s.project}</span>
        <select className="settings-quick-input" value={projectId} disabled={busy} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {loaded && (
        <label className="settings-row">
          <span className="settings-row-label">{s.target}</span>
          <select className="settings-quick-input" value={loaded.target} disabled={busy || !loaded.canEdit} onChange={(e) => choose(e.target.value)}>
            <option value="">{s.none}</option>
            {choices.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {loaded && !loaded.canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
