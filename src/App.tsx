import { OptionFocusProvider } from './components/OptionBranches.tsx';
import { stageOf } from './trial/usage.ts';
import { useUsage } from './trial/useUsage.ts';
import { LayoutTrial, TrialSettings, trialFrom, type Layout } from './trial/LayoutTrial.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, ReactNode } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { FolderTree, GitFork, LayoutList, Network, PanelLeftClose, PictureInPicture2, PanelLeftOpen, PanelRightClose, PanelRightOpen, Plus, Settings } from 'lucide-react';
import { SCENARIO_INCIDENT } from './agent/scenarioRunner.ts';
import type { GraphEvent } from './domain/events.ts';
import type { HumanAnswer } from './domain/graphStore.ts';
import { countDrafts, isAwaitingHuman, pickFields, pickedOptions, unansweredAsks, type GraphNode, type WaitTarget } from './domain/types.ts';
import type { LayoutDirection } from './graph/direction.ts';
import {
  applyFilter,
  collectSessionActors,
  computeEvidenceCounts,
  computeStats,
  computeTransitiveLayoutEdges,
  createDefaultFilter,
  type GraphFilter,
} from './graph/filter.ts';
import {
  changedNodesFromEvents,
  findLatestUpdatedNodeId,
  resolveFocusTarget,
  targetNodeIdFromEvents,
  type NodeChangeKind,
} from './graph/followLatest.ts';
import { HeaderUsage } from './components/HeaderUsage.tsx';
import { eventLogEntries } from './components/eventSummary.ts';
import { nodesBeforeUpdates } from './graph/changesSince.ts';
import { HeaderInbox } from './components/HeaderInbox.tsx';
import { HeaderStopAll } from './components/HeaderStopAll.tsx';
import { HeaderDisk } from './components/HeaderDisk.tsx';
import { HeaderLeftovers } from './components/HeaderLeftovers.tsx';
import { HeaderKpis } from './components/HeaderKpis.tsx';
import { CanvasDrafts, DraftBar, DraftTray } from './components/DraftTray.tsx';
import { SearchDialog } from './components/SearchDialog.tsx';
import { IconButton } from './components/IconButton.tsx';
import { DagCanvas, type FocusRequest } from './components/DagCanvas.tsx';
import { FilterBar } from './components/FilterBar.tsx';
import { GithubLinkStatusProvider } from './components/GithubLinkStatus.tsx';
import { InspectorPanel, StewardAssistContext, type SidePanelTab } from './components/InspectorPanel.tsx';
import { CanvasAsks } from './components/CanvasAsks.tsx';
import { listAwaitingHumanNodes } from './graph/inspectorSelectors.ts';
import { isArchived } from './domain/workspace.ts';
import { usePresets } from './sse/usePresets.ts';
import { NodeRefProvider } from './components/NodeRefContext.tsx';
import { CodeHighlightContext } from './components/MarkdownSummary.tsx';
import { PlaybackDock } from './components/PlaybackDock.tsx';
import { SessionPresence } from './components/SessionPresence.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { SourceControl } from './components/StreamBar.tsx';
import { NetworkBanner } from './components/TrustedNetworks.tsx';
import { StreamEmptyState } from './components/StreamEmptyState.tsx';
import { WorkspaceBreadcrumb } from './components/WorkspaceBreadcrumb.tsx';
import { MarkdownExportControl } from './components/MarkdownExportControl.tsx';
import { StopStateIcon } from './components/HerdrAgentBadge.tsx';
import { WorkspaceSidebar, WORKSPACE_SIDEBAR_ID, focusCurrentInvestigation, type NewInvestigationRequest } from './components/WorkspaceSidebar.tsx';
import { postJson } from './sse/http.ts';
import { UI_USE_API_PATH, type UiUseRequest } from './sse/protocol.ts';
import { AwaitingCount } from './components/WaitPill.tsx';
import { PokeButton, isPokeable, sendToAgents } from './components/InvestigationRow.tsx';
import { localizeEdge, localizeGraph, localizeNode, localizedSearchText } from './i18n/demoContent.ts';
import { useI18n } from './i18n/I18nContext.tsx';
import { useGraphStream, type StreamTarget } from './sse/useGraphStream.ts';
import { useHistoryState } from './sse/useRequestHistory.ts';
import { useChangesSince } from './sse/useChangesSince.ts';
import { SinceBar } from './components/SinceBar.tsx';
import { FeatureFeedback, clearFeedback } from './components/FeatureFeedback.tsx';
import { HeaderFocusAgent } from './components/HeaderFocusAgent.tsx';
import { listRequestHistory } from './domain/requestHistory.ts';
import { useWorkspaces } from './sse/useWorkspaces.ts';
import { findInvestigation, readNodeFromSearch, sameTarget, withNodeInUrl, type WorkspaceTarget } from './sse/workspaceTarget.ts';
import type { SearchHit } from './graph/search.ts';
import { usePanelLayout } from './layout/usePanelLayout.ts';
import { COMPACT_QUERY, useMediaQuery } from './layout/compact.ts';
import { PipHud } from './pip/PipHud.tsx';
import { ToastHost, clearActionToasts, showToast } from './components/CopyIdsMenu.tsx';
import { usePipWindow } from './pip/usePipWindow.ts';
import { usePopoutWindow } from './pip/usePopoutWindow.ts';
import { useCrossMentions } from './components/useCrossMentions.ts';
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
} from './layout/panelPrefs.ts';

/** A memo's first line, shortened, to tell stacked undo toasts apart. */
function excerpt(text: string): string {
  const line = text.trim().split('\n', 1)[0]!;
  return line.length > 24 ? `${line.slice(0, 24)}…` : line;
}

export function App() {
  return (
    <ReactFlowProvider>
      <Workbench />
    </ReactFlowProvider>
  );
}

function Workbench() {
  const { locale, t, content } = useI18n();
  const workspaces = useWorkspaces();
  const { investigation } = workspaces;
  const targetProjectId = workspaces.target?.projectId ?? null;
  const targetInvestigationId = workspaces.target?.investigationId ?? null;
  const hasScenario = investigation?.isDemo === true;
  const streamTarget = useMemo<StreamTarget | null>(
    () =>
      targetProjectId && targetInvestigationId
        ? { projectId: targetProjectId, investigationId: targetInvestigationId, hasScenario }
        : null,
    [targetProjectId, targetInvestigationId, hasScenario],
  );
  const targetKey = streamTarget ? `${streamTarget.projectId}/${streamTarget.investigationId}` : null;
  // A mention may be written in any investigation, so any graph's change refetches them.
  const graphRevision = (workspaces.snapshot?.projects ?? []).flatMap((p) => p.investigations.map((i) => i.graphVersion)).join(',');
  const crossMentions = useCrossMentions(targetProjectId, targetInvestigationId, graphRevision);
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
    restoreHuman,
    keepProxy,
    flagGateMiss,
    overturnProxy,
    backlog,
    flushBacklog,
    respondHuman,
    discardResponse,
    addObjective,
    updateObjective,
    requestAgent,
    resolveAgent,
    settleRequest,
    sendBackRequest,
    addMemo,
    withdrawMemo,
    sendDrafts,
  } = useGraphStream(streamTarget, slowMode, slowModeStepMs);
  const { history, loadingHistory } = useHistoryState(streamTarget, stream.lastSeq);
  const requests = useMemo(() => (history ? listRequestHistory(history) : null), [history]);
  const eventLog = useMemo(() => eventLogEntries(history, stream.recentEvents), [history, stream.recentEvents]);
  const beforeUpdates = useMemo(() => (history ? nodesBeforeUpdates(history) : new Map<string, GraphNode>()), [history]);
  const since = useChangesSince(targetKey, history, graph);

  // Sends the user's other drafts along and hands the turn back, so the agent is told at once. `ownDrafts` counts drafts the write itself just sent.
  const sendAllAndTell = useCallback(
    async (ownDrafts: number) => {
      if (countDrafts(graph) > ownDrafts && !(await sendDrafts())) return;
      if (investigation && isPokeable(investigation)) {
        if ((await sendToAgents(investigation, t, { question: undefined })) === 'password') showToast(t.awaitingHuman.sentNotTold, 'unsent');
      }
    },
    [sendDrafts, investigation, graph, t],
  );
  // Only the answer to the last unanswered ask ends the user's turn.
  const answerHuman = useCallback(
    async (nodeId: string, answer: HumanAnswer, draft: boolean) => {
      const ok = await respondHuman(nodeId, answer, draft);
      if (ok && !draft && unansweredAsks(graph, nodeId) === 0) await sendAllAndTell(graph.nodes[nodeId]?.awaitingHuman?.response?.draft ? 1 : 0);
      return ok;
    },
    [respondHuman, sendAllAndTell, graph],
  );
  const sendMemo = useCallback(
    async (text: string, draft: boolean) => {
      const ok = await addMemo(text, draft);
      if (ok && !draft) await sendAllAndTell(0);
      return ok;
    },
    [addMemo, sendAllAndTell],
  );

  // Discarding a draft offers to put it back: the toast's undo writes the same content as a new draft.
  // The undo stays only while the same investigation is shown, and never replaces a newer answer or request.
  const latestGraph = useRef(graph);
  latestGraph.current = graph;
  useEffect(() => clearActionToasts(), [targetKey]);
  const offerUndo = useCallback(
    (message: string, stale: () => boolean, undo: () => Promise<boolean>) =>
      showToast(message, 'info', {
        label: t.drafts.undo,
        run: () => {
          if (stale()) showToast(t.drafts.undoStale, 'error');
          else void undo();
        },
      }),
    [t],
  );
  const discardDraftResponse = useCallback(
    async (nodeId: string) => {
      const response = graph.nodes[nodeId]?.awaitingHuman?.response;
      const ok = await discardResponse(nodeId);
      if (ok && response?.draft) {
        const { outcome, text } = response;
        const picks = pickFields(pickedOptions(response));
        offerUndo(
          t.drafts.discardedAnswer(nodeId),
          () => !latestGraph.current.nodes[nodeId]?.awaitingHuman || !!latestGraph.current.nodes[nodeId]?.awaitingHuman?.response,
          () => respondHuman(nodeId, { outcome, ...(text ? { text } : {}), ...picks }, true),
        );
      }
      return ok;
    },
    [graph, discardResponse, respondHuman, offerUndo, t],
  );
  const discardDraftRequest = useCallback(
    async (nodeId: string) => {
      const request = graph.nodes[nodeId]?.awaitingAgent;
      const ok = await resolveAgent(nodeId);
      if (ok && request?.draft) {
        offerUndo(
          t.drafts.discardedRequest(nodeId),
          () => !latestGraph.current.nodes[nodeId] || !!latestGraph.current.nodes[nodeId]?.awaitingAgent,
          () => requestAgent(nodeId, request.ask, request.origin),
        );
      }
      return ok;
    },
    [graph, resolveAgent, requestAgent, offerUndo, t],
  );
  const discardDraftMemo = useCallback(
    async (memoId: string) => {
      const memo = graph.memos?.[memoId];
      const ok = await withdrawMemo(memoId);
      if (ok && memo?.draft) offerUndo(t.drafts.discardedMemo(excerpt(memo.text)), () => false, () => addMemo(memo.text, true));
      return ok;
    },
    [graph, withdrawMemo, addMemo, offerUndo, t],
  );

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
  // The tab the next investigation switch opens instead of Details.
  const switchTabRef = useRef<SidePanelTab | null>(null);
  const presets = usePresets(workspaces.snapshot?.presetsRevision);
  const presetProjects = useMemo(
    () => workspaces.snapshot?.projects.map(({ id, name }) => ({ id, name })) ?? [],
    [workspaces.snapshot],
  );
  const panels = usePanelLayout();
  const { setRightOpen, setLeftOpen, toggleRight: togglePanel } = panels;
  // A narrow screen shows one thing at a time: the details panel (overview or the selected node) or the graph.
  const compact = useMediaQuery(COMPACT_QUERY);
  const [trialChoice, setTrialChoice] = useState(() => trialFrom(window.location.search));
  const trial = compact ? null : trialChoice;
  const [trialDirection, setTrialDirection] = useState<LayoutDirection>('DOWN');
  const [trialGraph, setTrialGraph] = useState(false);
  const trialView = trial === 'C' && trialGraph ? 'graph' : trial;
  const changeTrial = (next: Layout) => {
    setTrialChoice(next);
    setTrialGraph(false);
    const url = new URL(window.location.href);
    url.searchParams.set('trial', next);
    window.history.replaceState(window.history.state, '', url);
  };
  useEffect(() => {
    if (!trialChoice) return;
    const sync = () => {
      setTrialChoice(trialFrom(window.location.search));
      setTrialGraph(false);
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [trialChoice]);
  // The projects list is a tab of its own there, kept apart from the wide screen's sidebar state so rotating a tablet never swaps screens.
  const [compactView, setCompactView] = useState<'projects' | 'overview' | 'graph'>('overview');
  const lastContentViewRef = useRef<'overview' | 'graph'>('overview');
  useEffect(() => {
    if (compactView !== 'projects') lastContentViewRef.current = compactView;
  }, [compactView]);
  const projectsShown = compact && compactView === 'projects';
  // There is no room beside the panel for a pinned sidebar, so on a narrow screen it always floats.
  const leftPinned = panels.leftPinned && !compact;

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
    setCompactView('overview');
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
  const trialStage = connection !== 'connected' ? null : hasScenario
    ? status?.progress.phase ?? null : stageOf(stats.kinds, awaitingHumanCount);
  const usage = useUsage(trial ? targetKey : null, trialStage, trialView, settingsOpen);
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
  const githubNodes = useMemo(() => Object.values(displayGraph.nodes), [displayGraph.nodes]);
  const visibleIds = useMemo(() => new Set(visible.nodes.map((n) => n.id)), [visible]);
  // Hidden nodes in the middle of a chain must not lift their visible descendants to the top row.
  const layoutLinks = useMemo(() => computeTransitiveLayoutEdges(graph, visibleIds), [graph, visibleIds]);
  const nodeCount = Object.keys(graph.nodes).length;
  const pip = usePipWindow();
  const popout = usePopoutWindow();
  // A narrow screen has no room to show both, and its panel is not portaled.
  useEffect(() => {
    if (compact) popout.close();
  }, [compact, popout]);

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
  }, [targetKey]);

  // Newest event already looked at. Tracking the event object rather than its
  // seq also copes with resets and snapshots that reuse or lower the seq.
  const followedEventRef = useRef<GraphEvent | null>(null);
  // Set whenever an investigation opens: it opens on the overview or the `?node=` target, never the latest node.
  const suppressInitialFollowRef = useRef(false);
  useEffect(() => {
    const events = stream.recentEvents;
    const newest = events[0] ?? null;
    if (newest === followedEventRef.current) return;
    const seenAt = followedEventRef.current ? events.indexOf(followedEventRef.current) : -1;
    followedEventRef.current = newest;
    // The first populated graph of an investigation is never followed,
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
    if (nodeCount === 0 && connection !== 'connected') return;
    if (!Object.hasOwn(graph.nodes, selectedId)) {
      if (nodeCount > 0) {
        setSelectedId(null);
        if (readNodeFromSearch(window.location.search) === selectedId) {
          window.history.replaceState(window.history.state, '', withNodeInUrl(window.location.href, null));
        }
      }
    }
  }, [graph, selectedId, nodeCount, connection]);

  // Another investigation is another graph: align selection with URL (supports Back/Forward), open on the Details tab, and clear session filter.
  useEffect(() => {
    const urlNode = readNodeFromSearch(window.location.search);
    const switchTab = switchTabRef.current;
    switchTabRef.current = null;
    setSelectedId(urlNode);
    suppressInitialFollowRef.current = true;
    if (urlNode !== null) {
      revealDetails();
      setFocusRequest((prev) => ({ id: urlNode, nonce: (prev?.nonce ?? 0) + 1 }));
    } else {
      setPanelTab(switchTab ?? 'details');
    }
    setFilter((f) => (f.sessionId === null ? f : { ...f, sessionId: null }));
  }, [targetKey, revealDetails]);

  // Restore the selected node on browser Back / Forward navigation.
  useEffect(() => {
    const onPopState = () => {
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

  /**
   * Selecting a node brings its details forward (expanding a collapsed panel)
   * and pushes a browser history entry. Clearing the selection collapses the
   * panel again when the selection opened it; a manually opened panel stays.
   */
  const { changes: sinceChanges, markViewed: markSinceViewed } = since;
  const selectNode = useCallback(
    (id: string | null) => {
      if (id) setTrialGraph(false);
      setSelectedId(id);
      // Only a node the reader picked counts as a change they opened; one that following the latest update selected does not.
      if (id !== null && sinceChanges.get(id)?.kind === 'updated') markSinceViewed(id);
      if (id !== null) {
        revealDetails();
      } else if (autoOpenedRightRef.current) {
        collapseRight();
      }
      if (readNodeFromSearch(window.location.search) !== id) {
        window.history.pushState(null, '', withNodeInUrl(window.location.href, id));
      }
    },
    [revealDetails, collapseRight, sinceChanges, markSinceViewed],
  );

  const collapseLeft = useCallback(() => setLeftOpen(false), [setLeftOpen]);
  // Escape leaves the projects tab for the tab it came from; opening an investigation lands on its overview.
  const leaveProjectsTab = useCallback(() => setCompactView(lastContentViewRef.current), []);
  const showOverviewTab = useCallback(() => setCompactView('overview'), []);
  // Search and the inbox open investigations too; the list must not stay over the one they opened.
  useEffect(() => {
    setCompactView((view) => (view === 'projects' ? 'overview' : view));
  }, [targetProjectId, targetInvestigationId]);

  const [newInvestigationRequest, setNewInvestigationRequest] = useState<NewInvestigationRequest | null>(null);
  // The overview's button opens the form in the project list, where every new investigation starts.
  const startInvestigationHere = useCallback(
    (projectId: string, investigationId: string) => {
      const record = (action: UiUseRequest['action']) => {
        const body: UiUseRequest = { projectId, investigationId, variant: 'new-investigation', action };
        postJson(UI_USE_API_PATH, body).catch(() => {});
      };
      record('open');
      setNewInvestigationRequest({ projectId, onCreated: () => record('use') });
      if (compact) setCompactView('projects');
      else setLeftOpen(true);
    },
    [compact, setLeftOpen],
  );

  const activateBreadcrumb = useCallback(() => {
    if (compact) {
      setCompactView((view) => (view === 'projects' ? lastContentViewRef.current : 'projects'));
      return;
    }
    setLeftOpen(true);
    focusCurrentInvestigation();
  }, [compact, setLeftOpen]);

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

  /**
   * Opens a search hit: its investigation, with the node selected or the memo tab shown.
   * Another investigation takes `?node=` from the URL once it loads.
   */
  const openTarget = useCallback(
    (target: WorkspaceTarget, nodeId: string | null) => {
      if (sameTarget(target, workspaces.target)) {
        if (nodeId) jumpToNode(nodeId);
      } else {
        workspaces.actions.select(target);
        if (nodeId) window.history.replaceState(window.history.state, '', withNodeInUrl(window.location.href, nodeId));
      }
    },
    [workspaces.target, workspaces.actions, jumpToNode],
  );

  const openSearchHit = useCallback(
    (target: WorkspaceTarget, hit: SearchHit) => {
      // A missing investigation falls back to the current one, so no switch would consume the ref.
      if (hit.type === 'memo' && !sameTarget(target, workspaces.target) && findInvestigation(workspaces.snapshot, target)) {
        switchTabRef.current = 'memos';
      }
      openTarget(target, hit.type === 'node' ? hit.id : null);
      if (hit.type === 'memo') {
        setPanelTab('memos');
        setRightOpen(true);
        setCompactView('overview');
      }
    },
    [openTarget, setRightOpen, workspaces.target, workspaces.snapshot],
  );

  /** Opens the investigation (and node) a cross-investigation mention or wait names. */
  const openRef = useCallback(
    ({ projectId, investigationId, nodeId }: WaitTarget) => openTarget({ projectId, investigationId }, nodeId ?? null),
    [openTarget],
  );

  const ready = status !== null && !busy && connection === 'connected';
  // Before the first node the empty state carries the playback actions itself.
  const showDock = scenarioAvailable && nodeCount > 0;
  const agentDriven =
    investigation && streamTarget && !scenarioAvailable
      ? { title: content(investigation.title), projectId: streamTarget.projectId, investigationId: streamTarget.investigationId }
      : null;
  // Wait for the workspace before offering playback for a target that is not known yet.
  const showEmptyState = nodeCount === 0 && investigation !== null;

  // One press per review: marking as seen ends the review, so the next one can be judged again.
  const [sinceReviewNo, setSinceReviewNo] = useState(0);
  const markSinceSeen = () => {
    since.markSeen();
    if (targetKey) clearFeedback('since-list', targetKey);
    // The bar may stay up when another change is already there: a new key gives the next review its own buttons.
    setSinceReviewNo((n) => n + 1);
  };
  const sinceBar = (
    <SinceBar
      changes={since.changes}
      nodes={graph.nodes}
      onMarkSeen={markSinceSeen}
      onSelect={selectNode}
      onListOpen={since.markListOpened}
      feedback={streamTarget && targetKey && <FeatureFeedback key={`${targetKey}:${sinceReviewNo}`} feature="since-list" scope={targetKey} projectId={streamTarget.projectId} investigationId={streamTarget.investigationId} />}
    />
  );

  return (
    <div className="app">
      <div className="app-top">
      <header className="app-header">
        <div className="header-lead">
          <div className="brand" title={t.header.brandSub}>
            <span className="brand-mark">
              <GitFork strokeWidth={2.4} />
            </span>
            <span className="brand-name">Verigraph</span>
          </div>
          {/* On a narrow screen the projects tab at the bottom opens the list instead. */}
          {!compact && (
            <>
              <IconButton
                className="header-icon-btn"
                label={panels.leftOpen ? t.layout.closeLeftSidebar : t.layout.openLeftSidebar}
                aria-controls={WORKSPACE_SIDEBAR_ID}
                aria-expanded={panels.leftOpen}
                onClick={panels.toggleLeft}
              >
                {panels.leftOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
              </IconButton>
              <span className="header-sep" aria-hidden />
            </>
          )}
          <WorkspaceBreadcrumb workspaces={workspaces} sidebarOpen={compact ? projectsShown : panels.leftOpen} onActivate={activateBreadcrumb} />
          {workspaces.project && investigation && (
            <MarkdownExportControl
              graph={displayGraph}
              projectId={workspaces.project.id}
              investigationId={investigation.id}
              title={content(investigation.title)}
            />
          )}
        </div>

        <div className="header-actions">
          {/* First in the row, beside the title it acts on: appearing and going shifts no other button. */}
          {investigation?.agents?.length ? <HeaderFocusAgent projectId={investigation.projectId} investigationId={investigation.id} /> : null}
          <SearchDialog onOpen={openSearchHit} />
          <DraftTray
            graph={graph}
            investigation={investigation ?? undefined}
            onSend={sendDrafts}
            onDiscardRequest={discardDraftRequest}
            onDiscardResponse={discardDraftResponse}
            onDiscardMemo={discardDraftMemo}
            onSelectNode={selectNode}
          />
          <HeaderInbox workspaces={workspaces} />
          <HeaderStopAll workspaces={workspaces} />
          <HeaderDisk disk={workspaces.snapshot?.disk} />
          <HeaderLeftovers trees={workspaces.snapshot?.leftovers} processes={workspaces.snapshot?.processes} projects={workspaces.snapshot?.projects} />
          {targetProjectId && (
            <HeaderKpis
              projectId={targetProjectId}
              investigations={workspaces.snapshot?.projects.find((p) => p.id === targetProjectId)?.investigations}
              onOpenInvestigation={(investigationId) => openTarget({ projectId: targetProjectId, investigationId }, null)}
            />
          )}
          <SourceControl
            connection={connection}
            status={status}
            error={error}
            version={graph.version}
            lastSeq={stream.lastSeq}
          />
          {investigation && <SessionPresence sessions={investigation.activeSessions} />}
          <HeaderUsage />
          <span className="header-sep" aria-hidden />
          {/* A floating window has no room beside a phone's screen. */}
          {!compact && 'documentPictureInPicture' in window && (
            <IconButton
              className={`header-icon-btn ${pip.pipWindow ? 'is-active' : ''}`}
              label={pip.pipWindow ? t.pip.close : t.pip.open}
              aria-pressed={pip.pipWindow !== null}
              onClick={pip.toggle}
            >
              <PictureInPicture2 />
            </IconButton>
          )}
          <IconButton
            className="header-icon-btn"
            label={t.settings.open}
            title={`${t.settings.open} · 日本語 / English · ${t.settings.themeLabel}`}
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings />
          </IconButton>
          {/* On a narrow screen the bottom tab bar shows and hides the panel instead. */}
          {!compact && !trial && (
            <IconButton
              className="header-icon-btn"
              label={panels.rightOpen ? t.layout.closeRightPanel : t.layout.openRightPanel}
              aria-controls="side-panel"
              aria-expanded={panels.rightOpen}
              onClick={toggleRight}
            >
              {panels.rightOpen ? <PanelRightClose /> : <PanelRightOpen />}
            </IconButton>
          )}
        </div>
      </header>
      {trial && targetKey && <LayoutTrial layout={trial} graph={trialGraph}
        change={next => { usage.pick(next); changeTrial(next); }}
        toggle={() => { usage.pick(trialGraph ? 'C' : 'graph'); setTrialGraph(v => !v); }}
        back={displayGraph.nodes.C1?.kind === 'conclusion' && (selectedId !== 'C1' || panelTab !== 'details' || trialGraph)
          ? () => jumpToNode('C1') : undefined} />}
      <NetworkBanner />
      </div>

      <CodeHighlightContext value={codeHighlight}>
      <NodeRefProvider
        graph={displayGraph}
        visibleIds={visibleIds}
        jumpTo={jumpToNode}
        projects={workspaces.snapshot?.projects}
        openTarget={openRef}
      >
        <OptionFocusProvider scope={targetKey} selectedId={selectedId} onSelect={selectNode}>
        <main className="app-main">
          <WorkspaceSidebar
            workspaces={workspaces}
            open={compact ? projectsShown : panels.leftOpen}
            width={panels.leftWidth}
            onResize={panels.setLeftWidth}
            onResetWidth={panels.resetLeftWidth}
            onCollapse={compact ? leaveProjectsTab : collapseLeft}
            pinned={leftPinned}
            {...(compact ? { onNavigate: showOverviewTab } : { onTogglePin: panels.toggleLeftPinned })}
            newInvestigationRequest={newInvestigationRequest}
          />
          {/* An overlay sidebar floats over the canvas; a click anywhere outside it dismisses it. */}
          {panels.leftOpen && !leftPinned && !compact && (
            <div className="ws-sidebar-backdrop" aria-hidden="true" onClick={collapseLeft} />
          )}
          <div
            id={trial ? 'trial-view' : undefined}
            role={trial ? 'tabpanel' : undefined}
            aria-labelledby={trial ? 'trial-' + trial : undefined}
            data-trial={trialView}
            className={`work-area dock-${compact || trial ? 'right' : panels.dock}`}
            style={{ '--right-panel-width': `${panels.rightWidth}px` } as CSSProperties}
          >
          <div className={`canvas-column ${showDock ? 'has-dock' : ''}`}>
            <DagCanvas
              trialView={trialView}
              nodes={visible.nodes}
              edges={visible.edges}
              layoutLinks={layoutLinks}
              evidenceCounts={evidenceCounts}
              direction={trial === 'B' ? trialDirection : direction}
              onDirectionChange={trial === 'B' ? setTrialDirection : setDirection}
              expandEvidence={expandEvidence}
              onExpandEvidenceChange={setExpandEvidence}
              selectedId={selectedId}
              focusRequest={focusRequest}
              onSelect={selectNode}
              hideEmptyHint={nodeCount === 0}
              fontScale={fontScale}
              fontFamily={fontFamily.sans}
              canvasHoverPreview={canvasHoverPreview}
              followLatest={followLatest}
              onFollowLatestChange={setFollowLatest}
              slowMode={slowMode}
              onSlowModeChange={setSlowMode}
              backlog={backlog}
              onFlushBacklog={flushBacklog}
              changeMarks={changeMarks}
              sinceChanges={since.changes}
              copyScope={streamTarget}
              {...(streamTarget ? { onAddMemo: sendMemo } : {})}
            />
            {streamTarget && !compact && sinceBar}
            <FilterBar
              filter={filter}
              stats={stats}
              visibleCount={visible.nodes.length}
              sessions={sessions}
              onFilterChange={setFilter}
              onReset={() => setFilter(createDefaultFilter())}
            />
            <div className="canvas-left-stack">
              {/* On a narrow screen the toolbar spans the top, so the bar joins the cards below it instead of sitting under it. */}
              {streamTarget && compact && sinceBar}
              <StewardAssistContext.Provider value={!investigation?.stewardOptOut}>
                <CanvasAsks
                  archived={!!investigation && isArchived(workspaces.project ?? {}, investigation)}
                  nodes={listAwaitingHumanNodes(displayGraph)}
                  onRespond={answerHuman}
                  onDismiss={resolveHuman}
                />
              </StewardAssistContext.Provider>
              <CanvasDrafts
                graph={graph}
                investigation={investigation ?? undefined}
                onSend={sendDrafts}
                onDiscardRequest={discardDraftRequest}
                onDiscardResponse={discardDraftResponse}
                onDiscardMemo={discardDraftMemo}
                onSelectNode={selectNode}
              />
            </div>
            {showEmptyState && (
              <StreamEmptyState
                ready={ready}
                total={status?.progress.total ?? 0}
                incidentId={SCENARIO_INCIDENT.id}
                controls={controls}
                agentDriven={agentDriven}
              />
            )}
            {showDock && <PlaybackDock status={status} controls={controls} ready={ready} />}
          </div>
          <GithubLinkStatusProvider nodes={githubNodes}>
            <PanelHost popout={compact ? null : popout.popout}>
            <StewardAssistContext.Provider value={!investigation?.stewardOptOut}>
            <InspectorPanel
              draftBar={<DraftBar graph={graph} investigation={investigation ?? undefined} onSend={sendDrafts} />}
              graph={displayGraph}
              sinceChanges={since.changes}
              copyScope={streamTarget}
              stats={stats}
              selectedId={selectedId}
              visibleIds={visibleIds}
              onSelect={selectNode}
              onRenameNode={updateNodeTitle}
              onResolveHuman={resolveHuman}
              onDiscardResponse={discardDraftResponse}
              onRestoreHuman={restoreHuman}
              onKeepProxy={keepProxy}
              onFlagGateMiss={flagGateMiss}
              onOverturnProxy={overturnProxy}
              onRespondHuman={answerHuman}
              onAddObjective={addObjective}
              onUpdateObjective={updateObjective}
              onRequestAgent={(nodeId: string, ask: string) => requestAgent(nodeId, ask, 'human')}
              onResolveAgent={discardDraftRequest}
              onSettleRequest={settleRequest}
              onSendBackRequest={sendBackRequest}
              onAddMemo={sendMemo}
              onWithdrawMemo={discardDraftMemo}
              presets={{ state: presets, projects: presetProjects, currentProjectId: targetProjectId ?? undefined }}
              tab={panelTab}
              onTabChange={setPanelTab}
              stream={{ loadingHistory, events: eventLog, before: beforeUpdates, received, ignored, version: graph.version, lastSeq: stream.lastSeq }}
              open={compact ? compactView === 'overview' : !!trial || panels.rightOpen || popout.popout !== null}
              width={panels.rightWidth}
              onResize={panels.setRightWidth}
              onResetWidth={panels.resetRightWidth}
              onCollapse={collapseRight}
              dock={compact || trial ? 'right' : panels.dock}
              onDockChange={panels.setDock}
              compact={compact}
              height={panels.panelHeight}
              onResizeHeight={panels.setPanelHeight}
              onResetHeight={panels.resetPanelHeight}
              floatRect={panels.floatRect}
              onFloatRectChange={panels.setFloatRect}
              requests={requests}
              crossMentions={crossMentions}
              overviewSplitOpen={!trial && panels.overviewSplitOpen}
              onOverviewSplitOpenChange={panels.setOverviewSplitOpen}
              overviewSplit={panels.overviewSplit}
              onOverviewSplitChange={panels.setOverviewSplit}
              onResetOverviewSplit={panels.resetOverviewSplit}
              detailsSplit={panels.detailsSplit}
              onDetailsSplitChange={panels.setDetailsSplit}
              onResetDetailsSplit={panels.resetDetailsSplit}
              detailsLayout={trial ? 'single' : panels.detailsLayout}
              onDetailsLayoutChange={panels.setDetailsLayout}
              detailsTab={panels.detailsTab}
              onDetailsTabChange={panels.setDetailsTab}
              {...(investigation?.assignee && targetProjectId && targetInvestigationId
                ? { agentScreen: { projectId: targetProjectId, investigationId: targetInvestigationId } }
                : {})}
              {...(investigation
                ? {
                    investigationTitle: content(investigation.title),
                    overviewAction: <PokeButton key={`${investigation.projectId}/${investigation.id}`} investigation={investigation} className="ws-icon-btn overview-poke" />,
                    // Stopped is said in words beside the project, so the title keeps its width and the header its height.
                    ...(workspaces.project
                      ? {
                          ...(workspaces.project.archived
                            ? {}
                            : {
                                projectAction: (
                                  <IconButton
                                    className="ws-icon-btn"
                                    label={t.workspace.newInvestigationIn(workspaces.project.name)}
                                    onClick={() => startInvestigationHere(investigation.projectId, investigation.id)}
                                  >
                                    <Plus />
                                  </IconButton>
                                ),
                              }),
                          projectName: investigation.stopped ? (
                            <>
                              {workspaces.project.name} · <StopStateIcon terminated={investigation.stopped.terminated !== undefined} />
                              {investigation.stopped.terminated ? t.herdr.terminatedPill : t.herdr.stoppedPill}
                            </>
                          ) : (
                            workspaces.project.name
                          ),
                        }
                      : {}),
                  }
                : {})}
              {...(compact
                ? {}
                : {
                    popout: {
                      active: popout.popout !== null,
                      onToggle: () =>
                        popout.popout ? popout.close() : popout.open(panels.floatRect.width, panels.floatRect.height),
                    },
                  })}
            />
            </StewardAssistContext.Provider>
            </PanelHost>
          </GithubLinkStatusProvider>
          </div>
        </main>
        </OptionFocusProvider>
      </NodeRefProvider>
      </CodeHighlightContext>

      {compact && (
        <nav className="compact-tabs" aria-label={t.layout.compactTabs}>
          <button
            type="button"
            className="compact-tab"
            aria-current={compactView === 'projects' ? 'page' : undefined}
            aria-controls={WORKSPACE_SIDEBAR_ID}
            onClick={() => setCompactView('projects')}
          >
            <FolderTree aria-hidden />
            {t.layout.compactProjects}
          </button>
          <button
            type="button"
            className="compact-tab"
            aria-current={compactView === 'overview' ? 'page' : undefined}
            onClick={() => {
              // Tapping the tab already shown returns to the overview, like the root of a tab bar.
              if (compactView === 'overview') {
                selectNode(null);
                setPanelTab('details');
              }
              setCompactView('overview');
            }}
          >
            <LayoutList aria-hidden />
            {t.layout.compactOverview}
            <AwaitingCount count={awaitingHumanCount} />
          </button>
          <button
            type="button"
            className="compact-tab"
            aria-current={compactView === 'graph' ? 'page' : undefined}
            onClick={() => setCompactView('graph')}
          >
            <Network aria-hidden />
            {t.layout.compactGraph}
          </button>
        </nav>
      )}

      {pip.pipWindow && (
        <PipHud
          pipWindow={pip.pipWindow}
          title={investigation ? content(investigation.title) : ''}
          graph={displayGraph}
          stats={stats}
          evidenceCounts={evidenceCounts}
          events={stream.recentEvents}
          connection={connection}
          sessionCount={investigation ? investigation.activeSessions.length : 0}
          onJump={jumpToNode}
          projects={workspaces.snapshot?.projects ?? []}
          target={workspaces.target}
          onSelect={workspaces.actions.select}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          trialSettings={trial && targetKey ? <TrialSettings usage={usage} demo={hasScenario} stage={trialStage} /> : null}
          fontScale={fontScale}
          onFontScaleChange={setFontScale}
          fontFamily={fontFamily}
          onFontFamilyChange={setFontFamily}
          direction={trial === 'B' ? trialDirection : direction}
          onDirectionChange={trial === 'B' ? setTrialDirection : setDirection}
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
      <ToastHost />
    </div>
  );
}

/** Portals the panel into its own window while one is open; toasts raised there show there too. */
function PanelHost({ popout, children }: { popout: Window | null; children: ReactNode }) {
  if (!popout) return <>{children}</>;
  return createPortal(
    <>
      {children}
      <ToastHost />
    </>,
    popout.document.body,
  );
}
