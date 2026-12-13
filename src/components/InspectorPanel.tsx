import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import {
  ArrowDownUp,
  Check,
  Star,
  ChevronDown,
  Copy,
  EyeOff,
  LayoutList,
  Rows2,
  Link2,
  Waypoints,
  MousePointerClick,
  Network,
  AppWindow,
  Columns2,
  PanelsTopLeft,
  RectangleVertical,
  PanelBottom,
  PanelBottomClose,
  Ban,
  BellOff,
  Bot,
  ShieldAlert,
  ShieldCheck,
  Undo2,
  FilePen,
  FilePlus,
  Send,
  RotateCcw,
  PanelRight,
  PanelRightClose,
  PanelTop,
  PanelTopClose,
  FlaskConical,
  Hand,
  History,
  MessageSquareCheck,
  MessageSquareReply,
  Pencil,
  RefreshCw,
  Target,
  X,
  ExternalLink,
  SlidersHorizontal,
} from 'lucide-react';
import {
  HYPOTHESIS_STATUSES,
  NODE_KINDS,
  type AwaitingHumanInfo,
  type HumanResponse,
  isNegativeConclusion,
  isRiskHypothesis,
  nextActionStatus,
  type ConclusionNode,
  type GraphEdge,
  type GraphNode,
  type HypothesisGraph,
  type HypothesisNode,
  type Memo,
  type NextActionNode,
  type NodeStaleInfo,
  type SymptomNode,
  unansweredAsks,
  pickFields,
  pickedOptions,
} from '../domain/types.ts';
import { recommendsFirstOption } from '../domain/askKind.ts';
import type { GraphEvent } from '../domain/events.ts';
import type { PrGateRecord } from '../domain/prGate.ts';
import { isDismissed, lacksResult, type RequestRecord } from '../domain/requestHistory.ts';
import { resumeCommand, type ActorMeta } from '../domain/workspace.ts';
import { actorLabel, computeEvidenceCounts, evidenceCountsOf, type EvidenceCounts, type GraphStats } from '../graph/filter.ts';
import {
  rankKeyHypotheses,
  byNumericId,
  listConclusions,
  listNextActions,
  listStaleNodes,
  listAnsweredQuestions,
  listAwaitingHumanNodes,
  listAnsweredNodes,
  pastRequests,
  listObjectives,
  listSymptoms,
  type AttachedEvidenceItem,
  listAttachedEvidence,
  groupRelatedEdges,
  sortEdgesByNeighbour,
} from '../graph/inspectorSelectors.ts';
import { IconButton } from './IconButton.tsx';
import { ActionStatusBadge, AwaitingHumanPill, EvidenceCountPills, SeverityBadge, StatusBadge } from './DagNode.tsx';
import type { HumanAnswer, ObjectiveDraft } from '../domain/graphStore.ts';
import { idsForChat, openMenuAt, showToast, type IdTarget } from './CopyIdsMenu.tsx';
import { EventLog } from './EventLog.tsx';
import { addedEdges, answerGist, filterEvents } from './eventSummary.ts';
import { recordUiUse } from '../sse/http.ts';
import { type UiUseRequest } from '../sse/protocol.ts';
import { InlineRenameForm } from './InlineRenameForm.tsx';
import { useI18n } from '../i18n/I18nContext.tsx';
import { useNodeRefs } from './NodeRefContext.tsx';
import { useNodePreview } from './NodePreviewPopover.tsx';
import { NodeRefTag } from './NodeRefTag.tsx';
import {
  KIND_META,
  isInconclusiveConclusionEdge,
  isInconclusiveOutgoingEdge,
  isNegativeConclusionEdge,
  isRuledOutConclusionEdge,
  isValidatedRiskConclusionEdge,
  nodeIcon,
  nodeKindLabel,
  nodeSource,
} from './presentation.ts';
import { MarkdownSummary } from './MarkdownSummary.tsx';
import { RetractedBanner, RetractedPill } from './RetractedMark.tsx';
import type { ChangedField, SinceChange } from '../graph/changesSince.ts';
import { DecisionLinks, DecisionRecord } from './DecisionRecord.tsx';
import { ConclusionRationale } from './ConclusionRationale.tsx';
import { ChangedFields } from './FieldDiff.tsx';
import { ObjectiveDetails, Objectives } from './ObjectiveEditor.tsx';
import { isDraftChord, isSubmitChord } from './keys.ts';
import { AgentRequestBanner, AgentRequestComposer, AwaitingAgentPill, AwaitingNodePill, useActorName } from './AgentRequest.tsx';
import { LinkSortMenu, ReferenceCard, ReferenceList } from './ReferenceList.tsx';
import { AgentScreenPanel } from './AgentScreenPanel.tsx';
import {
  collectCitedLinks,
  LINK_SORTS,
  linkFirstSeen,
  REFERENCE_SORTS,
  sortCitedLinks,
  sortReferences,
  type LinkSort,
  type ReferenceSort,
} from './references.ts';
import { ArchivedMemos, listAllArchivedMemos, listArchivedMemos, listMemos, MemoArchive, MemoInbox } from './MemoInbox.tsx';
import { activePresetCount, isDraftDirty, PresetsPanel, type PresetDraft, type PresetsTabProps } from './PresetsPanel.tsx';
import { DetailsSplitHandle, OverviewSplitHandle, PanelResizeHandle } from './PanelResizeHandle.tsx';
import {
  DEFAULT_OVERVIEW_SPLIT,
  DEFAULT_OVERVIEW_SPLIT_OPEN,
  DETAILS_LAYOUTS,
  DETAILS_SPLIT_MIN_WIDTH,
  FLOAT_EDGES,
  OVERVIEW_SPLIT_MIN_WIDTH,
  PANEL_DOCKS,
  clampFloatRect,
  loadLinkSort,
  loadReferenceSort,
  loadRelatedNodeSort,
  resizeFloatRect,
  loadEventsSplitOpen,
  saveEventsSplitOpen,
  saveLinkSort,
  saveReferenceSort,
  saveRelatedNodeSort,
  type RelatedNodeSort,
  type DetailsLayout,
  type DetailsTab,
  type FloatEdge,
  type FloatRect,
  type PanelDock,
} from '../layout/panelPrefs.ts';
import { VerificationDetailSection } from './VerificationDetailSection.tsx';
import { CrossRefLink } from './CrossRefLink.tsx';
import type { CrossMentions } from './useCrossMentions.ts';
import { hasVerificationDetail, verificationDetailText } from '../domain/verificationDetail.ts';

export type SidePanelTab = 'details' | 'screen' | 'events' | 'memos' | 'presets';

/** Event stream state shown in the events tab; absent hides the tab. */
export interface EventStreamInfo {
  loadingHistory?: boolean;
  /** Newest first. */
  events: readonly GraphEvent[];
  received: number;
  ignored: number;
  version: number;
  lastSeq: number;
  /** The node as it read just before each logged `node_updated`, by event id. */
  before: ReadonlyMap<string, GraphNode>;
}

interface InspectorPanelProps {
  graph: HypothesisGraph;
  /** How the nodes that changed since the reader's baseline read before. */
  sinceChanges?: ReadonlyMap<string, SinceChange>;
  /** The investigation on screen, for the node header's copy button; omit to hide the button. */
  copyScope?: { projectId: string; investigationId: string } | null;
  stats: GraphStats;
  selectedId: string | null;
  visibleIds: ReadonlySet<string>;
  onSelect: (id: string | null) => void;
  /** Renames a node; resolves to false on failure. Omit to make titles read-only. */
  onRenameNode?: (nodeId: string, title: string) => Promise<boolean>;
  /** Clears a node's `awaitingHuman` flag; omit to hide the button. */
  onResolveHuman?: (nodeId: string) => Promise<boolean>;
  onDiscardResponse?: (nodeId: string) => Promise<boolean>;
  /** Puts back a question the user dismissed; omit to hide the button. */
  onRestoreHuman?: (nodeId: string) => Promise<boolean>;
  /** The user records what a passed PR gate let through. */
  onFlagGateMiss?: (nodeId: string, text: string) => Promise<boolean>;
  /** The user lets a proxy answer stand, or replaces it with their own. */
  onKeepProxy?: (nodeId: string) => Promise<boolean>;
  onOverturnProxy?: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  /** Sends the user's answer to a node's request; omit to make the banner read-only. */
  onRespondHuman?: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  /** Adds an objective written by the user and asks an agent to act on it; omit to hide the add button. */
  onAddObjective?: (draft: ObjectiveDraft, ask: string) => Promise<boolean>;
  /** Saves the user's edit of an objective and asks an agent to review; omit to make objectives read-only. */
  onUpdateObjective?: (nodeId: string, patch: Partial<ObjectiveDraft>, ask: string) => Promise<boolean>;
  /** Asks an agent to act on a node; omit to hide the request button. */
  onRequestAgent?: (nodeId: string, ask: string) => Promise<boolean>;
  /** Withdraws the user's request on a node; omit to hide the button. */
  onResolveAgent?: (nodeId: string) => Promise<boolean>;
  /** Accepts the agent's answer to the user's question; omit to hide the button. */
  onSettleRequest?: (nodeId: string, answeredAt: string) => Promise<boolean>;
  /** Sends the agent's answer back with a reason; omit to hide the button. */
  onSendBackRequest?: (nodeId: string, answeredAt: string, reason: string) => Promise<boolean>;
  /** Drops a memo in the inbox for an agent to place; omit to hide the memo form. */
  onAddMemo?: (text: string, draft: boolean) => Promise<boolean>;
  /** Takes back a memo no agent has handled yet; omit to hide the button. */
  onWithdrawMemo?: (memoId: string) => Promise<boolean>;
  /** The user's presets; omit to hide the presets tab. */
  presets?: PresetsTabProps;
  /** Shown above the tabs: the drafts bar with the count and Send all. */
  draftBar?: React.ReactNode;
  tab: SidePanelTab;
  onTabChange: (tab: SidePanelTab) => void;
  stream: EventStreamInfo | null;
  /** Collapsed panels stay mounted (tab and scroll state survive) but hidden. */
  open: boolean;
  width: number;
  onResize: (width: number, commit: boolean) => void;
  onResetWidth: () => void;
  onCollapse: () => void;
  dock: PanelDock;
  onDockChange: (dock: PanelDock) => void;
  /** Compact narrow-screen mode: hides desktop layout toggles and keeps single-pane flow. */
  compact?: boolean;
  /** Height when docked to the top or bottom. */
  height: number;
  onResizeHeight: (height: number, commit: boolean) => void;
  onResetHeight: () => void;
  floatRect: FloatRect;
  onFloatRectChange: (rect: FloatRect, commit: boolean) => void;
  /** Keep the investigation overview visible beside selected node details when the panel is wide enough. */
  overviewSplitOpen?: boolean;
  onOverviewSplitOpenChange?: (open: boolean) => void;
  /** Share of the inspector width given to the overview pane when split. */
  overviewSplit?: number;
  onOverviewSplitChange?: (split: number, commit: boolean) => void;
  onResetOverviewSplit?: () => void;
  /** Share of the width given to the left column when the node details split into two columns. */
  detailsSplit: number;
  onDetailsSplitChange: (split: number, commit: boolean) => void;
  onResetDetailsSplit: () => void;
  detailsLayout: DetailsLayout;
  onDetailsLayoutChange: (layout: DetailsLayout) => void;
  detailsTab: DetailsTab;
  onDetailsTabChange: (tab: DetailsTab) => void;
  /** Shown as the overview header when nothing is selected. */
  investigationTitle?: string;
  /** Eyebrow above `investigationTitle`. */
  projectName?: ReactNode;
  /** Beside `projectName`, e.g. the button that starts an investigation in the project. */
  projectAction?: ReactNode;
  /** Beside `investigationTitle`, e.g. the button that notifies the agent. */
  overviewAction?: ReactNode;
  /** Requests rebuilt from the event log, oldest first; null hides past requests. */
  requests?: readonly RequestRecord[] | null;
  /** Mentions between this investigation and others; null while loading or without one. */
  crossMentions?: CrossMentions | null;
  /** The investigation whose assignee's terminal the screen tab reads; absent hides the tab. */
  agentScreen?: { projectId: string; investigationId: string };
  /** Moving the panel to its own window and back; omit to hide the button. */
  popout?: { active: boolean; onToggle: () => void };
}

/** The right side panel: node details, plus the event stream as a second tab. */
export function InspectorPanel({
  draftBar,
  graph,
  sinceChanges,
  copyScope = null,
  stats,
  selectedId,
  visibleIds,
  onSelect,
  onRenameNode,
  onResolveHuman,
  onDiscardResponse,
  onRestoreHuman,
  onKeepProxy,
  onOverturnProxy,
  onFlagGateMiss,
  onRespondHuman,
  onAddObjective,
  onUpdateObjective,
  onRequestAgent,
  onResolveAgent,
  onSettleRequest,
  onSendBackRequest,
  onAddMemo,
  onWithdrawMemo,
  presets,
  tab,
  onTabChange: changeTab,
  stream,
  open,
  width,
  onResize,
  onResetWidth,
  onCollapse: collapse,
  dock,
  onDockChange,
  compact = false,
  height,
  onResizeHeight,
  onResetHeight,
  floatRect,
  onFloatRectChange,
  overviewSplitOpen = DEFAULT_OVERVIEW_SPLIT_OPEN,
  onOverviewSplitOpenChange,
  overviewSplit = DEFAULT_OVERVIEW_SPLIT,
  onOverviewSplitChange,
  onResetOverviewSplit,
  detailsSplit,
  onDetailsSplitChange,
  onResetDetailsSplit,
  detailsLayout,
  onDetailsLayoutChange,
  detailsTab,
  onDetailsTabChange,
  investigationTitle,
  projectName,
  projectAction,
  overviewAction,
  requests = null,
  crossMentions = null,
  agentScreen,
  popout,
}: InspectorPanelProps) {
  const { t } = useI18n();
  // ponytail: re-scans the whole log whenever it grows; cache per event if long logs get slow.
  const linkSeen = useMemo(() => linkFirstSeen(stream ? [...stream.events].reverse() : []), [stream?.events]);
  const { jumpTo } = useNodeRefs();
  const node = selectedId ? graph.nodes[selectedId] : undefined;
  const pendingMemos = listMemos(graph);
  const archivedMemos = listAllArchivedMemos(graph);
  const tabs: SidePanelTab[] = [
    'details',
    ...(agentScreen ? (['screen'] as const) : []),
    ...(stream ? (['events'] as const) : []),
    // The memo tab is where the user writes memos; read-only views show it only when there is something to read.
    ...(onAddMemo || pendingMemos.length > 0 || archivedMemos.length > 0 || pastRequests(requests).length > 0 ? (['memos'] as const) : []),
    ...(presets ? (['presets'] as const) : []),
  ];
  // Kept here, above the tab, so a half-written preset survives switching tabs and collapsing the panel.
  const [presetDraft, setPresetDraft] = useState<PresetDraft | null>(null);
  const draftDirty = isDraftDirty(presetDraft, presets?.state.presets ?? null, presets?.state.suggestions);
  // An untouched form is dropped on the way out, so coming back does not find a stale empty form.
  const dropCleanDraft = () => {
    if (presetDraft && !draftDirty) setPresetDraft(null);
  };
  const onTabChange = (next: SidePanelTab) => {
    if (next !== 'presets') dropCleanDraft();
    changeTab(next);
  };
  const onCollapse = () => {
    dropCleanDraft();
    collapse();
  };
  const activeTab: SidePanelTab = tabs.includes(tab) ? tab : 'details';
  // Keying each investigation's panel body drops half-written drafts and local filters on switch,
  // so a draft cannot be sent to the wrong investigation. Presets span projects and stay unkeyed.
  const scopeKey = copyScope ? `${copyScope.projectId}/${copyScope.investigationId}` : '';
  const [eventsSplitOpen, setEventsSplitOpen] = useState(loadEventsSplitOpen);
  // A panel docked to the top or bottom is too short to split again.
  const eventsSplitTall = dock !== 'top' && dock !== 'bottom';
  const eventsSplitActive = eventsSplitOpen && eventsSplitTall && activeTab === 'details' && Boolean(node) && Boolean(stream) && !compact;
  // Count each time the split comes into view, as the history section counts each time it is unfolded.
  useEffect(() => {
    if (eventsSplitActive) recordUiUse(copyScope, 'events-split', 'open');
  }, [eventsSplitActive, copyScope?.projectId, copyScope?.investigationId]);
  const eventsSplitLabel = !eventsSplitTall ? t.layout.eventsSplitTooShort : eventsSplitOpen ? t.layout.eventsSplitHide : t.layout.eventsSplit;
  const tabLabel = (which: SidePanelTab): string =>
    which === 'details'
      ? t.panel.details
      : which === 'screen'
        ? t.panel.screen
        : which === 'events'
          ? t.panel.events(stream?.events.length ?? 0)
          : which === 'memos'
            ? t.panel.memos(pendingMemos.length)
            : t.presets.tab(activePresetCount(presets?.state.presets ?? null, presets?.currentProjectId));
  const tabId = (which: SidePanelTab) => `side-panel-tab-${which}`;
  const panelId = (which: SidePanelTab) => `side-panel-${which}`;
  const poppedOut = popout?.active ?? false;
  const floating = dock === 'float' && !poppedOut;
  const { asideRef, moveProps, resizeProps } = useFloatingPanel(floatRect, onFloatRectChange);
  const [asideEl, setAsideEl] = useState<HTMLElement | null>(null);
  const [detailsPaneEl, setDetailsPaneEl] = useState<HTMLElement | null>(null);
  const detailsScrollRef = useRef<HTMLDivElement>(null);
  const setAsideNode = useCallback(
    (el: HTMLElement | null) => {
      asideRef.current = el;
      setAsideEl(el);
    },
    [asideRef],
  );
  // The outer panel scrolls in single mode, the details pane in split mode.
  const inspectorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (inspectorRef.current) inspectorRef.current.scrollTop = 0;
    if (detailsScrollRef.current) detailsScrollRef.current.scrollTop = 0;
  }, [node?.id]);
  // A changed field picked in the event log: show the details, then scroll to the field and flash it.
  // Declared after the reset above, so the scroll lands after it.
  const [fieldFocus, setFieldFocus] = useState<{ nodeId: string; field: ChangedField } | null>(null);
  const selectField = (nodeId: string, field: ChangedField) => {
    jumpTo(nodeId);
    if (activeTab !== 'details') onTabChange('details');
    setFieldFocus({ nodeId, field });
  };
  useEffect(() => {
    if (!fieldFocus) return;
    // Selected along with the pick; any other node means the user moved on, so drop it.
    if (fieldFocus.nodeId !== node?.id || activeTab !== 'details') {
      setFieldFocus(null);
      return;
    }
    const half = fieldFocus.field === 'detail' || fieldFocus.field === 'references' ? 'verification' : 'overview';
    if (detailsLayout === 'tabs' && detailsTab !== half) {
      onDetailsTabChange(half);
      return;
    }
    setFieldFocus(null);
    const pane = detailsScrollRef.current;
    // Polarity shows only in the title colour, and a field left empty is gone, so the title stands in for both.
    const el = pane?.querySelector<HTMLElement>(`[data-field="${fieldFocus.field}"]`) ?? pane?.querySelector<HTMLElement>('[data-field="title"]');
    if (!el) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    // The picked button may be gone with the events tab, so focus follows to the field.
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
    el.focus({ preventScroll: true });
    el.classList.remove('is-field-flash');
    void el.offsetWidth; // restart the animation on a repeated pick
    el.classList.add('is-field-flash');
    el.addEventListener('animationend', () => el.classList.remove('is-field-flash'), { once: true });
  }, [fieldFocus, node?.id, activeTab, detailsLayout, detailsTab, onDetailsTabChange]);
  const CollapseIcon = DOCK_CLOSE_ICON[dock];
  const panelWidthEstimate = dock === 'top' || dock === 'bottom' ? Number.POSITIVE_INFINITY : dock === 'right' ? width : floatRect.width;
  const overviewWideFallback = !compact && panelWidthEstimate >= OVERVIEW_SPLIT_MIN_WIDTH;
  const panelWideForOverview = useMinWidth(asideEl, OVERVIEW_SPLIT_MIN_WIDTH, overviewWideFallback);
  const overviewSplitActive = !compact && overviewSplitOpen && panelWideForOverview && Boolean(node);
  const detailsWideFallback =
    panelWidthEstimate === Number.POSITIVE_INFINITY
      ? true
      : (overviewSplitActive ? panelWidthEstimate * (1 - overviewSplit) : panelWidthEstimate) >= DETAILS_SPLIT_MIN_WIDTH;
  const detailsWide = useMinWidth(detailsPaneEl, DETAILS_SPLIT_MIN_WIDTH, detailsWideFallback);
  const showOverview = !node || overviewSplitActive;
  const overviewSplitLabel = !panelWideForOverview ? t.layout.overviewSplitTooNarrow : t.layout.overviewSplit;

  return (
    <aside
      ref={setAsideNode}
      id="side-panel"
      className={`side-panel dock-${dock}${poppedOut ? ' is-popout' : ''}${eventsSplitActive ? ' is-events-split' : ''}`}
      aria-label={t.inspector.panel}
      hidden={!open}
      style={
        {
          '--right-panel-width': `${width}px`,
          '--panel-height': `${height}px`,
          '--overview-split': `${overviewSplit * 100}%`,
          '--details-split': `${detailsSplit * 100}%`,
          ...(floating
            ? { left: floatRect.x, top: floatRect.y, width: floatRect.width, height: floatRect.height }
            : {}),
        } as CSSProperties
      }
    >
      {dock === 'right' && !poppedOut && <PanelResizeHandle width={width} onResize={onResize} onReset={onResetWidth} />}
      {(dock === 'top' || dock === 'bottom') && !poppedOut && (
        <PanelResizeHandle side={dock} width={height} onResize={onResizeHeight} onReset={onResetHeight} />
      )}
      {floating &&
        FLOAT_EDGES.map((edge) => (
          <div key={edge} className={`float-resize-handle edge-${edge}`} aria-hidden="true" {...resizeProps(edge)} />
        ))}
      {draftBar}
      <div className={`panel-tabs-row ${floating ? 'is-draggable' : ''}`} {...(floating ? moveProps : {})}>
        {tabs.length > 1 ? (
          <div className="panel-tabs" role="tablist" aria-label={t.panel.tabs}>
            {tabs.map((which, index) => (
              <button
                key={which}
                type="button"
                role="tab"
                id={tabId(which)}
                aria-selected={activeTab === which}
                aria-controls={panelId(which)}
                tabIndex={activeTab === which ? 0 : -1}
                className={`panel-tab ${activeTab === which ? 'is-active' : ''}`}
                onClick={() => onTabChange(which)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    const step = e.key === 'ArrowRight' ? 1 : -1;
                    const next = tabs[(index + step + tabs.length) % tabs.length]!;
                    onTabChange(next);
                    e.currentTarget.ownerDocument.getElementById(tabId(next))?.focus();
                  }
                }}
                title={which === 'events' && stream && stream.ignored > 0 ? t.stream.ignoredTitle(stream.ignored) : undefined}
              >
                {tabLabel(which)}
                {which === 'presets' && activeTab !== 'presets' && draftDirty ? (
                  <span className="panel-tab-dot" role="img" aria-label={t.presets.unsavedDraft} title={t.presets.unsavedDraft} />
                ) : (
                  which === 'presets' &&
                  (presets?.state.suggestions.length ?? 0) > 0 && (
                    <span className="panel-tab-dot is-suggestion" role="img" aria-label={t.presets.suggestionsWaiting} title={t.presets.suggestionsWaiting} />
                  )
                )}
              </button>
            ))}
          </div>
        ) : (
          <div className="panel-tabs-spacer" title={floating ? t.layout.moveFloatingPanel : undefined} />
        )}
        <ViewMenu>
          {(close) => (
            <>
              {activeTab === 'details' && node && (
                <div role="group" aria-label={t.layout.viewMenu.layout}>
                  <div className="panel-dock-heading">{t.layout.viewMenu.layout}</div>
                  {DETAILS_LAYOUTS.filter((which) => !(compact && which === 'split')).map((which) => {
                    const active = ((compact || !detailsWide) && detailsLayout === 'split' ? 'single' : detailsLayout) === which;
                    const Icon = DETAILS_LAYOUT_ICON[which];
                    const tooNarrow = which === 'split' && !detailsWide;
                    return (
                      <button key={which} type="button" role="menuitemradio" aria-checked={active} className={`panel-dock-item ${active ? 'is-active' : ''}`} disabled={tooNarrow} title={tooNarrow ? t.layout.detailsLayoutTooNarrow : t.layout.detailsLayouts[which]} onClick={() => { close(); onDetailsLayoutChange(which); }}>
                        <Icon strokeWidth={2} />
                        {t.layout.viewMenu.layouts[which]}
                      </button>
                    );
                  })}
                </div>
              )}
              {activeTab === 'details' && !compact && (onOverviewSplitOpenChange || (node && stream)) && (
                <div role="group" aria-label={t.layout.viewMenu.show}>
                  <div className="panel-dock-heading">{t.layout.viewMenu.show}</div>
                  {onOverviewSplitOpenChange && (
                    <button type="button" role="menuitemcheckbox" aria-checked={overviewSplitOpen} className={`panel-dock-item ${overviewSplitOpen ? 'is-active' : ''}`} disabled={!panelWideForOverview} title={overviewSplitLabel} onClick={() => { close(); onOverviewSplitOpenChange(!overviewSplitOpen); }}>
                      <LayoutList strokeWidth={2} />
                      {t.layout.viewMenu.overview}
                    </button>
                  )}
                  {node && stream && (
                    <button type="button" role="menuitemcheckbox" aria-checked={eventsSplitOpen} className={`panel-dock-item ${eventsSplitOpen ? 'is-active' : ''}`} disabled={!eventsSplitTall} title={eventsSplitLabel} onClick={() => { close(); setEventsSplitOpen(!eventsSplitOpen); saveEventsSplitOpen(!eventsSplitOpen); }}>
                      <Rows2 strokeWidth={2} />
                      {t.layout.viewMenu.events}
                    </button>
                  )}
                </div>
              )}
              {(!poppedOut || popout) && (
                <div role="group" aria-label={t.layout.viewMenu.position}>
                  <div className="panel-dock-heading">{t.layout.viewMenu.position}</div>
                  {!poppedOut &&
                    PANEL_DOCKS.map((which) => {
                      const Icon = DOCK_ICON[which];
                      return (
                        <button key={which} type="button" role="menuitemradio" aria-checked={dock === which} className={`panel-dock-item ${dock === which ? 'is-active' : ''}`} title={t.layout.dock[which]} onClick={() => { close(); onDockChange(which); }}>
                          <Icon strokeWidth={2} />
                          {t.layout.viewMenu.dock[which]}
                        </button>
                      );
                    })}
                  {popout && (
                    <button type="button" role="menuitemcheckbox" aria-checked={poppedOut} className={`panel-dock-item ${poppedOut ? 'is-active' : ''}`} title={poppedOut ? t.layout.popIn : t.layout.popOut} onClick={() => { close(); popout.onToggle(); }}>
                      <ExternalLink strokeWidth={2} />
                      {t.layout.viewMenu.window}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </ViewMenu>
        {/* In its own window the window's close button closes the panel, and the toggle above brings it back. */}
        {!poppedOut && (
          <button
            type="button"
            className="panel-collapse-btn"
            aria-label={t.layout.closeRightPanel}
            title={t.layout.closeRightPanel}
            aria-controls="side-panel"
            aria-expanded={open}
            onClick={onCollapse}
          >
            <CollapseIcon strokeWidth={2} />
          </button>
        )}
      </div>

      {activeTab === 'presets' && presets ? (
        <div className="panel-body panel-body-presets" role="tabpanel" id={panelId('presets')} aria-labelledby={tabId('presets')}>
          <PresetsPanel {...presets} draft={presetDraft} onDraftChange={setPresetDraft} />
        </div>
      ) : activeTab === 'screen' && agentScreen && open ? (
        <div className="panel-body panel-body-screen" role="tabpanel" id={panelId('screen')} aria-labelledby={tabId('screen')}>
          <AgentScreenPanel key={`${agentScreen.projectId}/${agentScreen.investigationId}`} {...agentScreen} />
        </div>
      ) : activeTab === 'memos' ? (
        <div key={scopeKey} className="panel-body inspector" role="tabpanel" id={panelId('memos')} aria-labelledby={tabId('memos')}>
          <MemoInbox
            memos={pendingMemos}
            formatTime={formatTime}
            {...(onAddMemo ? { onAdd: onAddMemo } : {})}
            {...(onWithdrawMemo ? { onWithdraw: onWithdrawMemo } : {})}
            onMention={(action) => recordUiUse(copyScope, 'memo-mention', action)}
          />
          <MemoArchive memos={archivedMemos} formatTime={formatTime} />
          <PastRequestList
            records={pastRequests(requests)}
            visibleIds={visibleIds}
            {...(onRestoreHuman ? { onRestore: onRestoreHuman } : {})}
            {...(onKeepProxy ? { onKeepProxy } : {})}
            {...(onOverturnProxy ? { onOverturnProxy } : {})}
            isOpen={(id) => graph.nodes[id]?.awaitingHuman !== undefined}
          />
        </div>
      ) : activeTab === 'events' && stream ? (
        <div
          key={scopeKey}
          className="panel-body panel-body-events"
          role="tabpanel"
          id={panelId('events')}
          aria-labelledby={tabId('events')}
          onClickCapture={(e) => recordCauseUse(copyScope, e.target)}
        >
          <EventLog
            events={stream.events}
            received={stream.received}
            ignored={stream.ignored}
            version={stream.version}
            lastSeq={stream.lastSeq}
            before={stream.before}
            selectedId={selectedId}
            onSelectNode={jumpTo}
            onSelectField={selectField}
          />
        </div>
      ) : (
        <div
          key={scopeKey}
          ref={inspectorRef}
          className={`panel-body inspector${overviewSplitActive ? ' is-overview-split' : ''}`}
          onClickCapture={(e) => {
            if ((e.target as Element).closest('.agent-answer .awaiting-by [data-node-id]')) recordUiUse(copyScope, 'answer-focus', 'use');
          }}
          {...(tabs.length > 1 ? { role: 'tabpanel', id: panelId('details'), 'aria-labelledby': tabId('details') } : {})}
        >
          {/* In wide panels with overview-split enabled, the overview stays visible beside the selected node details. */}
          {showOverview && (
            <div className="inspector-overview-pane">
              {investigationTitle && <OverviewHeader title={investigationTitle} projectName={projectName} projectAction={projectAction} action={overviewAction} />}
              <KeyTakeaways kind="conclusion" nodes={listConclusions(graph)} visibleIds={visibleIds} selectedId={selectedId} />
              <Objectives
                nodes={listObjectives(graph)}
                visibleIds={visibleIds}
                selectedId={selectedId}
                {...(onAddObjective ? { onAdd: (draft: ObjectiveDraft) => onAddObjective(draft, t.agentRequest.objectiveAddedAsk) } : {})}
              />
              <StatsStrip stats={stats} />
              <AwaitingHumanList
                nodes={listAwaitingHumanNodes(graph)}
                visibleIds={visibleIds}
                selectedId={selectedId}
                {...(onRespondHuman ? { onRespond: onRespondHuman } : {})}
                {...(onResolveHuman ? { onDismiss: onResolveHuman } : {})}
              />
              <AnswersToSettle
                graph={graph}
                visibleIds={visibleIds}
                selectedId={selectedId}
                scope={copyScope}
                {...(onSettleRequest ? { onSettle: onSettleRequest } : {})}
                {...(onSendBackRequest ? { onSendBack: onSendBackRequest } : {})}
              />
              <AwaitingHumanList nodes={listAnsweredNodes(graph)} memos={pendingMemos} visibleIds={visibleIds} selectedId={selectedId} answered />
              <NeedsReview nodes={listStaleNodes(graph)} visibleIds={visibleIds} selectedId={selectedId} />
              <KeyTakeaways kind="next_action" nodes={listNextActions(graph)} visibleIds={visibleIds} selectedId={selectedId} />
              <KeyHypotheses graph={graph} visibleIds={visibleIds} selectedId={selectedId} />
              <Symptoms nodes={listSymptoms(graph)} visibleIds={visibleIds} selectedId={selectedId} />
              <RelatedInvestigations mentions={crossMentions} />
              <CitedLinks graph={graph} visibleIds={visibleIds} seen={linkSeen} />
              {!node && <EmptyState />}
            </div>
          )}
          {node && (
            <div ref={setDetailsPaneEl} className="inspector-details-pane">
              {overviewSplitActive && onOverviewSplitChange && onResetOverviewSplit && (
                <OverviewSplitHandle split={overviewSplit} onResize={onOverviewSplitChange} onReset={onResetOverviewSplit} />
              )}
              <div ref={detailsScrollRef} className="inspector-details-scroll">
                <NodeDetails
                  key={node.id}
                  graph={graph}
                  copyScope={copyScope}
                  node={node}
                  sinceChanges={sinceChanges}
                  rationaleAgent={agentScreen}
                  hidden={!visibleIds.has(node.id)}
                  onSelect={onSelect}
                  layout={detailsLayout}
                  tab={detailsTab}
                  onTabChange={onDetailsTabChange}
                  splitHandle={<DetailsSplitHandle split={detailsSplit} onResize={onDetailsSplitChange} onReset={onResetDetailsSplit} />}
                  {...(onRenameNode ? { onRename: onRenameNode } : {})}
                  {...(onResolveHuman ? { onResolveHuman } : {})}
                  {...(onDiscardResponse ? { onDiscardResponse } : {})}
                  {...(onRestoreHuman ? { onRestoreHuman } : {})}
                  {...(onKeepProxy ? { onKeepProxy } : {})}
                  {...(onOverturnProxy ? { onOverturnProxy } : {})}
                  {...(onFlagGateMiss ? { onFlagGateMiss } : {})}
                  {...(onRespondHuman ? { onRespondHuman } : {})}
                  {...(onUpdateObjective
                    ? { onUpdateObjective: (id: string, patch: Partial<ObjectiveDraft>) => onUpdateObjective(id, patch, t.agentRequest.objectiveChangedAsk) }
                    : {})}
                  {...(onRequestAgent ? { onRequestAgent } : {})}
                  {...(onResolveAgent ? { onResolveAgent } : {})}
                  {...(onSettleRequest ? { onSettleRequest } : {})}
                  {...(onSendBackRequest ? { onSendBackRequest } : {})}
                  pastRequests={pastRequests(requests, node.id)}
                  stream={stream}
                  onSelectField={selectField}
                  linkSeen={linkSeen}
                  mentionedBy={crossMentions?.mentionedBy.filter((m) => m.toNodeId === node.id).map((m) => m.from) ?? []}
                />
              </div>
            </div>
          )}
        </div>
      )}
      {eventsSplitActive && stream && (
        <div
          key={scopeKey}
          className="panel-body panel-body-events panel-events-split"
          onClickCapture={(e) => {
            if (isEventUse(e.target)) recordUiUse(copyScope, 'events-split', 'use');
            recordCauseUse(copyScope, e.target);
          }}
        >
          <EventLog
            events={stream.events}
            received={stream.received}
            ignored={stream.ignored}
            version={stream.version}
            lastSeq={stream.lastSeq}
            before={stream.before}
            selectedId={selectedId}
            onSelectNode={jumpTo}
            onSelectField={selectField}
          />
        </div>
      )}
    </aside>
  );
}

const DETAILS_LAYOUT_ICON = { single: RectangleVertical, split: Columns2, tabs: PanelsTopLeft } as const;

/** Whether `el` is at least `minWidth` px wide; matches the container queries in inspector.css. */
function useMinWidth(el: HTMLElement | null, minWidth: number, fallback: boolean): boolean {
  const [measured, setMeasured] = useState<boolean | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') {
      setMeasured(null);
      return;
    }
    const update = (w: number) => setMeasured(w >= minWidth);
    update(el.clientWidth);
    // An observer only reports elements of its own window's document.
    const Observer = el.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
    const observer = new Observer(([entry]) => update(entry?.contentRect.width ?? 0));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, minWidth]);
  return measured ?? fallback;
}

const DOCK_ICON = { right: PanelRight, bottom: PanelBottom, top: PanelTop, float: AppWindow } as const;

/** One button that opens every display option of the panel, so the tab strip keeps its room for the tabs. */
function ViewMenu({ children }: { children: (close: () => void) => ReactNode }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const menuId = useId();
  const close = () => {
    menuRef.current?.hidePopover();
    triggerRef.current?.focus();
  };
  return (
    <div className="panel-dock-menu">
      <button
        ref={triggerRef}
        type="button"
        className={`panel-dock-btn ${open ? 'is-active' : ''}`}
        aria-label={t.layout.viewOptions}
        title={t.layout.viewOptions}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onPointerDown={() => {
          wasOpen.current = menuRef.current?.matches(':popover-open') ?? false;
        }}
        onClick={(e) => {
          const menu = menuRef.current;
          if (!menu || wasOpen.current) {
            wasOpen.current = false;
            return;
          }
          const r = e.currentTarget.getBoundingClientRect();
          openMenuAt(menu, r.left, r.bottom + 4);
          // Right-aligned under the button, as the panel sits at the right.
          menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
        }}
      >
        <SlidersHorizontal strokeWidth={2} />
      </button>
      {/* A top-layer popover, so the floating panel's clipping never cuts it and Escape or a click outside closes it. */}
      <div
        ref={menuRef}
        id={menuId}
        className="ws-inv-menu panel-dock-popover"
        role="menu"
        aria-label={t.layout.viewOptions}
        popover="auto"
        onToggle={(e) => setOpen(e.newState === 'open')}
      >
        {children(close)}
      </div>
    </div>
  );
}

const DOCK_CLOSE_ICON = { right: PanelRightClose, bottom: PanelBottomClose, top: PanelTopClose, float: X } as const;

/**
 * Moving and resizing the floating panel. Dragging the header row (outside its buttons) moves it within
 * the canvas area; dragging a handle on any edge or corner resizes it. The rect is saved on release.
 */
function useFloatingPanel(rect: FloatRect, onChange: (rect: FloatRect, commit: boolean) => void) {
  const asideRef = useRef<HTMLElement>(null);
  const latest = useRef({ rect, onChange });
  latest.current = { rect, onChange };
  // `edge` is null while moving.
  const drag = useRef<{ pointerId: number; edge: FloatEdge | null; sx: number; sy: number; start: FloatRect; last: FloatRect } | null>(
    null,
  );

  const begin = (e: PointerEvent<HTMLElement>, edge: FloatEdge | null) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const start = latest.current.rect;
    drag.current = { pointerId: e.pointerId, edge, sx: e.clientX, sy: e.clientY, start, last: start };
    const { body } = e.currentTarget.ownerDocument;
    if (edge) body.dataset.floatResize = edge;
    else body.classList.add('is-moving-panel');
  };

  const move = (e: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    const dx = e.clientX - current.sx;
    const dy = e.clientY - current.sy;
    const { start, edge } = current;
    const next = edge ? resizeFloatRect(start, edge, dx, dy) : { ...start, x: start.x + dx, y: start.y + dy };
    const area = asideRef.current?.parentElement;
    current.last = clampFloatRect(next, area?.clientWidth, area?.clientHeight);
    latest.current.onChange(current.last, false);
  };

  const end = (e: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== e.pointerId) return;
    drag.current = null;
    const { body } = e.currentTarget.ownerDocument;
    body.classList.remove('is-moving-panel');
    delete body.dataset.floatResize;
    latest.current.onChange(current.last, true);
  };

  const moveProps = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || (e.target as Element).closest('button, [popover]')) return;
      begin(e, null);
    },
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
  };

  const resizeProps = (edge: FloatEdge) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      begin(e, edge);
    },
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
  });

  return { asideRef, moveProps, resizeProps };
}

function KeyHypotheses({
  graph,
  visibleIds,
  selectedId,
}: {
  graph: HypothesisGraph;
  visibleIds: ReadonlySet<string>;
  selectedId?: string | null;
}) {
  const { t } = useI18n();
  const ranked = rankKeyHypotheses(graph, visibleIds);
  return (
    <section className="key-hypotheses" aria-label={t.inspector.keyHypotheses}>
      <h3 className="panel-eyebrow">
        <Target className="icon-xs" />
        {t.inspector.keyHypotheses}
      </h3>
      {ranked.length === 0 ? (
        <p className="muted-note">{t.inspector.keyHypothesesEmpty}</p>
      ) : (
        <ol className="key-hypothesis-list">
          {ranked.map(({ node, evidence }) => (
            <li key={node.id}>
              <KeyHypothesisRow node={node} evidence={evidence} selected={selectedId === node.id} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** One ranked hypothesis: hover or focus previews it beside the panel, click jumps to it. */
function KeyHypothesisRow({ node, evidence, selected }: { node: HypothesisNode; evidence: EvidenceCounts; selected: boolean }) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(node.id, 'left');
  return (
    <>
      <button
        type="button"
        className={`key-hypothesis status-${node.status}${isRiskHypothesis(node) ? ' is-risk' : ''}${selected ? ' is-selected' : ''}`}
        aria-current={selected ? 'true' : undefined}
        onClick={() => {
          close();
          jumpTo(node.id);
        }}
        title={t.status[node.status]}
        {...triggerProps}
      >
        <span className="status-dot" aria-hidden />
        <span className={`node-ref-tag variant-inline kind-hypothesis status-${node.status}${isRiskHypothesis(node) ? ' is-risk' : ''}`}>
          {node.id}
        </span>
        <span className="key-hypothesis-title">{node.title}</span>
        <span
          className="key-hypothesis-evidence"
          title={t.evidence.evidenceCounts(evidence.supports, evidence.refutes)}
          aria-label={t.evidence.evidenceCounts(evidence.supports, evidence.refutes)}
        >
          {evidence.supports === 0 && evidence.refutes === 0 ? (
            <span className="is-none">—</span>
          ) : (
            <>
              {evidence.supports > 0 && <span className="relation-supports">+{evidence.supports}</span>}
              {evidence.refutes > 0 && <span className="relation-refutes">−{evidence.refutes}</span>}
            </>
          )}
        </span>
      </button>
      {popover}
    </>
  );
}

type TakeawayKind = 'conclusion' | 'next_action';

/** Class prefix per takeaway kind: `key-conclusion*` in emerald, `key-next-action*` in violet. */
const TAKEAWAY_CLASS: Record<TakeawayKind, string> = { conclusion: 'key-conclusion', next_action: 'key-next-action' };

/**
 * Where the investigation landed (conclusions) and what to do next (next
 * actions); each section appears above the key hypotheses once it has a node.
 */
function KeyTakeaways({
  kind,
  nodes,
  visibleIds,
  selectedId,
}: {
  kind: TakeawayKind;
  nodes: readonly (ConclusionNode | NextActionNode)[];
  visibleIds: ReadonlySet<string>;
  selectedId?: string | null;
}) {
  const { t } = useI18n();
  if (nodes.length === 0) return null;
  const Icon = KIND_META[kind].icon;
  const cls = TAKEAWAY_CLASS[kind];
  const title = kind === 'conclusion' ? t.inspector.conclusions : t.inspector.nextActions;
  return (
    <section className={`${cls}s`} aria-label={title}>
      <h3 className="panel-eyebrow">
        <Icon className="icon-xs" />
        {title}
      </h3>
      <ol className={`${cls}-list`}>
        {nodes.map((node) => (
          <li key={node.id}>
            <TakeawayRow node={node} cls={cls} hidden={!visibleIds.has(node.id)} selected={selectedId === node.id} />
          </li>
        ))}
      </ol>
    </section>
  );
}

/** One conclusion or next action: hover or focus previews it beside the panel, click jumps to it. */
function TakeawayRow({
  node,
  cls,
  hidden,
  selected,
}: {
  node: ConclusionNode | NextActionNode;
  cls: string;
  hidden: boolean;
  selected: boolean;
}) {
  const { jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(node.id, 'left');
  const negative = isNegativeConclusion(node);
  const actionStatus = node.kind === 'next_action' ? nextActionStatus(node) : null;
  return (
    <>
      <button
        type="button"
        className={`${cls}${negative ? ' polarity-negative' : ''}${actionStatus ? ` action-status-${actionStatus}` : ''}${hidden ? ' is-hidden' : ''}${selected ? ' is-selected' : ''}`}
        aria-current={selected ? 'true' : undefined}
        onClick={() => {
          close();
          jumpTo(node.id);
        }}
        {...triggerProps}
      >
        <span className={`${cls}-head`}>
          <span
            className={`node-ref-tag variant-inline kind-${node.kind}${negative ? ' polarity-negative' : ''}${actionStatus ? ` action-status-${actionStatus}` : ''}`}
          >
            {node.id}
          </span>
          <span className={`${cls}-title`}>{node.title}</span>
          {actionStatus && <ActionStatusBadge status={actionStatus} />}
        </span>
        {node.summary && <MarkdownSummary text={node.summary} variant="compact" className={`${cls}-summary`} />}
      </button>
      {popover}
    </>
  );
}

/** Project eyebrow and investigation title atop the overview. */
function OverviewHeader({
  title,
  projectName,
  projectAction,
  action,
}: {
  title: string;
  projectName: ReactNode | undefined;
  projectAction: ReactNode;
  action: ReactNode;
}) {
  return (
    <header className="overview-header">
      {projectName && (
        <div className="overview-project-row">
          <span className="overview-project">{projectName}</span>
          {projectAction}
        </div>
      )}
      <div className="overview-title-row">
        <h2 className="overview-title" title={title}>
          {title}
        </h2>
        {action}
      </div>
    </header>
  );
}

/**
 * One slim row of totals and the hypothesis status bar. The per-kind and
 * per-status counts stay folded under the breakdown toggle, since the filter
 * bar already shows them.
 */
function StatsStrip({ stats }: { stats: GraphStats }) {
  const { t } = useI18n();
  const total = NODE_KINDS.reduce((sum, k) => sum + stats.kinds[k], 0);
  const hypotheses = stats.kinds.hypothesis || 1;
  return (
    <section className="stats-overview" aria-label={t.inspector.overview}>
      <details className="stats-strip-details">
        <summary className="stats-strip">
          <span className="stats-strip-counts">
            <b>{total}</b> {t.inspector.nodes} · <b>{stats.edges}</b> {t.inspector.edges}
          </span>
          <span className="status-distribution" role="img" aria-label={t.inspector.distribution}>
            {HYPOTHESIS_STATUSES.map((s) =>
              stats.statuses[s] > 0 ? (
                <span
                  key={s}
                  className={`status-segment status-${s}`}
                  style={{ flexGrow: stats.statuses[s] / hypotheses }}
                  title={`${t.status[s]}: ${stats.statuses[s]}`}
                />
              ) : null,
            )}
          </span>
          <span className="stats-strip-toggle">
            {t.inspector.breakdown}
            <ChevronDown className="icon-xs" aria-hidden />
          </span>
        </summary>
        <div className="stats-breakdown">
          <ul className="stats-pills" aria-label={t.inspector.nodes}>
            {NODE_KINDS.map((k) => (
              <li key={k} className={`stats-pill kind-${k}`}>
                {t.kindPlural[k]}
                <span className="stats-pill-count">{stats.kinds[k]}</span>
              </li>
            ))}
          </ul>
          <ul className="stats-pills" aria-label={t.inspector.distribution}>
            {HYPOTHESIS_STATUSES.map((s) => (
              <li key={s} className={`stats-pill status-${s}`}>
                <span className="status-dot" aria-hidden />
                {t.status[s]}
                <span className="stats-pill-count">{stats.statuses[s]}</span>
              </li>
            ))}
          </ul>
        </div>
      </details>
    </section>
  );
}

/**
 * Nodes waiting on the user, at the very top of the overview with what each
 * one asks and, given `onRespond`, the form to answer it; with `answered`, the ones the user already answered, with the
 * answer, until the agent acts on them, followed by the user's pending `memos`.
 */
function AwaitingHumanList({
  nodes,
  memos = [],
  visibleIds,
  selectedId,
  answered = false,
  onRespond,
  onDismiss,
}: {
  nodes: readonly GraphNode[];
  memos?: readonly Memo[];
  visibleIds: ReadonlySet<string>;
  selectedId?: string | null;
  answered?: boolean;
  /** Puts the answer form in each row, so the user can answer without opening the node. */
  onRespond?: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  onDismiss?: (nodeId: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  if (nodes.length === 0 && memos.length === 0) return null;
  const title = answered ? t.awaitingHuman.answeredSectionTitle : t.awaitingHuman.sectionTitle;
  return (
    <section className={`needs-review ${answered ? 'answered-human' : 'awaiting-human'}`} aria-label={title}>
      <h3 className="panel-eyebrow">
        {answered ? <MessageSquareReply className="icon-xs" /> : <Hand className="icon-xs" />}
        {title}
        <span className="needs-review-count">{nodes.length + memos.length}</span>
      </h3>
      <ol className="needs-review-list">
        {memos.map((memo) => (
          <li key={memo.id} className="needs-review-row">
            <span className="node-ref-tag variant-inline">{memo.id}</span>
            <span className="needs-review-title">{t.memo.sectionTitle}</span>
            <MarkdownSummary text={memo.text} variant="compact" className="awaiting-ask" />
          </li>
        ))}
        {nodes.map((node) => {
          const selected = selectedId === node.id;
          return (
            <li
              key={node.id}
              className={`needs-review-row${visibleIds.has(node.id) ? '' : ' is-hidden'}${!answered && onRespond ? ' has-form' : ''}${selected ? ' is-selected' : ''}`}
            >
              <NodeRefTag id={node.id} placement="left" />
              <button
                type="button"
                id={`awaiting-title-${node.id}`}
                className="needs-review-title"
                title={node.title}
                aria-current={selected ? 'true' : undefined}
                onClick={() => jumpTo(node.id)}
              >
                {node.title}
              </button>
              <MarkdownSummary
                text={
                  !answered
                    ? node.awaitingHuman!.ask
                    : node.awaitingHuman?.response
                      ? answerGist(node.awaitingHuman.response, t)
                      : node.awaitingAgent!.ask
                }
                // A question answered right here is read in full, lists and all; other rows keep a one-line gist.
                variant={!answered && onRespond ? 'block' : 'compact'}
                className="awaiting-ask"
              />
              {!answered && onRespond && (
                <AwaitingHumanForm
                  key={node.awaitingHuman!.requestedAt}
                  ask={node.awaitingHuman!.ask}
                  options={node.awaitingHuman!.options}
                  multiSelect={node.awaitingHuman!.multiSelect}
                  nodeId={node.id}
                  onRespond={(answer, draft) => onRespond(node.id, answer, draft)}
                  {...(onDismiss ? { onDismiss: () => onDismiss(node.id) } : {})}
                  labelledBy={`awaiting-title-${node.id}`}
                  compact
                />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Answers to the user's questions, each with its question, evidence and the buttons to settle it or send it back. */
export function AnswersToSettle({
  graph,
  visibleIds,
  selectedId,
  scope = null,
  onSettle,
  onSendBack,
}: {
  graph: HypothesisGraph;
  visibleIds: ReadonlySet<string>;
  selectedId?: string | null;
  scope?: { projectId: string; investigationId: string } | null;
  onSettle?: (nodeId: string, answeredAt: string) => Promise<boolean>;
  onSendBack?: (nodeId: string, answeredAt: string, reason: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  const nodes = listAnsweredQuestions(graph);
  if (nodes.length === 0) return null;
  return (
    <section className="needs-review awaiting-human answers-to-settle" aria-label={t.agentRequest.settleSectionTitle}>
      <h3 className="panel-eyebrow">
        <MessageSquareCheck className="icon-xs" />
        {t.agentRequest.settleSectionTitle}
        <span className="needs-review-count">{nodes.length}</span>
      </h3>
      <ol
        className="needs-review-list"
        onClickCapture={(e) => {
          if ((e.target as Element).closest('.needs-review-row > .node-ref-tag, .needs-review-title')) recordUiUse(scope, 'answer-focus', 'open');
        }}
      >
        {nodes.map((node) => {
          const selected = selectedId === node.id;
          return (
            <li key={node.id} className={`needs-review-row has-form${visibleIds.has(node.id) ? '' : ' is-hidden'}${selected ? ' is-selected' : ''}`}>
              <NodeRefTag id={node.id} placement="left" />
              <button type="button" className="needs-review-title" title={node.title} aria-current={selected ? 'true' : undefined} onClick={() => jumpTo(node.id)}>
                {node.title}
              </button>
              <AgentRequestBanner
                key={node.awaitingAgent!.answer!.answeredAt}
                nodeId={node.id}
                nodes={graph.nodes}
                awaiting={node.awaitingAgent!}
                formatTime={formatTime}
                {...(onSettle ? { onSettle: (answeredAt: string) => onSettle(node.id, answeredAt) } : {})}
                {...(onSendBack ? { onSendBack: (answeredAt: string, reason: string) => onSendBack(node.id, answeredAt, reason) } : {})}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The investigation's closed requests in the overview, so answers stay visible after the agent clears them. */
/** Each node's newest question to the human, from records listed newest first: only that one can be restored. */
function latestHumanRequests(records: readonly RequestRecord[]): ReadonlySet<RequestRecord> {
  const seen = new Set<string>();
  return new Set(records.filter((r) => r.turn === 'human' && !seen.has(r.nodeId) && seen.add(r.nodeId)));
}

function PastRequestList({
  records,
  visibleIds,
  onRestore,
  onKeepProxy,
  onOverturnProxy,
  isOpen,
}: {
  records: readonly RequestRecord[];
  visibleIds: ReadonlySet<string>;
  onRestore?: (nodeId: string) => Promise<boolean>;
  onKeepProxy?: (nodeId: string) => Promise<boolean>;
  onOverturnProxy?: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  /** Whether the node asks something again, so its dismissed question cannot come back. */
  isOpen: (nodeId: string) => boolean;
}) {
  const { t } = useI18n();
  if (records.length === 0) return null;
  const latest = latestHumanRequests(records);
  return (
    <section className="needs-review past-requests" aria-label={t.requestHistory.title}>
      <h3 className="panel-eyebrow">
        <History className="icon-xs" />
        {t.requestHistory.title}
        <span className="needs-review-count">{records.length}</span>
      </h3>
      <ol className="past-request-list">
        {records.map((record) => (
          <PastRequestRow
            key={`${record.nodeId} ${record.turn} ${record.requestedAt}`}
            record={record}
            hidden={!visibleIds.has(record.nodeId)}
            showNode
            {...(onRestore && latest.has(record) && !isOpen(record.nodeId) ? { onRestore: () => onRestore(record.nodeId) } : {})}
            {...(latest.has(record) && !isOpen(record.nodeId) ? proxyReview(record.nodeId, onKeepProxy, onOverturnProxy) : {})}
          />
        ))}
      </ol>
    </section>
  );
}

function PastRequestRow({
  record,
  showNode = false,
  hidden = false,
  onRestore,
  onKeep,
  onOverturn,
}: {
  record: RequestRecord;
  showNode?: boolean;
  hidden?: boolean;
  /** Offered on a dismissed question; the server refuses it when the node has a newer one. */
  onRestore?: () => Promise<boolean>;
  /** Offered on a proxy answer, under the same condition. */
  onKeep?: () => Promise<boolean>;
  onOverturn?: (answer: HumanAnswer, draft: boolean) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const actorName = useActorName();
  const [busy, setBusy] = useState(false);
  const [overturning, setOverturning] = useState(false);
  const { response } = record;
  const dismissed = isDismissed(record);
  return (
    <li className={`past-request turn-${record.turn}${hidden ? ' is-hidden' : ''}`}>
      <div className="past-request-head">
        {showNode && <NodeRefTag id={record.nodeId} placement="left" />}
        <time className="past-request-turn" dateTime={record.requestedAt} title={formatTime(record.requestedAt)}>
          {t.requestHistory.turn[record.turn]}
        </time>
        {record.replaced && <span className="past-request-tag">{t.requestHistory.replaced}</span>}
        {response?.draft && <span className="past-request-tag">{t.awaitingHuman.draftBadge}</span>}
      </div>
      <MarkdownSummary text={record.ask} variant="compact" className="past-request-ask" />
      {record.turn === 'human' && (
        dismissed ? (
          <div className="past-request-answer is-dismissed" title={t.requestHistory.dismissedHint}>
            <BellOff className="icon-xs" aria-hidden />
            {t.requestHistory.dismissed}
            <span className="visually-hidden">{t.requestHistory.dismissedHint}</span>
          </div>
        ) : (
          <div className={`past-request-answer${response ? ` outcome-${response.outcome}` : ' is-unanswered'}${response?.proxy ? (response.proxy.kept ? ' is-proxy is-kept' : ' is-proxy') : ''}`}>
            {response ? answerGist(response, t) : t.requestHistory.unanswered}
            {response && <ProxyNote response={response} />}
            {response?.proxy && !overturning && (onKeep || onOverturn) && (
              <ProxyActions
                kept={response.proxy.kept !== undefined}
                busy={busy}
                {...(onKeep ? { onKeep: () => { setBusy(true); void onKeep().finally(() => setBusy(false)); } } : {})}
                {...(onOverturn ? { onOverturn: () => setOverturning(true) } : {})}
              />
            )}
          </div>
        )
      )}
      {record.answers?.map((answer) => (
        <div className="past-request-result" key={answer.answeredAt}>
          {answer === record.answers?.at(-1) && (record.sentBack || record.settled) && (
            <strong>{record.sentBack ? t.events.update.answer_sent_back : t.events.update.answer_settled}</strong>
          )}
          <MarkdownSummary text={answer.summary} placement="left" />
          <div className="memo-targets">
            {answer.nodeIds.map(id => <NodeRefTag key={id} id={id} placement="left" />)}
          </div>
        </div>
      ))}
      {record.result && (
        <div className="past-request-result">
          {record.result.nodeIds.length > 0 && (
            <div className="memo-targets">
              <span className="memo-note">{t.requestHistory.result}</span>
              {record.result.nodeIds.map((id) => (
                <NodeRefTag key={id} id={id} placement="left" />
              ))}
            </div>
          )}
          {record.result.note && <p className="memo-note">{t.memo.archivedNote(record.result.note)}</p>}
        </div>
      )}
      {lacksResult(record) && <p className="memo-note past-request-result">{t.requestHistory.noResult}</p>}
      {response?.proxy && overturning && onOverturn && (
        <AwaitingHumanForm
          ask={record.ask}
          options={record.options}
          multiSelect={record.multiSelect}
          compact
          onCancel={() => setOverturning(false)}
          onRespond={async (answer, draft) => {
            const ok = await onOverturn(answer, draft);
            if (ok) setOverturning(false);
            return ok;
          }}
        />
      )}
      <div className="past-request-foot">
        {record.requestedBy && <span className="awaiting-by">{t.awaitingHuman.requestedBy(actorName(record.requestedBy))}</span>}
        <span className="dag-node-spacer" />
        <span className="awaiting-by">{t.requestHistory.ended(formatTime(record.endedAt!))}</span>
        {dismissed && onRestore && (
          <button
            type="button"
            className="awaiting-secondary is-quiet"
            title={t.requestHistory.restoreHint}
            disabled={busy}
            aria-busy={busy}
            onClick={() => {
              setBusy(true);
              void onRestore().finally(() => setBusy(false));
            }}
          >
            <RotateCcw className="icon-xs" aria-hidden />
            {t.requestHistory.restore}
          </button>
        )}
      </div>
    </li>
  );
}

/** Keep and overturn handlers for the proxy answer on `nodeId`, as `PastRequestRow` takes them. */
function proxyReview(
  nodeId: string,
  onKeepProxy: ((nodeId: string) => Promise<boolean>) | undefined,
  onOverturnProxy: ((nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>) | undefined,
): { onKeep?: () => Promise<boolean>; onOverturn?: (answer: HumanAnswer, draft: boolean) => Promise<boolean> } {
  return {
    ...(onKeepProxy ? { onKeep: () => onKeepProxy(nodeId) } : {}),
    ...(onOverturnProxy ? { onOverturn: (answer: HumanAnswer, draft: boolean) => onOverturnProxy(nodeId, answer, draft) } : {}),
  };
}

/**
 * Under an answer: who gave it in the user's place, why and on which nodes;
 * or, under the user's own answer, the proxy answer it replaced.
 */
function ProxyNote({ response }: { response: HumanResponse }) {
  const { t } = useI18n();
  const actorName = useActorName();
  const { proxy, overturns } = response;
  if (proxy) {
    const label = t.proxyAnswer.label(response.respondedBy ? actorName(response.respondedBy) : '?');
    return (
      <div className="proxy-note">
        <span title={label}>
          <Bot className="icon-xs" aria-hidden />
          <span className="visually-hidden">{label}</span>
        </span>
        {proxy.kept && (
          <span className="is-kept" title={t.proxyAnswer.kept}>
            <Check className="icon-xs" aria-hidden />
            <span className="visually-hidden">{t.proxyAnswer.kept}</span>
          </span>
        )}
        <span className="proxy-note-reason">{proxy.reason}</span>
        <span className="proxy-note-basis">
          <span className="visually-hidden">{t.proxyAnswer.basis}</span>
          {proxy.basis.map((id) => (
            <NodeRefTag key={id} id={id} placement="left" />
          ))}
        </span>
      </div>
    );
  }
  if (!overturns) return null;
  return (
    <div className="proxy-note">
      <Undo2 className="icon-xs" aria-hidden />
      <span className="proxy-note-reason">{t.proxyAnswer.overturned((pickedOptions(overturns).join(', ') || overturns.text) ?? t.awaitingHuman.outcome[overturns.outcome])}</span>
    </div>
  );
}

/** The user's two choices on a proxy answer; keeping is offered once. */
function ProxyActions({ kept, busy, onKeep, onOverturn }: { kept: boolean; busy: boolean; onKeep?: () => void; onOverturn?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="proxy-actions">
      {onKeep && !kept && (
        <button type="button" className="awaiting-secondary" title={t.proxyAnswer.keepHint} disabled={busy} aria-busy={busy} onClick={onKeep}>
          <Check className="icon-xs" aria-hidden />
          {t.proxyAnswer.keep}
        </button>
      )}
      {onOverturn && (
        <button type="button" className="awaiting-secondary" title={t.proxyAnswer.overturnHint} disabled={busy} onClick={onOverturn}>
          <Undo2 className="icon-xs" aria-hidden />
          {t.proxyAnswer.overturn}
        </button>
      )}
    </div>
  );
}

/**
 * The PR gate's decision for the work on this node: which checks the agent
 * reported for which commit, what was missing when it stopped, and what the
 * user later found it had let through.
 */
function PrGateBanner({ gate, onFlagMiss }: { gate: PrGateRecord; onFlagMiss?: (text: string) => Promise<boolean> }) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const passed = gate.decision === 'pass';
  const Icon = passed ? ShieldCheck : ShieldAlert;
  return (
    <div className={`pr-gate-banner is-${gate.decision}`} role="status">
      <div className="stale-banner-head">
        <Icon className="icon-xs" strokeWidth={2.5} aria-hidden />
        <span className="stale-banner-title">{passed ? t.prGate.passed : t.prGate.stopped}</span>
        <code className="pr-gate-commit" title={gate.commit}>
          {gate.commit.slice(0, 7)}
        </code>
        <span className="dag-node-spacer" />
        <time className="inspector-time" dateTime={gate.at}>
          {formatTime(gate.at)}
        </time>
      </div>
      <ul className="pr-gate-claims" aria-label={t.prGate.checks}>
        {gate.claims.map((claim) => (
          <li key={claim.check} className={`pr-gate-claim is-${claim.result}`} title={claim.result === 'na' ? [t.prGate.notApplicableHint, claim.reason, ...(claim.files ?? [])].filter(Boolean).join('\n') : undefined}>
            <code>{claim.check}</code>
            {claim.result === 'na' ? <span className="pr-gate-na">{t.prGate.notApplicable}</span> : claim.evidence && <NodeRefTag id={claim.evidence} placement="left" />}
          </li>
        ))}
      </ul>
      {gate.missing && (
        <ul className="pr-gate-missing" aria-label={t.prGate.missing}>
          {gate.missing.map((line) => (
            <li key={line}>
              <ShieldAlert className="icon-xs" aria-hidden />
              {line}
            </li>
          ))}
        </ul>
      )}
      {gate.misses?.map((miss) => (
        <div key={miss.at} className="pr-gate-miss">
          <ShieldAlert className="icon-xs" aria-hidden />
          <span className="visually-hidden">{t.prGate.miss}</span>
          <span className="pr-gate-miss-text">{miss.text}</span>
        </div>
      ))}
      {passed &&
        onFlagMiss &&
        (open ? (
          <form
            className="pr-gate-flag"
            onSubmit={(event) => {
              event.preventDefault();
              if (!text.trim() || busy) return;
              setBusy(true);
              void onFlagMiss(text)
                .then((ok) => {
                  if (ok) {
                    setText('');
                    setOpen(false);
                  }
                })
                .finally(() => setBusy(false));
            }}
          >
            <textarea value={text} onChange={(event) => setText(event.target.value)} rows={2} placeholder={t.prGate.flagPlaceholder} aria-label={t.prGate.flagPlaceholder} autoFocus />
            <div className="proxy-actions">
              <button type="button" className="awaiting-secondary" disabled={busy} onClick={() => setOpen(false)}>
                {t.prGate.cancel}
              </button>
              <button type="submit" className="awaiting-secondary" disabled={busy || !text.trim()} aria-busy={busy}>
                <ShieldAlert className="icon-xs" aria-hidden />
                {t.prGate.flag}
              </button>
            </div>
          </form>
        ) : (
          <div className="proxy-actions">
            <button type="button" className="awaiting-secondary" title={t.prGate.flagHint} onClick={() => setOpen(true)}>
              <ShieldAlert className="icon-xs" aria-hidden />
              {t.prGate.flag}
            </button>
          </div>
        ))}
    </div>
  );
}

/** Nodes awaiting re-verification after an upstream premise change, above the takeaways. */
function NeedsReview({
  nodes,
  visibleIds,
  selectedId,
}: {
  nodes: readonly GraphNode[];
  visibleIds: ReadonlySet<string>;
  selectedId?: string | null;
}) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  if (nodes.length === 0) return null;
  return (
    <section className="needs-review" aria-label={t.stale.sectionTitle}>
      <h3 className="panel-eyebrow">
        <RefreshCw className="icon-xs" />
        {t.stale.sectionTitle}
        <span className="needs-review-count">{nodes.length}</span>
      </h3>
      <ol className="needs-review-list">
        {nodes.map((node) => {
          const selected = selectedId === node.id;
          return (
            <li key={node.id} className={`needs-review-row${visibleIds.has(node.id) ? '' : ' is-hidden'}${selected ? ' is-selected' : ''}`}>
              <NodeRefTag id={node.id} placement="left" />
              <button
                type="button"
                className="needs-review-title"
                title={node.title}
                aria-current={selected ? 'true' : undefined}
                onClick={() => jumpTo(node.id)}
              >
                {node.title}
              </button>
              {node.stale && node.stale.fromNodeIds.length > 0 && (
                <span className="needs-review-from">{t.stale.fromNodes(node.stale.fromNodeIds.join(', '))}</span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The observed problems, so an investigation that has only just started still shows what it is about. */
function Symptoms({
  nodes,
  visibleIds,
  selectedId,
}: {
  nodes: readonly SymptomNode[];
  visibleIds: ReadonlySet<string>;
  selectedId?: string | null;
}) {
  const { t } = useI18n();
  if (nodes.length === 0) return null;
  const Icon = KIND_META.symptom.icon;
  return (
    <section className="key-symptoms" aria-label={t.inspector.symptoms}>
      <h3 className="panel-eyebrow">
        <Icon className="icon-xs" />
        {t.inspector.symptoms}
      </h3>
      <ol className="key-symptom-list">
        {nodes.map((node) => (
          <li key={node.id}>
            <SymptomRow node={node} hidden={!visibleIds.has(node.id)} selected={selectedId === node.id} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function SymptomRow({ node, hidden, selected }: { node: SymptomNode; hidden: boolean; selected: boolean }) {
  const { jumpTo } = useNodeRefs();
  const { triggerProps, popover, close } = useNodePreview(node.id, 'left');
  return (
    <>
      <button
        type="button"
        className={`key-symptom${hidden ? ' is-hidden' : ''}${selected ? ' is-selected' : ''}`}
        aria-current={selected ? 'true' : undefined}
        onClick={() => {
          close();
          jumpTo(node.id);
        }}
        {...triggerProps}
      >
        <span className="node-ref-tag variant-inline kind-symptom">{node.id}</span>
        <span className="key-symptom-title">{node.title}</span>
        {node.severity && <SeverityBadge severity={node.severity} />}
      </button>
      {popover}
    </>
  );
}

function EmptyState() {
  const { t } = useI18n();
  return (
    <div className="inspector-empty">
      <p className="inspector-empty-hint">
        <MousePointerClick className="icon-xs" aria-hidden />
        {t.inspector.selectHint}
      </p>
    </div>
  );
}

/**
 * Copies the ids an agent needs to find this node. The canvas offers the same copy on right-click,
 * which a tap cannot reach, so only the touch stylesheet shows this button.
 */
function CopyNodeIdsButton({ target }: { target: IdTarget }) {
  const { t } = useI18n();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(idsForChat(target));
      showToast(t.workspace.copiedAllIds);
    } catch {
      // Clipboard can be unavailable (insecure context); fail quietly.
    }
  };
  return (
    <IconButton className="icon-btn inspector-copy-ids" label={t.workspace.copyAllIds} title={idsForChat(target)} onClick={() => void copy()}>
      <Copy />
    </IconButton>
  );
}

interface NodeDetailsProps {
  graph: HypothesisGraph;
  /** `project/investigation/node` of each node elsewhere that mentions this one. */
  mentionedBy: readonly string[];
  copyScope: { projectId: string; investigationId: string } | null;
  node: GraphNode;
  sinceChanges?: ReadonlyMap<string, SinceChange>;
  rationaleAgent?: { projectId: string; investigationId: string };
  hidden: boolean;
  onSelect: (id: string | null) => void;
  layout: DetailsLayout;
  /** The half shown when `layout` is `tabs`. */
  tab: DetailsTab;
  onTabChange: (tab: DetailsTab) => void;
  /** Separator between the two columns of a wide panel. */
  splitHandle?: ReactNode;
  onRename?: (nodeId: string, title: string) => Promise<boolean>;
  onResolveHuman?: (nodeId: string) => Promise<boolean>;
  onDiscardResponse?: (nodeId: string) => Promise<boolean>;
  onRestoreHuman?: (nodeId: string) => Promise<boolean>;
  /** The user records what a passed PR gate let through. */
  onFlagGateMiss?: (nodeId: string, text: string) => Promise<boolean>;
  /** The user lets a proxy answer stand, or replaces it with their own. */
  onKeepProxy?: (nodeId: string) => Promise<boolean>;
  onOverturnProxy?: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  onRespondHuman?: (nodeId: string, answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  onUpdateObjective?: (nodeId: string, patch: Partial<ObjectiveDraft>) => Promise<boolean>;
  onRequestAgent?: (nodeId: string, ask: string) => Promise<boolean>;
  onResolveAgent?: (nodeId: string) => Promise<boolean>;
  onSettleRequest?: (nodeId: string, answeredAt: string) => Promise<boolean>;
  onSendBackRequest?: (nodeId: string, answeredAt: string, reason: string) => Promise<boolean>;
  pastRequests: readonly RequestRecord[];
  /** The event log, for the node's change history; absent hides that section. */
  stream: EventStreamInfo | null;
  onSelectField: (nodeId: string, field: ChangedField) => void;
  /** When each node first cited each link, for ordering the references by when they were added. */
  linkSeen: ReadonlyMap<string, number>;
}

function NodeDetails({
  graph,
  copyScope,
  node,
  sinceChanges,
  rationaleAgent,
  hidden,
  onSelect,
  layout,
  tab,
  onTabChange,
  splitHandle,
  onRename,
  onResolveHuman,
  onDiscardResponse,
  onRestoreHuman,
  onKeepProxy,
  onOverturnProxy,
  onFlagGateMiss,
  onRespondHuman,
  onUpdateObjective,
  onRequestAgent,
  onResolveAgent,
  onSettleRequest,
  onSendBackRequest,
  pastRequests: past,
  stream,
  linkSeen,
  mentionedBy,
  onSelectField,
}: NodeDetailsProps) {
  const since = sinceChanges?.get(node.id);
  const { t, locale } = useI18n();
  const Icon = nodeIcon(node);
  const replaced = node.kind === 'decision' && Object.values(graph.nodes).some(n => n.kind === 'decision' && n.replaces === node.id);
  const allEdges = Object.values(graph.edges);
  const incoming = allEdges.filter((e) => e.target === node.id);
  const statusClass =
    node.kind === 'hypothesis'
      ? `status-${node.status}`
      : node.kind === 'next_action'
        ? `action-status-${nextActionStatus(node)}`
        : '';
  const summary = node.summary && (
    <div className="summary-block" data-field="summary">
      <h3 className="panel-eyebrow">{node.kind === 'objective' ? t.objective.background : t.inspector.summary}</h3>
      <MarkdownSummary text={node.summary} placement="left" className="summary-text" />
    </div>
  );
  const source = nodeSource(node);
  const severity = node.kind === 'symptom' ? node.severity : undefined;
  const risk = isRiskHypothesis(node);
  const attachedEvidence = listAttachedEvidence(graph, node);
  // One order for every neighbour list in the panel; the switch sits in the related nodes section.
  const [relatedOrder, setRelatedOrder] = useState<RelatedNodeSort>(loadRelatedNodeSort);
  const [referenceOrder, setReferenceOrder] = useState<ReferenceSort>(loadReferenceSort);
  const tabsId = useId();
  const tabbed = layout === 'tabs';
  const reading = layout === 'single' && (node.kind === 'decision' || node.kind === 'conclusion');
  const tabId = (which: DetailsTab) => `${tabsId}-tab-${which}`;
  const halfProps = (which: DetailsTab) =>
    tabbed ? { role: 'tabpanel', id: `${tabsId}-${which}`, 'aria-labelledby': tabId(which), hidden: tab !== which } : {};

  return (
    <div
      className={`inspector-details layout-${layout} kind-${node.kind} ${statusClass}${isNegativeConclusion(node) ? ' polarity-negative' : ''}${risk ? ' is-risk' : ''}`}
    >
      {tabbed && (
        <div className="inspector-tabs" role="tablist" aria-label={t.layout.detailsTabs}>
          {(['overview', 'verification'] as const).map((which) => (
            <button
              key={which}
              type="button"
              role="tab"
              id={tabId(which)}
              aria-selected={tab === which}
              aria-controls={`${tabsId}-${which}`}
              tabIndex={tab === which ? 0 : -1}
              className={`inspector-tab ${tab === which ? 'is-active' : ''}`}
              onClick={() => onTabChange(which)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  const next = which === 'overview' ? 'verification' : 'overview';
                  onTabChange(next);
                  e.currentTarget.ownerDocument.getElementById(tabId(next))?.focus();
                }
              }}
            >
              {t.layout.detailsTab[which]}
            </button>
          ))}
        </div>
      )}
      {/* 1. Header and conclusion */}
      <header className="inspector-hero" {...halfProps('overview')}>
        <div className="inspector-header-row">
          <span className="kind-label">
            <Icon className="icon-xs" strokeWidth={2} />
            {nodeKindLabel(node, t)}
          </span>
          <NodeRefTag id={node.id} variant="pill" placement="left" className="inspector-id" />
          {node.awaitingHuman && <AwaitingHumanPill awaiting={node.awaitingHuman} />}
          {node.awaitingAgent && <AwaitingAgentPill awaiting={node.awaitingAgent} />}
        {node.awaitingNode && <AwaitingNodePill awaiting={node.awaitingNode} />}
          {node.stale && !replaced && (
            <span className="stale-pill" title={t.stale.fromNodes(node.stale.fromNodeIds.join(', '))}>
              <RefreshCw className="icon-xs" strokeWidth={2.5} aria-hidden />
              {t.stale.badge}
            </span>
          )}
          {node.kind === 'evidence' && node.retracted && <RetractedPill evidence={node} />}
          <span className="dag-node-spacer" />
          {node.kind === 'decision'
            ? <time className="inspector-time" dateTime={node.createdAt} title={node.createdAt}>
                {locale === 'ja' ? '記録 ' : 'Recorded '}{formatTime(node.createdAt)}
              </time>
            : <time className="inspector-time" dateTime={node.updatedAt} title={t.inspector.updated}>{formatTime(node.updatedAt)}</time>}
          {copyScope && <CopyNodeIdsButton target={{ ...copyScope, nodeId: node.id }} />}
          <IconButton className="icon-btn" label={t.inspector.close} onClick={() => onSelect(null)}>
            <X aria-hidden />
          </IconButton>
        </div>

        {node.kind !== 'decision' && <NodeTitle node={node} statusClass={statusClass} onRename={onRename} />}

        {node.kind === 'conclusion' && summary}
        {node.kind === 'decision'
          ? <DecisionRecord key={JSON.stringify([copyScope?.projectId, copyScope?.investigationId, node.id, node.createdAt])}
              onRequest={onRequestAgent && !node.awaitingAgent ? ask => onRequestAgent(node.id, ask) : undefined}
              graph={graph} node={node} loadingHistory={stream?.loadingHistory} events={stream?.events} scope={copyScope} agent={rationaleAgent} />
          : node.kind !== 'conclusion' && <DecisionLinks graph={graph} node={node} />}

        {node.kind !== 'decision' && node.kind !== 'conclusion' && <Contributors createdBy={node.createdBy} updatedBy={node.updatedBy} />}

        {since?.kind === 'updated' && <SinceDiff change={since} node={node} />}

        {hidden && (
          <p className="hidden-note">
            <EyeOff className="icon-xs" /> {t.inspector.hidden}
          </p>
        )}

        {node.kind === 'conclusion' && (
          <>
            <ConclusionRationale graph={graph} id={node.id} changes={sinceChanges} scope={copyScope} agent={rationaleAgent} />
            <DecisionLinks graph={graph} node={node} />
          </>
        )}
        {node.kind === 'next_action' && node.awaitingHuman && (
          <ProposedFrom graph={graph} edges={incoming} order={relatedOrder} />
        )}
        {node.awaitingHuman && (
          <AwaitingHumanBanner
            key={node.awaitingHuman.requestedAt}
            nodeId={node.id}
            awaiting={node.awaitingHuman}
            {...(onResolveHuman ? { onResolve: () => onResolveHuman(node.id) } : {})}
            {...(onDiscardResponse ? { onDiscard: () => onDiscardResponse(node.id) } : {})}
            {...(onKeepProxy ? { onKeep: () => onKeepProxy(node.id) } : {})}
            {...(onRespondHuman ? { onRespond: (answer: HumanAnswer, draft: boolean) => onRespondHuman(node.id, answer, draft) } : {})}
          />
        )}
        {node.awaitingAgent ? (
          <AgentRequestBanner
            key={node.awaitingAgent.requestedAt}
            nodeId={node.id}
            nodes={graph.nodes}
            awaiting={node.awaitingAgent}
            formatTime={formatTime}
            {...(onResolveAgent ? { onWithdraw: () => onResolveAgent(node.id) } : {})}
            {...(onSettleRequest ? { onSettle: (answeredAt: string) => onSettleRequest(node.id, answeredAt) } : {})}
            {...(onSendBackRequest ? { onSendBack: (answeredAt: string, reason: string) => onSendBackRequest(node.id, answeredAt, reason) } : {})}
          />
        ) : (
          node.kind !== 'decision' && onRequestAgent && <AgentRequestComposer onRequest={(ask) => onRequestAgent(node.id, ask)} />
        )}
        {node.stale && node.kind !== 'decision' && <StaleBanner stale={node.stale} />}
        {node.kind === 'evidence' && node.retracted && <RetractedBanner evidence={node} formatTime={formatTime} />}
        {node.prGate && <PrGateBanner key={node.prGate.at} gate={node.prGate} {...(onFlagGateMiss ? { onFlagMiss: (text: string) => onFlagGateMiss(node.id, text) } : {})} />}

        {node.kind === 'objective' && (
          <ObjectiveDetails node={node} {...(onUpdateObjective ? { onUpdate: onUpdateObjective } : {})} />
        )}

        {node.kind === 'conclusion' || node.kind === 'objective' ? null : node.kind === 'next_action' ? (
          <div className={`conclusion-card action-status-${nextActionStatus(node)}`} data-field="status">
            <div className="conclusion-row">
              <ActionStatusBadge status={nextActionStatus(node)} />
            </div>
            <span className="conclusion-label">{t.inspector.evidenceCounts}</span>
            <EvidenceCountPills counts={evidenceCountsOf(computeEvidenceCounts(graph), node.id)} size="hero" />
          </div>
        ) : node.kind === 'hypothesis' ? (
          <div className={`conclusion-card status-${node.status}${risk ? ' is-risk' : ''}`} data-field="status">
            <div className="conclusion-row">
              <StatusBadge status={node.status} risk={risk} />
            </div>
            <span className="conclusion-label">{t.inspector.evidenceCounts}</span>
            <EvidenceCountPills counts={evidenceCountsOf(computeEvidenceCounts(graph), node.id)} size="hero" />
          </div>
        ) : (
          (severity || source) && (
            <div className="meta-row">
              {severity && <SeverityBadge severity={severity} />}
              {source && (
                <span className="source-tag" title={`${t.inspector.source}: ${source}`}>
                  {source}
                </span>
              )}
            </div>
          )
        )}

        {node.kind !== 'conclusion' && node.kind !== 'decision' && summary}

        {/* Sources come after the summary as a compact chip flow, so the summary stays the first content block. */}
        {node.kind === 'conclusion' && <ConcludedFrom graph={graph} edges={incoming} order={relatedOrder} />}
        {node.kind === 'next_action' && !node.awaitingHuman && <ProposedFrom graph={graph} edges={incoming} order={relatedOrder} />}
      </header>

      {/* A wide panel (docked above or below the canvas) puts these sections in a second column beside the header. */}
      <div className="inspector-body" {...halfProps('verification')}>
        {/*
          2. How it was verified: queries, logs, tables and screenshots. Agents usually record them on
          evidence nodes, which the canvas folds into this card, so the attached evidence is spelled out
          here in full. The node's own section shows whenever it has content, and its empty note only
          when there is no attached evidence either, so the inspector never lacks verification material.
        */}
        {node.kind === 'conclusion' && <Contributors createdBy={node.createdBy} updatedBy={node.updatedBy} />}
        {(hasVerificationDetail(node) || (!reading && attachedEvidence.length === 0)) && <VerificationDetailSection node={node} />}
        {attachedEvidence.length > 0 && <EvidenceDetailsSection items={attachedEvidence} />}
        <ArchivedMemos memos={listArchivedMemos(graph, node.id)} formatTime={formatTime} />

        {/* 3. Sources a human can open to verify the summary above */}
        {(!reading || !!node.references?.length) && (
          <Section
            icon={<Link2 className="icon-xs" />}
            title={node.references?.length ? `${t.inspector.references} (${node.references.length})` : t.inspector.references}
            className="inspector-references"
            {...((node.references?.length ?? 0) > 1
              ? {
                  action: (
                    <LinkSortMenu
                      orders={REFERENCE_SORTS}
                      order={referenceOrder}
                      onChange={(next) => {
                        setReferenceOrder(next);
                        saveReferenceSort(next);
                      }}
                    />
                  ),
                }
              : {})}
          >
            <ReferenceList references={sortReferences(node, referenceOrder, graph.nodes, linkSeen)} />
          </Section>
        )}

        {/* 4. Neighbours not already listed in the header, grouped by relation */}
        <RelatedNodes
          expanded={!reading}
          graph={graph}
          node={node}
          order={relatedOrder}
          onOrderChange={(next) => {
            setRelatedOrder(next);
            saveRelatedNodeSort(next);
          }}
        />
        <MentionedFrom from={mentionedBy} />
        {stream && <NodeHistory stream={stream} nodeId={node.id} scope={copyScope} onSelectField={onSelectField} />}
        {/* 5. Requests already closed: the banners above only show the open one */}
        {past.length > 0 && (
          <Section icon={<History className="icon-xs" />} title={`${t.requestHistory.title} (${past.length})`} className="inspector-past-requests">
            <ol className="past-request-list">
              {past.map((record) => (
                <PastRequestRow
                  key={`${record.turn} ${record.requestedAt}`}
                  record={record}
                  {...(onRestoreHuman && !node.awaitingHuman && latestHumanRequests(past).has(record) ? { onRestore: () => onRestoreHuman(node.id) } : {})}
                  {...(!node.awaitingHuman && latestHumanRequests(past).has(record) ? proxyReview(node.id, onKeepProxy, onOverturnProxy) : {})}
                />
              ))}
            </ol>
          </Section>
        )}
        {splitHandle}
      </div>
    </div>
  );
}

/** A click that selects a node from the event log: a row or a node chip in one, not a filter. Capture it, since chips stop the click before the row. */
const isEventUse = (target: EventTarget) => Boolean((target as Element).closest('.event-row.is-clickable, .event-row button'));

/** Counts a click that opens a node from a request, answer or wait row, or from a row that shows a diff, in any of the event lists; also the milestones and oldest-first switches and the clicks made while they are on. */
function recordCauseUse(scope: { projectId: string; investigationId: string } | null, target: EventTarget) {
  const el = target as Element;
  if (el.closest('.event-row[data-request].is-clickable, .event-row[data-request] button')) recordUiUse(scope, 'event-cause', 'use');
  if (el.closest('.event-row[data-diff].is-clickable, .event-row[data-diff] button')) recordUiUse(scope, 'event-diff', 'use');
  // Capture runs before the click flips the toggle, so an unpressed button is one being switched on.
  if (el.closest('.event-log-milestones[aria-pressed="false"]')) recordUiUse(scope, 'event-milestones', 'open');
  if (el.closest('.event-log-order[aria-pressed="false"]')) recordUiUse(scope, 'event-oldest', 'open');
  if (isEventUse(el) && el.closest('.event-log[data-milestones]')) recordUiUse(scope, 'event-milestones', 'use');
  if (isEventUse(el) && el.closest('.event-log[data-oldest]')) recordUiUse(scope, 'event-oldest', 'use');
}

function NodeHistory({
  stream,
  nodeId,
  scope,
  onSelectField,
}: {
  stream: EventStreamInfo;
  nodeId: string;
  scope: { projectId: string; investigationId: string } | null;
  onSelectField: (nodeId: string, field: ChangedField) => void;
}) {
  const { t } = useI18n();
  const { jumpTo } = useNodeRefs();
  // Mounted only while open, so a folded history costs nothing as events stream in.
  const [open, setOpen] = useState(false);
  const count = filterEvents(stream.events, { type: '', actorId: '', nodeId }, addedEdges(stream.events)).length;
  if (count === 0) return null;
  const record = (action: UiUseRequest['action']) => recordUiUse(scope, 'node-history', action);
  return (
    <details
      className="inspector-section related-nodes-section node-history-section"
      onToggle={(e) => {
        const el = e.currentTarget;
        setOpen(el.open);
        if (!el.open) return;
        record('open');
        requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
      }}
    >
      <summary className="related-nodes-summary">
        <span className="section-title">
          <History className="icon-xs" />
          {t.eventLog.nodeHistory}
        </span>
        <span className="related-nodes-count">{count}</span>
        <ChevronDown className="related-nodes-chevron icon-xs" aria-hidden />
      </summary>
      {open && (
        // Capture, since the node chips in a row stop the click before it reaches the row.
        <div
          onClickCapture={(e) => {
            if (isEventUse(e.target)) record('use');
            recordCauseUse(scope, e.target);
          }}
        >
          <EventLog
            events={stream.events}
            received={stream.received}
            ignored={stream.ignored}
            version={stream.version}
            lastSeq={stream.lastSeq}
            before={stream.before}
            selectedId={nodeId}
            nodeId={nodeId}
            onSelectNode={jumpTo}
            onSelectField={onSelectField}
          />
        </div>
      )}
    </details>
  );
}

/** The hypotheses a conclusion is drawn from, via incoming `concludes` edges. */
function ConcludedFrom({ graph, edges, order }: { graph: HypothesisGraph; edges: readonly GraphEdge[]; order: RelatedNodeSort }) {
  const { t } = useI18n();
  const sources = sortEdgesByNeighbour(
    graph,
    edges.filter((e) => e.relation === 'concludes' && graph.nodes[e.source]),
    'source',
    order,
  );
  return (
    <div className="concluded-from">
      <h3 className="panel-eyebrow">{t.inspector.concludedFrom}</h3>
      {sources.length === 0 ? (
        <p className="muted-note">{t.inspector.none}</p>
      ) : (
        <ul className="concluded-from-list">
          {sources.map((e) => {
            const sourceNode = graph.nodes[e.source];
            const ruledOut = isRuledOutConclusionEdge(e, sourceNode);
            const inconclusive = isInconclusiveConclusionEdge(e, sourceNode);
            return (
              <li key={e.id} className="concluded-from-item">
                <NodeRefTag id={e.source} placement="left" showTitle className="from-chip-ref" />
                {ruledOut && <span className="relation-badge relation-concludes is-ruled-out">{t.relationConcludesRuledOut}</span>}
                {inconclusive && (
                  <span className="relation-badge relation-concludes is-inconclusive">{t.relationConcludesInconclusive}</span>
                )}
                {e.label && (
                  <span className="concluded-from-label" title={e.label}>
                    {e.label}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The conclusions or hypotheses proposing a next action, via incoming `proposes` edges. */
function ProposedFrom({ graph, edges, order }: { graph: HypothesisGraph; edges: readonly GraphEdge[]; order: RelatedNodeSort }) {
  const { t } = useI18n();
  const sources = sortEdgesByNeighbour(
    graph,
    edges.filter((e) => e.relation === 'proposes' && graph.nodes[e.source]),
    'source',
    order,
  );
  return (
    <div className="proposed-from">
      <h3 className="panel-eyebrow">{t.inspector.proposedFrom}</h3>
      {sources.length === 0 ? (
        <p className="muted-note">{t.inspector.none}</p>
      ) : (
        <ul className="proposed-from-list">
          {sources.map((e) => (
            <li key={e.id} className="proposed-from-item">
              <NodeRefTag id={e.source} placement="left" showTitle className="from-chip-ref" />
              {e.label && (
                <span className="proposed-from-label" title={e.label}>
                  {e.label}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The node title, renamable for every node kind: the pencil button or a
 * double-click swaps the heading for an inline editor.
 */
function NodeTitle({
  node,
  statusClass,
  onRename,
}: {
  node: GraphNode;
  statusClass: string;
  onRename: ((nodeId: string, title: string) => Promise<boolean>) | undefined;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);

  // Another node is another title: never carry an open editor over.
  useEffect(() => {
    setEditing(false);
  }, [node.id]);

  if (editing && onRename) {
    return (
      <div className="inspector-title-row is-editing">
        <InlineRenameForm
          key={node.id}
          size="title"
          initialValue={node.title}
          label={t.rename.nodeInput}
          onCancel={() => setEditing(false)}
          onSubmit={async (title) => {
            const ok = await onRename(node.id, title);
            if (ok) setEditing(false);
            return ok;
          }}
        />
      </div>
    );
  }

  return (
    <div className="inspector-title-row" data-field="title">
      <h2
        className={`inspector-title ${statusClass}`}
        onDoubleClick={onRename ? () => setEditing(true) : undefined}
        title={onRename ? t.rename.hint : undefined}
      >
        {node.title}
      </h2>
      {onRename && (
        <button
          type="button"
          className="inline-rename-trigger"
          aria-label={t.rename.node}
          title={t.rename.node}
          onClick={() => setEditing(true)}
        >
          <Pencil className="icon-xs" strokeWidth={2} />
        </button>
      )}
    </div>
  );
}

/** Quiet attribution of the sessions that wrote this node. */
function Contributors({ createdBy, updatedBy }: { createdBy?: ActorMeta; updatedBy?: ActorMeta }) {
  const { t } = useI18n();
  const name = useActorName();
  if (!createdBy && !updatedBy) return null;
  // The same Verigraph session may span several client conversations (e.g. after /clear).
  const showUpdated =
    updatedBy &&
    (updatedBy.sessionId !== createdBy?.sessionId || updatedBy.resume?.sessionId !== createdBy?.resume?.sessionId);
  return (
    <div className="contributor-row" aria-label={t.inspector.contributors}>
      {createdBy && <ActorChip actor={createdBy} text={t.inspector.createdBy(name(createdBy))} />}
      {showUpdated && <ActorChip actor={updatedBy} text={t.inspector.updatedBy(name(updatedBy))} />}
    </div>
  );
}

function ActorChip({ actor, text }: { actor: ActorMeta; text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const command = resumeCommand(actor.resume);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command!);
      setCopied(true);
    } catch {
      // Clipboard can be unavailable (insecure context); fail quietly.
    }
  };

  return (
    <span className="actor-chip-group">
      <span className="actor-chip" title={actor.sessionId}>
        {text}
      </span>
      {command && (
        <button
          type="button"
          className={`actor-resume-copy ${copied ? 'is-copied' : ''}`}
          onClick={() => void copy()}
          aria-label={t.inspector.copyResume(actorLabel(actor))}
          title={copied ? t.inspector.resumeCopied : command}
        >
          {copied ? <Check className="icon-xs" aria-hidden /> : <Copy className="icon-xs" aria-hidden />}
        </button>
      )}
    </span>
  );
}

/** What changed in `node` since the reader's baseline: the raw text of each changed field, with the removed and added words marked. */
function SinceDiff({ change, node }: { change: Extract<SinceChange, { kind: 'updated' }>; node: GraphNode }) {
  const { t } = useI18n();
  return (
    <details className="since-before" open>
      <summary>{t.since.diff}</summary>
      <ChangedFields change={change} node={node} />
    </details>
  );
}

function Section({
  icon,
  title,
  action,
  className,
  children,
}: {
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={className ? `inspector-section ${className}` : 'inspector-section'}>
      <div className="section-header">
        <span className="section-title">
          {icon}
          {title}
        </span>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * The request on a node. On the user's turn: what is asked, the offered
 * choices, a free-text answer and the answer / decline buttons. Once
 * answered: the answer, until the agent acts on it and clears the flag.
 */
export function AwaitingHumanBanner({
  awaiting,
  onResolve,
  onDiscard,
  onRespond,
  onKeep,
  nodeId,
}: {
  awaiting: AwaitingHumanInfo;
  nodeId?: string;
  /** Lets a proxy answer stand; overturning it is answering over it with `onRespond`. */
  onKeep?: () => Promise<boolean>;
  onResolve?: () => Promise<boolean>;
  onDiscard?: () => Promise<boolean>;
  onRespond?: (answer: HumanAnswer, draft: boolean) => Promise<boolean>;
}) {
  const { t } = useI18n();
  // Which button started the request: every button waits, only that one spins.
  const [busy, setBusy] = useState<'discard' | 'send' | 'clear' | 'keep' | null>(null);
  // Reopens the form on a draft answer, filled with it.
  const [editing, setEditing] = useState(false);
  const run = (key: 'discard' | 'send' | 'clear' | 'keep', action: () => Promise<boolean>) => {
    setBusy(key);
    void action().finally(() => setBusy(null));
  };
  const response = editing ? undefined : awaiting.response;

  return (
    <div className={`awaiting-banner${response ? (response.draft ? ' is-draft' : ' is-answered') : ''}`} role="status">
      <div className="stale-banner-head">
        {response ? <MessageSquareReply className="icon-xs" strokeWidth={2.5} aria-hidden /> : <Hand className="icon-xs" strokeWidth={2.5} aria-hidden />}
        <span className="stale-banner-title">{response ? (response.draft ? t.awaitingHuman.draftTitle : t.awaitingHuman.answeredBannerTitle) : editing ? t.awaitingHuman.editingDraft : t.awaitingHuman.bannerTitle}</span>
        <span className="dag-node-spacer" />
        <time className="inspector-time" dateTime={awaiting.requestedAt}>
          {formatTime(awaiting.requestedAt)}
        </time>
      </div>
      <MarkdownSummary text={awaiting.ask} placement="left" className="awaiting-ask-text" />
      {awaiting.requestedBy && (
        <span className="awaiting-by">{t.awaitingHuman.requestedBy(actorLabel(awaiting.requestedBy))}</span>
      )}

      {response ? (
        <div className={`awaiting-answer outcome-${response.outcome}${response.proxy ? (response.proxy.kept ? ' is-proxy is-kept' : ' is-proxy') : ''}`}>
          <div className="awaiting-answer-head">
            <span className="awaiting-outcome">{t.awaitingHuman.outcome[response.outcome]}</span>
            {pickedOptions(response).map((picked) => (
              <span key={picked} className="awaiting-option is-picked">
                {picked}
              </span>
            ))}
            <span className="dag-node-spacer" />
            {response.respondedBy && (
              <span className="awaiting-by">{t.awaitingHuman.respondedBy(actorLabel(response.respondedBy))}</span>
            )}
          </div>
          {response.text && <MarkdownSummary text={response.text} placement="left" className="awaiting-answer-text" />}
          <ProxyNote response={response} />
          {response.proxy && (onKeep || onRespond) && (
            <ProxyActions
              kept={response.proxy.kept !== undefined}
              busy={busy !== null}
              {...(onKeep ? { onKeep: () => run('keep', onKeep) } : {})}
              {...(onRespond ? { onOverturn: () => setEditing(true) } : {})}
            />
          )}
          <div className="awaiting-banner-foot">
            <span className="awaiting-by">{response.draft ? t.awaitingHuman.draftHint : t.awaitingHuman.answeredHint}</span>
            <span className="dag-node-spacer" />
            {response.draft && onDiscard && (
              <button type="button" className="awaiting-secondary" disabled={busy !== null} aria-busy={busy === 'discard'} onClick={() => run('discard', onDiscard)}>
                {t.awaitingHuman.discard}
              </button>
            )}
            {response.draft && onRespond && (
              <>
                <button type="button" className="awaiting-secondary" disabled={busy !== null} onClick={() => setEditing(true)}>
                  <Pencil className="icon-xs" aria-hidden />
                  {t.awaitingHuman.editDraft}
                </button>
                <button
                  type="button"
                  className="awaiting-resolve"
                  disabled={busy !== null}
                  aria-busy={busy === 'send'}
                  onClick={() =>
                    run('send', () =>
                      onRespond(
                        {
                          outcome: response.outcome,
                          ...(response.text ? { text: response.text } : {}),
                          ...pickFields(pickedOptions(response)),
                        },
                        false,
                      ),
                    )
                  }
                >
                  <Send className="icon-xs" aria-hidden />
                  {t.awaitingHuman.sendDraft}
                </button>
              </>
            )}
            {!response.draft && onResolve && (
              <button type="button" className="awaiting-secondary" disabled={busy !== null} aria-busy={busy === 'clear'} onClick={() => run('clear', onResolve)}>
                {t.awaitingHuman.clear}
              </button>
            )}
          </div>
        </div>
      ) : (
        onRespond && (
          <AwaitingHumanForm
            ask={awaiting.ask}
            options={awaiting.options}
            multiSelect={awaiting.multiSelect}
            nodeId={nodeId}
            initial={editing ? awaiting.response : undefined}
            onCancel={editing ? () => setEditing(false) : undefined}
            onRespond={async (answer, draft) => {
              const ok = await onRespond(answer, draft);
              if (ok) setEditing(false);
              return ok;
            }}
            {...(onResolve ? { onDismiss: onResolve } : {})}
          />
        )
      )}
    </div>
  );
}

/** False in an investigation with auto-assist turned off, where the answer form marks no option as recommended. */
export const StewardAssistContext = createContext(true);

function OptionLabel({ choice, recommended }: { choice: string; recommended: string | undefined }) {
  const { t } = useI18n();
  return (
    <span>
      {choice}
      {choice === recommended && (
        <span className="awaiting-option-recommended" title={t.awaitingHuman.recommended}>
          <Star className="icon-xs" role="img" aria-label={t.awaitingHuman.recommended} />
        </span>
      )}
    </span>
  );
}

/** The answer form of a request: the offered choices, a free-text answer and the answer / decline buttons. */
export function AwaitingHumanForm({
  ask,
  options,
  multiSelect = false,
  onRespond,
  onDismiss,
  labelledBy,
  compact = false,
  initial,
  onCancel,
  nodeId,
}: {
  ask: string;
  options: readonly string[] | undefined;
  /** Checkboxes in place of radio buttons, so several choices can be picked. */
  multiSelect?: boolean | undefined;
  /** `draft`: keep the answer from the agent until it is sent. */
  onRespond: (answer: HumanAnswer, draft: boolean) => Promise<boolean>;
  /** Closes the question without an answer, so the agent is never told; omit to hide the button. */
  onDismiss?: () => Promise<boolean>;
  /** Names the form after its node when several forms share the overview. */
  labelledBy?: string;
  /** A shorter text box, for a form inside the overview. */
  compact?: boolean;
  /** A saved draft to edit. */
  initial?: { option?: string; options?: readonly string[]; text?: string } | undefined;
  /** Leaves the draft as it was, in place of closing the question. */
  onCancel?: (() => void) | undefined;
  /** The asking node: while other questions are unanswered, the answer waits as a draft until the last one. */
  nodeId?: string | undefined;
}) {
  const { t } = useI18n();
  const { graph } = useNodeRefs();
  const others = nodeId === undefined ? 0 : unansweredAsks(graph, nodeId);
  const later = others > 0;
  const hasOptions = options !== undefined && options.length > 0;
  // Only marked, never preselected: the user still reads the choices and picks one.
  const recommended = useContext(StewardAssistContext) && recommendsFirstOption(ask) ? options?.[0] : undefined;
  // Which button started the request: every button waits, only that one spins.
  const [busy, setBusy] = useState<'decline' | 'dismiss' | 'draft' | 'send' | null>(null);
  // Nothing is picked at first, so the text-only row does not outshine the offered choices.
  // A radio keeps one pick, even from an answer saved with several before the question took one.
  const [picked, setPicked] = useState<readonly string[]>(initial ? pickedOptions(initial).slice(0, multiSelect ? undefined : 1) : []);
  // The radio row for answering in text alone; checkboxes need no such row, since picking none leaves the text as the answer.
  const [textOnly, setTextOnly] = useState(initial !== undefined && pickedOptions(initial).length === 0);
  const radioName = useId();
  const [text, setText] = useState(initial?.text ?? '');
  // With choices, answering needs a pick or some text; without choices an empty answer still acknowledges the ask.
  const canRespond = !hasOptions || picked.length > 0 || text.trim() !== '';
  const run = (key: NonNullable<typeof busy>, action: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(key);
    void action().finally(() => setBusy(null));
  };
  const answer = (outcome: HumanAnswer['outcome']): HumanAnswer => ({
    outcome,
    ...(text.trim() ? { text: text.trim() } : {}),
    // Kept in the order offered, not the order clicked.
    ...(outcome === 'respond' ? pickFields((options ?? []).filter((o) => picked.includes(o))) : {}),
  });
  return (
    <form
      className="awaiting-form"
      aria-labelledby={labelledBy}
      onSubmit={(e) => {
        e.preventDefault();
        if (canRespond) run(later ? 'draft' : 'send', () => onRespond(answer('respond'), later));
      }}
      onKeyDown={(e) => {
        // Cmd/Ctrl+Shift+Enter keeps it as a draft, like the draft button.
        if (isDraftChord(e)) {
          e.preventDefault();
          if (canRespond) run('draft', () => onRespond(answer('respond'), true));
        } else if (isSubmitChord(e)) {
          // Cmd/Ctrl+Enter answers from the text box or a focused choice, like the submit button.
          e.preventDefault();
          e.currentTarget.requestSubmit();
        }
      }}
    >
      {hasOptions && multiSelect && (
        // Native checkboxes for choices that are not mutually exclusive.
        <fieldset className="awaiting-options" disabled={busy !== null}>
          <legend className="awaiting-options-legend">{t.awaitingHuman.pickAny}</legend>
          {options.map((choice) => (
            <label key={choice} className="awaiting-option-row">
              <input
                type="checkbox"
                checked={picked.includes(choice)}
                onChange={(e) => setPicked((prev) => (e.target.checked ? [...prev, choice] : prev.filter((o) => o !== choice)))}
              />
              <OptionLabel choice={choice} recommended={recommended} />
            </label>
          ))}
        </fieldset>
      )}
      {hasOptions && !multiSelect && (
        // Native radios: arrow keys move between choices, and the last row lets the user answer in text only.
        <fieldset className="awaiting-options" disabled={busy !== null}>
          <legend className="visually-hidden">{t.awaitingHuman.answerLabel}</legend>
          {[...options, null].map((choice) => (
            <label key={choice ?? ''} className={`awaiting-option-row${choice === null ? ' is-none' : ''}`}>
              <input
                type="radio"
                name={radioName}
                checked={choice === null ? textOnly : picked[0] === choice}
                onChange={() => {
                  setPicked(choice === null ? [] : [choice]);
                  setTextOnly(choice === null);
                }}
              />
              {choice === null ? <span>{t.awaitingHuman.noOption}</span> : <OptionLabel choice={choice} recommended={recommended} />}
            </label>
          ))}
        </fieldset>
      )}
      <textarea
        className="awaiting-text"
        aria-label={t.awaitingHuman.answerLabel}
        placeholder={t.awaitingHuman.answerPlaceholder}
        rows={compact ? 2 : 3}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (hasOptions && !multiSelect && picked.length === 0 && e.target.value.trim() !== '') setTextOnly(true);
        }}
      />
      {/* Above the buttons, so it stays next to Answer when the quiet buttons wrap below. */}
      <p className="submit-hint awaiting-form-hint">{later ? t.awaitingHuman.remainingHint(others) : t.awaitingHuman.submitHint}</p>
      <div className="awaiting-banner-foot is-form">
        {/* First and quiet, as far from the send buttons as the row allows, so it is hard to hit by mistake. Wraps as one, so Decline stays the farthest from Answer. */}
        <span className="awaiting-quiet-group">
          <button
            type="button"
            className="awaiting-secondary is-quiet"
            disabled={busy !== null}
            aria-busy={busy === 'decline'}
            onClick={() => run('decline', () => onRespond(answer('decline'), later))}
          >
            <Ban className="icon-xs" aria-hidden />
            {t.awaitingHuman.decline}
          </button>
          {onCancel && (
            <button type="button" className="awaiting-secondary is-quiet" disabled={busy !== null} onClick={onCancel}>
              {t.awaitingHuman.cancelEdit}
            </button>
          )}
          {onDismiss && !onCancel && (
            <button
              type="button"
              className="awaiting-secondary is-quiet"
              title={t.awaitingHuman.dismissHint}
              disabled={busy !== null}
              aria-busy={busy === 'dismiss'}
              onClick={() => run('dismiss', onDismiss)}
            >
              <BellOff className="icon-xs" aria-hidden />
              {t.awaitingHuman.dismiss}
            </button>
          )}
        </span>
        {/* Wraps as one, so in a narrow panel Answer never ends up alone on its own row. */}
        <span className="awaiting-submit-group">
          {later ? (
            <button type="submit" className="awaiting-secondary is-add-draft" title={t.awaitingHuman.addToDraftHint} disabled={busy !== null || !canRespond} aria-busy={busy === 'draft'}>
              <FilePlus className="icon-xs" aria-hidden />
              {t.awaitingHuman.addToDraft}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="awaiting-secondary"
                title={t.awaitingHuman.saveDraftHint}
                disabled={busy !== null || !canRespond}
                aria-busy={busy === 'draft'}
                onClick={() => run('draft', () => onRespond(answer('respond'), true))}
              >
                <FilePen className="icon-xs" aria-hidden />
                {t.awaitingHuman.saveDraft}
              </button>
              <button type="submit" className="awaiting-resolve" disabled={busy !== null || !canRespond} aria-busy={busy === 'send'}>
                <Send className="icon-xs" aria-hidden />
                {t.awaitingHuman.respond}
              </button>
            </>
          )}
        </span>
      </div>
    </form>
  );
}

/** Why the node is outdated: the reason and the upstream nodes whose change triggered it. */
function StaleBanner({ stale }: { stale: NodeStaleInfo }) {
  const { t } = useI18n();
  return (
    <div className="stale-banner" role="status">
      <div className="stale-banner-head">
        <RefreshCw className="icon-xs" strokeWidth={2.5} aria-hidden />
        <span className="stale-banner-title">{t.stale.bannerTitle}</span>
      </div>
      <p className="stale-banner-reason">{t.stale.reason[stale.reason]}</p>
      {stale.fromNodeIds.length > 0 && (
        <p className="stale-banner-from">
          {stale.fromNodeIds.map((id) => (
            <NodeRefTag key={id} id={id} placement="left" />
          ))}
        </p>
      )}
    </div>
  );
}

/**
 * The evidence behind a hypothesis or next action, one readable card each:
 * relation, full title, summary, verification details and references, so the
 * material for a judgement is in view without opening every evidence node.
 */
function EvidenceDetailsSection({ items }: { items: readonly AttachedEvidenceItem[] }) {
  const { t } = useI18n();
  const title = `${t.inspector.evidenceDetails} (${items.length})`;
  return (
    <section className="inspector-section inspector-evidence-section" aria-label={t.inspector.evidenceDetails}>
      <div className="section-header">
        <span className="section-title">
          <FlaskConical className="icon-xs" />
          {title}
        </span>
      </div>
      <ol className="inspector-evidence-list">
        {items.map((item) => (
          <li key={item.edge.id}>
            <EvidenceDetailCard item={item} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function EvidenceDetailCard({ item }: { item: AttachedEvidenceItem }) {
  const { t } = useI18n();
  const { edge, evidence, relation } = item;
  const detail = verificationDetailText(evidence);
  const source = nodeSource(evidence);
  return (
    <article className={`inspector-evidence-card relation-${relation}${evidence.retracted ? ' is-retracted' : ''}`} aria-label={`${evidence.id} ${evidence.title}`}>
      <header className="inspector-evidence-head">
        <span className={`inspector-evidence-relation relation-${relation}`}>{t.evidence[relation]}</span>
        <NodeRefTag id={evidence.id} placement="left" />
        {evidence.stale && (
          <span className="stale-pill" title={t.stale.fromNodes(evidence.stale.fromNodeIds.join(', '))}>
            <RefreshCw className="icon-xs" strokeWidth={2.5} aria-hidden />
            {t.stale.badge}
          </span>
        )}
        {evidence.retracted && <RetractedPill evidence={evidence} />}
      </header>
      <p className="inspector-evidence-title">{evidence.title}</p>
      {(edge.label || source) && (
        <div className="inspector-evidence-meta">
          {edge.label && <span className="inspector-evidence-label">{edge.label}</span>}
          {source && (
            <span className="source-tag" title={`${t.inspector.source}: ${source}`}>
              {source}
            </span>
          )}
        </div>
      )}
      {evidence.summary && (
        <MarkdownSummary text={evidence.summary} placement="left" className="inspector-evidence-summary" />
      )}
      {detail && (
        <details className="inspector-evidence-detail-block" open>
          <summary className="inspector-evidence-detail-summary">
            <ChevronDown className="icon-xs" aria-hidden />
            {t.inspector.detail.title}
          </summary>
          <MarkdownSummary text={detail} placement="left" className="detail-text inspector-evidence-detail" />
        </details>
      )}
      {evidence.references && evidence.references.length > 0 && (
        <div className="inspector-evidence-references">
          <ReferenceList references={evidence.references} />
        </div>
      )}
    </article>
  );
}

/** Collapsible neighbour list: one row of wrapping chips per relation group. Omitted when there is nothing to show. */
function RelatedNodes({
  expanded,
  graph,
  node,
  order,
  onOrderChange,
}: {
  graph: HypothesisGraph;
  node: GraphNode;
  order: RelatedNodeSort;
  expanded: boolean;
  onOrderChange: (order: RelatedNodeSort) => void;
}) {
  const { t } = useI18n();
  const groups = groupRelatedEdges(graph, node, order);
  if (groups.length === 0) return null;
  const nextOrder: RelatedNodeSort = order === 'id' ? 'updated' : 'id';
  const total = groups.reduce((sum, g) => sum + g.edges.length, 0);
  return (
    <details className="inspector-section related-nodes-section" open={expanded}>
      <summary className="related-nodes-summary">
        <span className="section-title">
          <Network className="icon-xs" />
          {t.inspector.relatedNodes}
        </span>
        <span className="related-nodes-count">{total}</span>
        <button
          type="button"
          className="related-nodes-sort"
          title={t.inspector.relatedSortSwitch[nextOrder]}
          onClick={(e) => {
            // Keep the click from also toggling the surrounding <details>.
            e.preventDefault();
            onOrderChange(nextOrder);
          }}
        >
          <ArrowDownUp className="icon-xs" aria-hidden />
          {t.inspector.relatedSort[order]}
        </button>
        <ChevronDown className="related-nodes-chevron icon-xs" aria-hidden />
      </summary>
      <dl className="related-groups">
        {groups.map((group) => (
          <div key={`${group.direction}:${group.relation}`} className={`related-group relation-${group.relation} dir-${group.direction}`}>
            <dt className="related-group-label">{t.inspector.relatedGroup[group.direction][group.relation]}</dt>
            <dd className="related-group-body">
              <ul className="related-chips">
                {group.edges.map((edge) => (
                  <RelatedChip key={edge.id} graph={graph} edge={edge} otherId={group.direction === 'in' ? edge.source : edge.target} />
                ))}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** A neighbour as a compact chip: the tag previews on hover and jumps on click; edge state and label ride along. */
function RelatedChip({ graph, edge, otherId }: { graph: HypothesisGraph; edge: GraphEdge; otherId: string }) {
  const { t } = useI18n();
  const sourceNode = graph.nodes[edge.source];
  const ruledOut = isRuledOutConclusionEdge(edge, sourceNode);
  const inconclusive = isInconclusiveOutgoingEdge(edge, sourceNode);
  // Violet (inconclusive) wins over rose so the uncertainty warning is never lost.
  const negative =
    !inconclusive && (isNegativeConclusionEdge(edge, graph.nodes[edge.target]) || isValidatedRiskConclusionEdge(edge, sourceNode));
  const flag = ruledOut
    ? t.relationConcludesRuledOut
    : inconclusive && edge.relation === 'concludes'
      ? t.relationConcludesInconclusive
      : null;
  const classes = [
    'related-chip',
    ruledOut ? 'is-ruled-out' : '',
    inconclusive ? 'is-inconclusive' : '',
    negative ? 'is-negative' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <li className={classes}>
      <NodeRefTag id={otherId} placement="left" showTitle className="related-chip-ref" />
      {flag && <span className="related-chip-flag">{flag}</span>}
      {edge.label && (
        <span className="related-chip-label" title={edge.label}>
          {edge.label}
        </span>
      )}
    </li>
  );
}

/** Nodes of other investigations whose text mentions this node, as tags that open them. */
function MentionedFrom({ from }: { from: readonly string[] }) {
  const { t } = useI18n();
  if (from.length === 0) return null;
  return (
    <Section icon={<Waypoints className="icon-xs" />} title={`${t.inspector.mentionedFrom} (${from.length})`} className="inspector-mentioned-from">
      <ul className="related-chips">
        {from.map((ref) => {
          const [projectId, investigationId, nodeId] = ref.split('/') as [string, string, string];
          return (
            <li key={ref} className="related-chip">
              <CrossRefLink text={ref} projectId={projectId} investigationId={investigationId} nodeId={nodeId} showTitle />
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** Investigations this one mentions or is mentioned by, each once, with which way the mentions go. */
function RelatedInvestigations({ mentions }: { mentions: CrossMentions | null }) {
  const { t, content } = useI18n();
  const { findInvestigation } = useNodeRefs();
  if (!mentions) return null;
  const related = new Map<string, { in: boolean; out: boolean }>();
  const mark = (target: string, dir: 'in' | 'out') => {
    const entry = related.get(target) ?? { in: false, out: false };
    entry[dir] = true;
    related.set(target, entry);
  };
  for (const m of mentions.mentionedBy) mark(m.from.split('/').slice(0, 2).join('/'), 'in');
  for (const m of mentions.mentions) mark(m.to, 'out');
  const rows = [...related].flatMap(([target, dirs]) => {
    const [projectId, investigationId] = target.split('/') as [string, string];
    const investigation = findInvestigation(projectId, investigationId);
    return investigation ? [{ target, projectId, investigationId, title: content(investigation.title) || investigationId, dirs }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <section className="related-investigations" aria-label={t.inspector.relatedInvestigations}>
      <h3 className="panel-eyebrow">
        <Waypoints className="icon-xs" />
        {t.inspector.relatedInvestigations}
        <span className="related-nodes-count">{rows.length}</span>
      </h3>
      <ul className="related-investigation-list">
        {rows.map((row) => (
          <li key={row.target} className="related-investigation">
            <CrossRefLink text={row.title} projectId={row.projectId} investigationId={row.investigationId} />
            <span className="related-investigation-dir">
              {t.inspector.mentionDirection[row.dirs.in && row.dirs.out ? 'both' : row.dirs.in ? 'in' : 'out']}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
}

/**
 * Every link the investigation's nodes cite, one row per URL with the nodes
 * citing it, so sources can be reviewed without opening each node. Links
 * cited only by filtered-out nodes are left out.
 */
function CitedLinks({ graph, visibleIds, seen }: { graph: HypothesisGraph; visibleIds: ReadonlySet<string>; seen: ReadonlyMap<string, number> }) {
  const { t } = useI18n();
  const [order, setOrder] = useState<LinkSort>(loadLinkSort);
  const cited = collectCitedLinks(Object.values(graph.nodes).sort(byNumericId))
    .map((link) => ({ ...link, nodeIds: link.nodeIds.filter((id) => visibleIds.has(id)) }))
    .filter((link) => link.nodeIds.length > 0);
  const links = sortCitedLinks(cited, order, graph.nodes, seen);
  if (links.length === 0) return null;
  return (
    <section className="cited-links" aria-label={t.inspector.citedLinks}>
      <div className="cited-links-head">
        <h3 className="panel-eyebrow">
          <Link2 className="icon-xs" />
          {t.inspector.citedLinks}
          <span className="related-nodes-count">{links.length}</span>
        </h3>
        <LinkSortMenu
          orders={LINK_SORTS}
          order={order}
          onChange={(next) => {
            setOrder(next);
            saveLinkSort(next);
          }}
        />
      </div>
      <ol className="ref-list">
        {links.map((link) => (
          <li key={link.url} className="cited-link">
            {/* Body links may name internal hosts, so only cited references ask the favicon service. */}
            <ReferenceCard reference={link} favicon={link.fromReferences} />
            <span className="cited-link-nodes" role="group" aria-label={t.inspector.citedBy}>
              {link.nodeIds.map((id) => (
                <NodeRefTag key={id} id={id} placement="left" />
              ))}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
