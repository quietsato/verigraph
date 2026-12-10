import { useEffect, useRef, useState } from 'react';
import type { HerdrTarget, InvestigationMeta, ProjectMeta, ProjectSummary } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { requestJson, sendJson } from '../sse/http.ts';
import { WORKSPACE_API_PATHS, workspacePaths, type LaunchAgentInfo } from '../sse/protocol.ts';
import { showToast } from './CopyIdsMenu.tsx';

/** The select's value for opening a new investigation and starting an agent in it. */
const NEW = '\u0000new';

/** Which investigation of a project the KPI watch leaves a memo in, or the herdr server it starts an agent on; choosing saves at once. */
export function KpiWatchSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.kpiWatch;
  const [projects, setProjects] = useState<readonly ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [loaded, setLoaded] = useState<{ target: string; launch: string; investigations: InvestigationMeta[]; canEdit: boolean } | null>(null);
  const [servers, setServers] = useState<readonly HerdrTarget[]>([]);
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
    setServers([]);
    if (!projectId) return;
    requestJson<{ project: ProjectMeta; investigations: InvestigationMeta[]; canEdit: boolean }>(workspacePaths.project(projectId)).then(
      (res) =>
        shown.current === projectId &&
        setLoaded({ target: res.project.kpiWatchInvestigation ?? '', launch: res.project.kpiWatchLaunch ?? '', investigations: res.investigations, canEdit: res.canEdit }),
      () => {},
    );
    // Absent when this server cannot start agents; then there is no server to offer.
    requestJson<LaunchAgentInfo>(workspacePaths.launchDefaults(projectId)).then(
      (res) => shown.current === projectId && setServers(res.targets),
      () => {},
    );
  }, [projectId]);

  const save = (next: { target: string; launch: string }) => {
    if (!loaded) return;
    setBusy(true);
    // Starting agents leaves the investigation to the watch, which opens the next one when the last is no longer active.
    // Switching to starting agents drops the chosen investigation, which would otherwise take the memos while it is active.
    const body = next.launch ? { kpiWatchLaunch: next.launch, ...(loaded.launch ? {} : { kpiWatchInvestigation: null }) } : { kpiWatchInvestigation: next.target || null, kpiWatchLaunch: null };
    sendJson('PATCH', workspacePaths.project(projectId), body)
      .then(
        () => {
          if (shown.current === projectId) setLoaded({ ...loaded, ...next });
          showToast(next.launch ? s.launching : next.target ? s.saved : s.cleared);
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
          <select
            className="settings-quick-input"
            value={loaded.launch ? NEW : loaded.target}
            disabled={busy || !loaded.canEdit}
            onChange={(e) => save(e.target.value === NEW ? { target: '', launch: servers[0]!.id } : { target: e.target.value, launch: '' })}
          >
            <option value="">{s.none}</option>
            <option value={NEW} disabled={servers.length === 0 && !loaded.launch}>
              {servers.length === 0 && !loaded.launch ? s.newNoServer : s.new}
            </option>
            {choices.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {loaded?.launch && (
        <label className="settings-row">
          <span className="settings-row-label">{s.server}</span>
          <select className="settings-quick-input" value={loaded.launch} disabled={busy || !loaded.canEdit} onChange={(e) => save({ target: loaded.target, launch: e.target.value })}>
            {servers.some((server) => server.id === loaded.launch) ? null : <option value={loaded.launch}>{loaded.launch}</option>}
            {servers.map((server) => (
              <option key={server.id} value={server.id}>
                {server.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {loaded && !loaded.canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
