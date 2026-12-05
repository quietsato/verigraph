import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { GitFork, PanelLeftClose, PictureInPicture2, PanelLeftOpen, PanelRightClose, PanelRightOpen, Settings } from 'lucide-react';
import { SCENARIO_INCIDENT } from './agent/scenarioRunner';
import { SAMPLE_INCIDENT } from './data/sampleGraph';
import type { GraphEvent } from './domain/events';
import { isAwaitingHuman } from './domain/types';
import type { LayoutDirection } from './graph/direction';
import {
  applyFilter,
  collectSessionActors,
  computeEvidenceCounts,
  computeStats,
  computeTransitiveLayoutEdges,
  createDefaultFilter,
  type GraphFilter,
} from './graph/filter';
import {
  changedNodesFromEvents,
  findLatestUpdatedNodeId,
  resolveFocusTarget,
  targetNodeIdFromEvents,
  type NodeChangeKind,
} from './graph/followLatest';
import { DagCanvas, type FocusRequest } from './components/DagCanvas';
import { FilterBar } from './components/FilterBar';
import { InspectorPanel, type SidePanelTab } from './components/InspectorPanel';
import { NodeRefProvider } from './components/NodeRefContext';
import { CodeHighlightContext } from './components/MarkdownSummary';
import { PlaybackDock } from './components/PlaybackDock';
import { SessionPresence } from './components/SessionPresence';
import { SettingsModal } from './components/SettingsModal';
import { SourceControl } from './components/StreamBar';
import { StreamEmptyState } from './components/StreamEmptyState';
import { WorkspaceBreadcrumb } from './components/WorkspaceBreadcrumb';
import { WorkspaceSidebar, WORKSPACE_SIDEBAR_ID, focusCurrentInvestigation } from './components/WorkspaceSidebar';
import { localizeEdge, localizeGraph, localizeNode, localizedSearchText } from './i18n/demoContent';
import { LanguageToggle, useI18n } from './i18n/I18nContext';
import { readModeFromUrl, writeModeToUrl, type StreamMode } from './sse/streamMode';
import { useGraphStream, type StreamTarget } from './sse/useGraphStream';
import { useWorkspaces } from './sse/useWorkspaces';
import { readNodeFromSearch, withNodeInUrl } from './sse/workspaceTarget';
import { ThemeToggle } from './theme/ThemeContext';
import { usePanelLayout } from './layout/usePanelLayout';
import { PipHud } from './pip/PipHud';
import { usePipWindow } from './pip/usePipWindow';
import {
  applyFontFamily,
  applyFontScale,
  clampFontScale,
  loadCanvasHoverPreview,
  loadCodeHighlight,
  loadFollowLatest,
  loadFontFamily,
  loadFontScale,
  loadLayoutDirection,
  loadSlowMode,
  loadSlowModeStepMs,
  saveCanvasHoverPreview,
  saveCodeHighlight,
  saveFollowLatest,
  saveFontFamily,
  saveFontScale,
  saveLayoutDirection,
  type FontFamilyKind,
  saveSlowMode,
  saveSlowModeStepMs,
  type SlowModeStepMs,
} from './layout/panelPrefs';

export function App() {
  return (
    <ReactFlowProvider>
      <Workbench />
    </ReactFlowProvider>
  );
}

function Workbench() {
  const { locale, t, content } = useI18n();
  const [mode, setMode] = useState<StreamMode>(() => readModeFromUrl());
  const live = mode === 'live';

  // Live mode shows one investigation of the local workspace; the others use built-in data.
  const workspaces = useWorkspaces(live);
  const { investigation } = workspaces;
  const targetProjectId = workspaces.target?.projectId ?? null;
  const targetInvestigationId = workspaces.target?.investigationId ?? null;
  const hasScenario = investigation?.isDemo === true;
  const streamTarget = useMemo<StreamTarget | null>(
    () =>
      live && targetProjectId && targetInvestigationId
        ? { projectId: targetProjectId, investigationId: targetInvestigationId, hasScenario }
        : null,
    [live, targetProjectId, targetInvestigationId, hasScenario],
  );
  const targetKey = streamTarget ? `${streamTarget.projectId}/${streamTarget.investigationId}` : null;
  const [slowMode, setSlowModeState] = useState<boolean>(() => loadSlowMode());
  const setSlowMode = useCallback((next: boolean) => {
    setSlowModeState(next);
    saveSlowMode(next);
  }, []);
  const [slowModeStepMs, setSlowModeStepMsState] = useState<SlowModeStepMs>(() => loadSlowModeStepMs());
  const setSlowModeStepMs = useCallback((next: SlowModeStepMs) => {
    setSlowModeStepMsState(next);
    saveSlowModeStepMs(next);
  }, []);

  const {
    graph,
    stream,
    received,
    ignored,
    connection,
    status,
    error,
    busy,
    controls,
    scenarioAvailable,
    updateNodeTitle,
    resolveHuman,
    backlog,
    flushBacklog,
    respondHuman,
    addObjective,
    updateObjective,
    requestAgent,
    resolveAgent,
  } = useGraphStream(mode, streamTarget, slowMode, slowModeStepMs);

  // The tab title carries how many nodes wait on the user, so a background tab still shows it.
  const awaitingHumanCount = useMemo(
    () => Object.values(graph.nodes).filter(isAwaitingHuman).length,
    [graph],
  );
  useEffect(() => {
    document.title = awaitingHumanCount > 0 ? `(${awaitingHumanCount}) ${t.documentTitle}` : t.documentTitle;
  }, [awaitingHumanCount, t]);

  const [filter, setFilter] = useState<GraphFilter>(createDefaultFilter);
  // One direction for every project and investigation, remembered across reloads.
  const [direction, setDirectionState] = useState<LayoutDirection>(() => loadLayoutDirection());
  const setDirection = useCallback((next: LayoutDirection) => {
    setDirectionState(next);
    saveLayoutDirection(next);
  }, []);
  // Root font scale for every `rem`, remembered across reloads (index.html applies it before first paint).
  const [fontScale, setFontScaleState] = useState<number>(() => loadFontScale());
  const setFontScale = useCallback((next: number) => {
    const scale = clampFontScale(next);
    setFontScaleState(scale);
    saveFontScale(scale);
  }, []);
  useEffect(() => {
    applyFontScale(fontScale);
  }, [fontScale]);
  // Text and code typefaces, remembered across reloads (index.html applies them before first paint).
  const [fontFamily, setFontFamilyState] = useState<Record<FontFamilyKind, string>>(() => ({
    sans: loadFontFamily('sans'),
    mono: loadFontFamily('mono'),
  }));
  const setFontFamily = useCallback((kind: FontFamilyKind, family: string) => {
    setFontFamilyState((prev) => ({ ...prev, [kind]: family.trim() }));
    saveFontFamily(kind, family);
  }, []);
  useEffect(() => {
    applyFontFamily('sans', fontFamily.sans);
    applyFontFamily('mono', fontFamily.mono);
  }, [fontFamily]);
  // Canvas hover popups are off by default so dense graphs stay unobstructed while reading/panning.
  const [canvasHoverPreview, setCanvasHoverPreviewState] = useState<boolean>(() => loadCanvasHoverPreview());
  const setCanvasHoverPreview = useCallback((next: boolean) => {
    setCanvasHoverPreviewState(next);
    saveCanvasHoverPreview(next);
  }, []);
  // Default for every code block; a block's own toggle overrides it locally without saving.
  const [codeHighlight, setCodeHighlightState] = useState<boolean>(() => loadCodeHighlight());
  const setCodeHighlight = useCallback((next: boolean) => {
    setCodeHighlightState(next);
    saveCodeHighlight(next);
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const [expandEvidence, setExpandEvidence] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(() => readNodeFromSearch(window.location.search));
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [panelTab, setPanelTab] = useState<SidePanelTab>('details');
  const panels = usePanelLayout();
  const { setRightOpen, setLeftOpen, toggleRight: togglePanel } = panels;

  // True while the right panel is open only because a selection opened it;
  // clearing that selection collapses it again. A manual open stays open.
  const autoOpenedRightRef = useRef(false);
  const rightOpenRef = useRef(panels.rightOpen);
  useEffect(() => {
    rightOpenRef.current = panels.rightOpen;
  }, [panels.rightOpen]);

  /** Shows the details tab, opening a closed panel and remembering that the selection did it. */
  const revealDetails = useCallback(() => {
    setPanelTab('details');
    if (!rightOpenRef.current) {
      autoOpenedRightRef.current = true;
      rightOpenRef.current = true;
      setRightOpen(true);
    }
  }, [setRightOpen]);

  const toggleRight = useCallback(() => {
    autoOpenedRightRef.current = false;
    togglePanel();
  }, [togglePanel]);

  const collapseRight = useCallback(() => {
    autoOpenedRightRef.current = false;
    setRightOpen(false);
  }, [setRightOpen]);

  const stats = useMemo(() => computeStats(graph), [graph]);
  const evidenceCounts = useMemo(() => computeEvidenceCounts(graph), [graph]);
  const sessions = useMemo(() => collectSessionActors(graph), [graph]);
  // Search runs on the original graph and also matches the localized demo
  // text; the canvas and inspector then render the localized copy.
  const visible = useMemo(() => {
    const { nodes, edges } = applyFilter(graph, filter, (n) => localizedSearchText(n, locale));
    return {
      nodes: nodes.map((n) => localizeNode(n, locale)),
      edges: edges.map((e) => localizeEdge(e, locale)),
    };
  }, [graph, filter, locale]);
  const displayGraph = useMemo(() => localizeGraph(graph, locale), [graph, locale]);
  const visibleIds = useMemo(() => new Set(visible.nodes.map((n) => n.id)), [visible]);
  // Hidden nodes in the middle of a chain must not lift their visible descendants to the top row.
  const layoutLinks = useMemo(() => computeTransitiveLayoutEdges(graph, visibleIds), [graph, visibleIds]);
  const nodeCount = Object.keys(graph.nodes).length;
  const pip = usePipWindow();

  // ── Auto-follow of the latest updated node ──
  const [followLatest, setFollowLatestState] = useState<boolean>(() => loadFollowLatest());
  const followLatestRef = useRef(followLatest);
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const visibleIdsRef = useRef(visibleIds);
  visibleIdsRef.current = visibleIds;

  /**
   * Pans to and pulses a followed node. An open inspector follows along, with
   * `replaceState` so a live run does not flood the Back button; a closed
   * right panel stays closed and the selection stays untouched.
   */
  const followTo = useCallback((rawId: string) => {
    const id = resolveFocusTarget(graphRef.current, rawId, visibleIdsRef.current);
    if (id === null) return;
    setFocusRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
    if (!rightOpenRef.current) return;
    setSelectedId(id);
    if (readNodeFromSearch(window.location.search) !== id) {
      window.history.replaceState(window.history.state, '', withNodeInUrl(window.location.href, id));
    }
  }, []);

  const setFollowLatest = useCallback(
    (next: boolean) => {
      const wasOn = followLatestRef.current;
      followLatestRef.current = next;
      setFollowLatestState(next);
      saveFollowLatest(next);
      if (next && !wasOn) {
        const latest = findLatestUpdatedNodeId(graphRef.current, visibleIdsRef.current);
        if (latest !== null) followTo(latest);
      }
    },
    [followTo],
  );

  // ── Change highlight: cards a streamed write added or changed pulse once ──
  const [changeMarks, setChangeMarks] = useState<ReadonlyMap<string, { kind: NodeChangeKind; nonce: number }>>(
    () => new Map(),
  );
  const markedEventRef = useRef<GraphEvent | null>(null);
  const markNonceRef = useRef(0);
  useEffect(() => {
    const events = stream.recentEvents;
    const newest = events[0] ?? null;
    if (newest === markedEventRef.current) return;
    const seenAt = markedEventRef.current ? events.indexOf(markedEventRef.current) : -1;
    markedEventRef.current = newest;
    // Without a known previous event this is a (re)load, not news.
    if (seenAt === -1) return;
    const changes = changedNodesFromEvents(events.slice(0, seenAt), graph, visibleIds);
    if (changes.size === 0) return;
    const nonce = ++markNonceRef.current;
    setChangeMarks((prev) => {
      const next = new Map(prev);
      for (const [id, kind] of changes) next.set(id, { kind, nonce });
      return next;
    });
  }, [stream.recentEvents, graph, visibleIds]);
  useEffect(() => {
    setChangeMarks(new Map());
    markedEventRef.current = null;
  }, [targetKey, mode]);

  // Newest event already looked at. Tracking the event object rather than its
  // seq also copes with resets and snapshots that reuse or lower the seq.
  const followedEventRef = useRef<GraphEvent | null>(null);
  // Set when an investigation opens with `?node=`: that explicit target beats the latest node.
  const suppressInitialFollowRef = useRef(false);
  useEffect(() => {
    const events = stream.recentEvents;
    const newest = events[0] ?? null;
    if (newest === followedEventRef.current) return;
    const seenAt = followedEventRef.current ? events.indexOf(followedEventRef.current) : -1;
    followedEventRef.current = newest;
    // The first populated graph of an investigation opened with `?node=` is never followed,
    // whether or not follow is on yet, so the flag cannot linger into later updates.
    if (suppressInitialFollowRef.current) {
      if (Object.keys(graph.nodes).length > 0) suppressInitialFollowRef.current = false;
      return;
    }
    if (!followLatestRef.current) return;
    const fresh = seenAt === -1 ? events : events.slice(0, seenAt);
    const { nodeId } = targetNodeIdFromEvents(fresh, Number.NEGATIVE_INFINITY, graph, visibleIds);
    if (nodeId !== null) followTo(nodeId);
  }, [stream.recentEvents, graph, visibleIds, followTo]);

  // Keep the selection across incremental updates; drop it only once a populated graph
  // (or an explicit reset snapshot) confirms the node is gone.
  useEffect(() => {
    if (!selectedId) return;
    if (nodeCount === 0 && live && connection !== 'connected') return;
    if (!Object.hasOwn(graph.nodes, selectedId)) {
      if (nodeCount > 0 || !live) {
        setSelectedId(null);
        if (readNodeFromSearch(window.location.search) === selectedId) {
          window.history.replaceState(window.history.state, '', withNodeInUrl(window.location.href, null));
        }
      }
    }
  }, [graph, selectedId, nodeCount, live, connection]);

  // Another investigation is another graph: align selection with URL (supports Back/Forward) and clear session filter.
  useEffect(() => {
    const urlNode = readNodeFromSearch(window.location.search);
    setSelectedId(urlNode);
    suppressInitialFollowRef.current = urlNode !== null;
    if (urlNode !== null) {
      revealDetails();
      setFocusRequest((prev) => ({ id: urlNode, nonce: (prev?.nonce ?? 0) + 1 }));
    }
    setFilter((f) => (f.sessionId === null ? f : { ...f, sessionId: null }));
  }, [targetKey, revealDetails]);

  // Restore mode and selected node on browser Back / Forward navigation.
  useEffect(() => {
    const onPopState = () => {
      setMode(readModeFromUrl());
      const nextNode = readNodeFromSearch(window.location.search);
      setSelectedId(nextNode);
      if (nextNode !== null) {
        revealDetails();
        setFocusRequest((prev) => ({ id: nextNode, nonce: (prev?.nonce ?? 0) + 1 }));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [revealDetails]);

  // A session filter for a session that no longer wrote anything here would hide everything.
  useEffect(() => {
    if (filter.sessionId !== null && !sessions.some((s) => s.sessionId === filter.sessionId)) {
      setFilter((f) => ({ ...f, sessionId: null }));
    }
  }, [filter.sessionId, sessions]);

  const handleModeChange = useCallback((next: StreamMode) => {
    setMode(next);
    setSelectedId(null);
    writeModeToUrl(next, { push: true });
  }, []);

  /**
   * Selecting a node brings its details forward (expanding a collapsed panel)
   * and pushes a browser history entry. Clearing the selection collapses the
   * panel again when the selection opened it; a manually opened panel stays.
   */
  const selectNode = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      if (id !== null) {
        revealDetails();
      } else if (autoOpenedRightRef.current) {
        collapseRight();
      }
      if (readNodeFromSearch(window.location.search) !== id) {
        window.history.pushState(null, '', withNodeInUrl(window.location.href, id));
      }
    },
    [revealDetails, collapseRight],
  );

  const collapseLeft = useCallback(() => setLeftOpen(false), [setLeftOpen]);

  const activateBreadcrumb = useCallback(() => {
    setLeftOpen(true);
    focusCurrentInvestigation();
  }, [setLeftOpen]);

  /**
   * Selecting from a node reference (inspector, event log) also asks the canvas
   * to center on the node. The nonce re-triggers the jump for an already selected node.
   */
  const jumpToNode = useCallback(
    (id: string) => {
      selectNode(id);
      setFocusRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
    },
    [selectNode],
  );

  const incident = mode === 'static' ? SAMPLE_INCIDENT : SCENARIO_INCIDENT;
  const streaming = mode !== 'static';
  const ready = status !== null && !busy && (mode === 'mock' || connection === 'connected');
  // Before the first node the empty state carries the playback actions itself.
  const showDock = streaming && scenarioAvailable && nodeCount > 0;
  const agentDriven =
    live && investigation && streamTarget && !scenarioAvailable
      ? { title: content(investigation.title), projectId: streamTarget.projectId, investigationId: streamTarget.investigationId }
      : null;
  // Wait for the workspace before offering playback for a target that is not known yet.
  const showEmptyState = streaming && nodeCount === 0 && (!live || investigation !== null);

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-lead">
          <div className="brand" title={t.header.brandSub}>
            <span className="brand-mark">
              <GitFork size={14} strokeWidth={2.4} />
            </span>
            <span className="brand-name">Verigraph</span>
          </div>
          {live && (
            <button
              type="button"
              className="header-icon-btn"
              aria-label={panels.leftOpen ? t.layout.closeLeftSidebar : t.layout.openLeftSidebar}
              title={panels.leftOpen ? t.layout.closeLeftSidebar : t.layout.openLeftSidebar}
              aria-controls={WORKSPACE_SIDEBAR_ID}
              aria-expanded={panels.leftOpen}
              onClick={panels.toggleLeft}
            >
              {panels.leftOpen ? <PanelLeftClose size={14} strokeWidth={2} /> : <PanelLeftOpen size={14} strokeWidth={2} />}
            </button>
          )}
          <span className="header-sep" aria-hidden />
          {live ? (
            <WorkspaceBreadcrumb workspaces={workspaces} sidebarOpen={panels.leftOpen} onActivate={activateBreadcrumb} />
          ) : (
            <div className="incident">
              <span className="incident-id">{incident.id}</span>
              <span className="incident-title" title={content(incident.title)}>
                {content(incident.title)}
              </span>
            </div>
          )}
        </div>

        <SourceControl
          mode={mode}
          connection={connection}
          status={status}
          error={error}
          version={graph.version}
          lastSeq={stream.lastSeq}
          onModeChange={handleModeChange}
          followLatest={followLatest}
          onFollowLatestChange={setFollowLatest}
          slowMode={slowMode}
          onSlowModeChange={setSlowMode}
          backlog={backlog}
          onFlushBacklog={flushBacklog}
        />
        {live && investigation && <SessionPresence sessions={investigation.activeSessions} />}
        <span className="header-sep" aria-hidden />
        {'documentPictureInPicture' in window && (
          <button
            type="button"
            className={`header-icon-btn ${pip.pipWindow ? 'is-active' : ''}`}
            aria-label={pip.pipWindow ? t.pip.close : t.pip.open}
            title={pip.pipWindow ? t.pip.close : t.pip.open}
            aria-pressed={pip.pipWindow !== null}
            onClick={pip.toggle}
          >
            <PictureInPicture2 size={14} strokeWidth={2} />
          </button>
        )}
        <LanguageToggle />
        <ThemeToggle />
        <button
          type="button"
          className="header-icon-btn"
          aria-label={t.settings.open}
          title={t.settings.open}
          aria-haspopup="dialog"
          aria-expanded={settingsOpen}
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={14} strokeWidth={2} />
        </button>
        <button
          type="button"
          className="header-icon-btn"
          aria-label={panels.rightOpen ? t.layout.closeRightPanel : t.layout.openRightPanel}
          title={panels.rightOpen ? t.layout.closeRightPanel : t.layout.openRightPanel}
          aria-controls="side-panel"
          aria-expanded={panels.rightOpen}
          onClick={toggleRight}
        >
          {panels.rightOpen ? <PanelRightClose size={14} strokeWidth={2} /> : <PanelRightOpen size={14} strokeWidth={2} />}
        </button>
      </header>

      <CodeHighlightContext value={codeHighlight}>
      <NodeRefProvider graph={displayGraph} visibleIds={visibleIds} jumpTo={jumpToNode}>
        <main className="app-main">
          {live && (
            <WorkspaceSidebar
              workspaces={workspaces}
              open={panels.leftOpen}
              width={panels.leftWidth}
              onResize={panels.setLeftWidth}
              onResetWidth={panels.resetLeftWidth}
              onCollapse={collapseLeft}
              pinned={panels.leftPinned}
              onTogglePin={panels.toggleLeftPinned}
            />
          )}
          {/* An overlay sidebar floats over the canvas; a click anywhere outside it dismisses it. */}
          {live && panels.leftOpen && !panels.leftPinned && (
            <div className="ws-sidebar-backdrop" aria-hidden="true" onClick={collapseLeft} />
          )}
          <div className={`work-area dock-${panels.dock}`}>
          <div className={`canvas-column ${showDock ? 'has-dock' : ''}`}>
            <DagCanvas
              nodes={visible.nodes}
              edges={visible.edges}
              layoutLinks={layoutLinks}
              evidenceCounts={evidenceCounts}
              direction={direction}
              onDirectionChange={setDirection}
              expandEvidence={expandEvidence}
              onExpandEvidenceChange={setExpandEvidence}
              selectedId={selectedId}
              focusRequest={focusRequest}
              onSelect={selectNode}
              hideEmptyHint={streaming && nodeCount === 0}
              fontScale={fontScale}
              fontFamily={fontFamily.sans}
              canvasHoverPreview={canvasHoverPreview}
              followLatest={followLatest}
              {...(streaming ? { onFollowLatestChange: setFollowLatest } : {})}
              changeMarks={changeMarks}
            />
            <FilterBar
              filter={filter}
              stats={stats}
              visibleCount={visible.nodes.length}
              sessions={sessions}
              onFilterChange={setFilter}
              onReset={() => setFilter(createDefaultFilter())}
            />
            {showEmptyState && streaming && (
              <StreamEmptyState
                mode={mode}
                ready={ready}
                total={status?.progress.total ?? 0}
                incidentId={incident.id}
                controls={controls}
                agentDriven={agentDriven}
                onSwitchToStatic={() => handleModeChange('static')}
              />
            )}
            {showDock && <PlaybackDock status={status} controls={controls} ready={ready} />}
          </div>
          <InspectorPanel
            graph={displayGraph}
            stats={stats}
            selectedId={selectedId}
            visibleIds={visibleIds}
            onSelect={selectNode}
            onRenameNode={updateNodeTitle}
            onResolveHuman={resolveHuman}
            onRespondHuman={respondHuman}
            {...(mode === 'static' ? {} : {
                  onAddObjective: addObjective,
                  onUpdateObjective: updateObjective,
                  onRequestAgent: requestAgent,
                  onResolveAgent: resolveAgent,
                })}
            tab={panelTab}
            onTabChange={setPanelTab}
            stream={
              streaming
                ? { events: stream.recentEvents, received, ignored, version: graph.version, lastSeq: stream.lastSeq }
                : null
            }
            open={panels.rightOpen}
            width={panels.rightWidth}
            onResize={panels.setRightWidth}
            onResetWidth={panels.resetRightWidth}
            onCollapse={collapseRight}
            dock={panels.dock}
            onDockChange={panels.setDock}
            height={panels.panelHeight}
            onResizeHeight={panels.setPanelHeight}
            onResetHeight={panels.resetPanelHeight}
            floatRect={panels.floatRect}
            onFloatRectChange={panels.setFloatRect}
            {...(live
              ? investigation
                ? {
                    investigationTitle: content(investigation.title),
                    ...(workspaces.project ? { projectName: workspaces.project.name } : {}),
                  }
                : {}
              : { investigationTitle: content(incident.title), projectName: incident.id })}
          />
          </div>
        </main>
      </NodeRefProvider>
      </CodeHighlightContext>

      {pip.pipWindow && (
        <PipHud
          pipWindow={pip.pipWindow}
          title={live ? (investigation ? content(investigation.title) : '') : content(incident.title)}
          graph={displayGraph}
          stats={stats}
          evidenceCounts={evidenceCounts}
          events={stream.recentEvents}
          connection={connection}
          sessionCount={live && investigation ? investigation.activeSessions.length : 0}
          onJump={jumpToNode}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          fontScale={fontScale}
          onFontScaleChange={setFontScale}
          fontFamily={fontFamily}
          onFontFamilyChange={setFontFamily}
          direction={direction}
          onDirectionChange={setDirection}
          canvasHoverPreview={canvasHoverPreview}
          onCanvasHoverPreviewChange={setCanvasHoverPreview}
          followLatest={followLatest}
          onFollowLatestChange={setFollowLatest}
          slowModeStepMs={slowModeStepMs}
          onSlowModeStepMsChange={setSlowModeStepMs}
          codeHighlight={codeHighlight}
          onCodeHighlightChange={setCodeHighlight}
          onClose={closeSettings}
        />
      )}
    </div>
  );
}
