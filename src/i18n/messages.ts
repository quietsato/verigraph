import type { InvestigationPhase } from '../agent/scenarioRunner.ts';
import type { AnswerEvidenceWarning, EdgeRelation, HumanResponseOutcome, HypothesisStatus, NextActionStatus, NodeKind, Severity, StaleReason } from '../domain/types.ts';
import type { RequestTurn } from '../domain/requestHistory.ts';
import type { GraphEventType } from '../domain/events.ts';
import type { NodePatch } from '../domain/graphStore.ts';
import type { RequestKind } from '../components/eventSummary.ts';
import type { PresetReviewKind } from '../domain/presets.ts';
import type { AgentDecisionKind, AuditFindingKind } from '../domain/audit.ts';
import type { CleanUpOutcome, HerdrAgentStatus, InvestigationDisplayStatus } from '../domain/workspace.ts';
import type { StreamConnection } from '../sse/useGraphStream.ts';
import type { FeedbackFeature, InspectMetric, InspectTrigger, LaunchFailureReason, ServerUpdateResult, UiVariant } from '../sse/protocol.ts';
import type { LayoutDirection } from '../graph/direction.ts';
import type { FontScalePresetId, InputModePref, SlowModeStepMs } from '../layout/panelPrefs.ts';
import type { Theme } from '../theme/theme.ts';
import type { Locale } from './locale.ts';
import type { FocusReason } from '../pip/focusNode.ts';

/** Every user-facing UI string. Demo graph content lives in `demoContent.ts`. */
export interface Messages {
  documentTitle: string;
  header: {
    brandSub: string;
    languageGroup: string;
    switchToLight: string;
    switchToDark: string;
    inbox: string;
    /** Label of the inbox button while investigations wait on the user; n counts investigations, not questions. */
    inboxWithCount: (n: number) => string;
    inboxScope: string;
    inboxEmpty: string;
  };
  /** The project's critical user journeys, in the KPI panel. */
  journeys: {
    title: string;
    note: string;
    use: (reads: number, agentWrites: number, humanWrites: number, investigations: number, inspections: number) => string;
    metricsLabel: string;
    notMeasured: string;
    unknownMetric: (name: string) => string;
    metricUse: (uses: number, opportunities: number) => string;
    untied: (names: string[]) => string;
    empty: string;
    loadFailed: string;
    saveFailed: string;
    add: string;
    edit: string;
    up: string;
    down: string;
    archive: string;
    restore: string;
    archived: string;
    noBody: string;
    updated: (by: string, when: string) => string;
    byYou: string;
    newHeading: string;
    editHeading: (id: string) => string;
    titleLabel: string;
    titlePlaceholder: string;
    bodyLabel: string;
    bodyPlaceholder: string;
    save: string;
    cancel: string;
  };
  /** The steward's KPIs panel the header opens. */
  kpis: {
    open: string;
    close: string;
    title: string;
    period: string;
    days: (n: number) => string;
    all: string;
    error: string;
    adoption: string;
    adoptionPending: string;
    answerTime: string;
    answerTimeNote: (p90: string) => string;
    noAnswers: string;
    minutes: (n: number) => string;
    hours: (n: number) => string;
    answered: string;
    perDay: (n: number) => string;
    answeredNote: (total: number, days: number) => string;
    sinceChecked: string;
    /** `lists` of the `reviews` times changes were marked as seen were made with the list of changes opened. */
    sinceCheckedNote: (viewed: number, updated: number, lists: number, reviews: number) => string;
    noSinceReviews: string;
    uiCompare: string;
    uiVariants: Record<UiVariant, string>;
    uiUseNote: (uses: number, opens: number) => string;
    uiNotShown: string;
    newInvestigationNote: (opened: number) => string;
    eventCauseNote: string;
    answerFocusNote: (picked: number) => string;
    /** Under the canvas memo tiles: how often the form was opened from that entry. */
    memoFormNote: (opened: number) => string;
    /** Under the `@` tile: how often the node list was shown. */
    mentionNote: (shown: number) => string;
    draftBarNote: (sent: number) => string;
    kpiSectionNote: (opens: number, bySection: string) => string;
    delta: (points: number, days: number, good: boolean) => string;
    kpiDeltaNote: (used: number, opens: number) => string;
    kpiNoteNote: (used: number, opens: number) => string;
    sections: { people: string; agents: string; features: string; cost: string; watch: string };
    asksEndedUnseen: string;
    asksEndedUnseenNote: (unseen: number, ended: number, marks: number) => string;
    noAskMarks: string;
    /** Answers agents gave in the user's place. */
    proxyAnswers: string;
    kpiWatch: string;
    kpiWatchNote: (latest: string) => string;
    kpiWatchMemos: (acted: number, memos: number) => string;
    kpiWatchOpened: (opened: number, launched: number, settled: number, tokens: string | null) => string;
    noKpiWatch: string;
    nextStepAsks: string;
    nextStepAsksNote: (repeated: number) => string;
    noNextStepAsks: string;
    proxyAnswersNote: (overturned: number, unreviewed: number) => string;
    noProxyAnswers: string;
    /** Requests to an agent that it cleared with a result left on them. */
    requestResults: string;
    requestResultsNote: (recorded: number, closed: number) => string;
    noRequestResults: string;
    /** Requests held behind a question, sent on settle or withdrawal, that the agent closed without naming a node. */
    releasedEmpty: string;
    releasedEmptyNote: (empty: number, released: number) => string;
    noReleased: string;
    questionsSettled: string;
    questionsSettledNote: (settled: number, sentBack: number, waiting: number, settleTime: string | null) => string;
    questionsFreshEvidence: string;
    questionsFreshEvidenceNote: (fresh: number, answered: number) => string;
    questionsWithWrite: string;
    questionsWithWriteNote: (withWrite: number, answered: number) => string;
    questionsOverwritten: string;
    questionsOverwrittenNote: string;
    questionsReasked: string;
    questionsReaskedNote: (reasked: number, settled: number) => string;
    questionsOldestWaiting: string;
    questionsOldestWaitingNote: (waiting: number) => string;
    noQuestionsWaiting: string;
    noQuestionsSettled: string;
    graphReplySize: string;
    graphReplySizeNote: (reads: number, largest: string) => string;
    noGraphReads: string;
    presetsInGraphReads: string;
    presetsInGraphReadsNote: (fromHook: number) => string;
    workspaceTraffic: string;
    workspaceTrafficNote: (connected: string, total: string, patched: number) => string;
    noWorkspaceTraffic: string;
    graphChangeReads: string;
    graphChangeReadsNote: (changes: string, full: string, fullAfterSince: number) => string;
    graphTraffic: string;
    httpCompression: string;
    httpCompressionNote: (sent: string, raw: string, notModified: number) => string;
    noHttpTraffic: string;
    graphTrafficNote: (connected: string, total: string) => string;
    noGraphTraffic: string;
    callsPerRequest: string;
    callsPerRequestNote: (requests: number) => string;
    noRequestCalls: string;
    noQuestions: string;
    multiPick: string;
    multiPickNote: (several: number, answered: number) => string;
    leftovers: string;
    leftoversNote: (appeared: number, gone: number, seen: number) => string;
    processesLinked: string;
    processesLinkedNote: (reads: number) => string;
    noMultiPick: string;
    singlePickTextOnly: string;
    singlePickTextOnlyNote: (textOnly: number, answered: number) => string;
    noSinglePick: string;
    /** PR questions the gate spared the user. */
    prGate: string;
    prGateNote: (blocked: number, missed: number) => string;
    noPrGate: string;
    /** verigraph-cli structure-diff runs and how many of their images reached evidence. */
    structureDiff: string;
    structureDiffNote: (drawn: number, pasted: number, off: number, medianMs: number | null) => string;
    noStructureDiff: string;
    /** Deterministic graph invariant checks on writes. */
    invariants: string;
    invariantsNote: (warned: number, blocked: number, overridden: number, medianMs: number | null) => string;
    invariantsRetracted: (n: number) => string;
    noInvariants: string;
    invariantSelfCorrection: string;
    invariantSelfCorrectionNote: (resolved: number, triggered: number, oneTurn: number, medianWrites: number | null) => string;
    noInvariantSelfCorrection: string;
    invariantByCode: string;
    invariantRule: string;
    invariantTriggers: string;
    /** Decision audit runs and LLM cost. */
    decisionAudit: string;
    decisionAuditNote: (cost: string, judged: number, doubtful: number, violation: number) => string;
    noDecisionAudit: string;
    launches: string;
    oneClick: string;
    oneClickNote: (started: number, created: number, quickTasks: number, blocked: number) => string;
    noCreates: string;
    launchFailed: string;
    launchFailedNote: (reasons: string, recovered: number) => string;
    noLaunches: string;
    noFailures: string;
    launchReasons: Record<LaunchFailureReason, string>;
    customOptions: string;
    customOptionsNote: (custom: number, started: number) => string;
    noStarts: string;
    eventDiffNote: string;
    eventViewNote: (opened: number) => string;
    rowMovedNote: (opened: number) => string;
    markdownExportNote: (opened: number) => string;
    markdownReplyNote: (checked: number) => string;
    markdownDiffNote: (copies: number, percent: number | null) => string;
    inboxRowNote: (opened: number) => string;
    rowPinNote: (pinned: number) => string;
    sidebarFilterNote: (filtered: number) => string;
    labelFilterNote: (clicked: number) => string;
    statusFilterNote: (picked: number) => string;
    featureFeedback: string;
    featureFeedbackNote: string;
    noFeatureFeedback: string;
    feedbackFeature: string;
    feedbackGood: string;
    feedbackBad: string;
    /** How often the list of changes was judged, out of the reviews in which it was opened. */
    feedbackSinceRate: (pressed: number, lists: number) => string;
    feedbackNotes: string;
    inspections: string;
    inspectionsNote: (runs: number) => string;
    /** Section: how large Claude Code's requests were on the server's machine, per model. */
    tokenHealth: string;
    tokenHealthNote: string;
    /** Percentages of the weekly limit: used, of the week gone by, and used at the reset at this pace. */
    weekPace: (used: number, elapsed: number, projected: number) => string;
    noTokenHealth: string;
    tokenPeriods: Record<'day' | 'week', string>;
    tokenModel: string;
    tokenCalls: string;
    tokenContext: string;
    tokenLarge: string;
    /** Table: the sessions that used the most tokens in the last 24 hours. */
    tokenSessions: string;
    tokenPlace: string;
    tokenShare: string;
    tokenLast: string;
    /** Spoken name of the mark on a session whose average context is over 200K. */
    tokenLargeSession: string;
    /** Percent of the last 24 hours' tokens used by sessions averaging over 200K context. */
    tokenHeavyShare: (percent: number) => string;
    tokenTotal: string;
    noInspections: string;
    inspectionsSummary: (inspected: number, opened: number, acted: number, tokens: string) => string;
    inspectionMetric: string;
    inspectionReason: string;
    inspectionCounts: string;
    inspectMetrics: Record<InspectMetric, string>;
    inspectReasons: Record<InspectTrigger['reason'], string>;
    tokens: string;
    tokensNote: (cost: string, draftPercent: number, modelPercent: number, auditPercent: number, draftMax: string) => string;
    writerCost: string;
    writerCostNote: (tokens: string, sessions: number, foundPercent: number, unpriced: string) => string;
    noWriterCost: string;
    writerCostByInvestigation: string;
    writerCostInvestigation: string;
    writerCostAmount: string;
    writerCostShare: string;
    writerCostOthers: (count: number) => string;
    writerCostUnpriced: string;
    costRate: (rate: string) => string;
    writerCostListUse: (opened: number, shown: number) => string;
    byKind: string;
    byKindLegend: string;
    noKinds: string;
    kind: string;
    compared: string;
    draftMatched: string;
    firstMatched: string;
    ahead: string;
    notAhead: string;
    kinds: { merge: string; pr: string; choice: string; other: string };
  };
  /** The header's gauge of Claude Code's usage limits and its popover. */
  /** The header warning about the server's disk. `free` is a size such as "7.4 GiB", undefined when it could not be read. */
  disk: {
    level: Record<'ok' | 'warning' | 'critical', (free: string | undefined) => string>;
    lostWrites: (count: number) => string;
  };
  usage: {
    title: string;
    fiveHour: string;
    sevenDay: string;
    /** A time span, as "1 時間 48 分": a colon would read as a clock time next to the reset time. */
    duration: (hours: number, minutes: number) => string;
    /** Time left until the reset, in the header gauge. Names the reset, or it reads as time left until the limit. */
    remaining: (time: string) => string;
    /** `remaining` is left out for the 7-day window, whose date says enough. */
    resetsAt: (clock: string, remaining?: string) => string;
    /** When the limit runs out at the current pace, before the reset. */
    fullAt: (clock: string) => string;
    lasts: string;
    reached: string;
    /** The reset time has passed, so the value no longer holds. */
    reset: string;
    /** When the status line wrote the values, as a relative time. */
    measured: (ago: string) => string;
  };
  network: {
    /** Banner on this machine's page while other machines are refused. */
    untrusted: string;
    /** The same, when the network cannot be told apart, e.g. offline: it cannot be trusted then. */
    unidentified: string;
    nameLabel: string;
    namePlaceholder: string;
    trust: string;
    trustFailed: string;
    /** Server popover. */
    title: string;
    stateTrusted: string;
    stateUntrusted: string;
    none: string;
    current: string;
    /** Stops trusting one; it moves to the section below, where it can be trusted again. */
    remove: (name: string) => string;
    archivedTitle: string;
    restore: (name: string) => string;
    deletePermanently: (name: string) => string;
    confirmDelete: (name: string) => string;
    cancel: string;
    confirm: string;
  };
  search: {
    /** Header button; the shortcut is part of the tooltip. */
    open: string;
    title: string;
    placeholder: string;
    /** Shown before anything is typed: what is searched and how terms combine. */
    hint: string;
    noResults: string;
    /** Matches beyond those listed under one investigation. */
    moreHits: (n: number) => string;
    /** Accessible name of the icon on a row matching the investigation title. */
    investigationTitle: string;
    memo: string;
    close: string;
    /** Footer hints for the arrow keys and Enter. */
    keyMove: string;
    keyOpen: string;
    /** Announced to screen readers when results arrive; n counts investigations. */
    resultCount: (n: number) => string;
    /** Name of the group of mode toggles beside the input. */
    modes: string;
    fuzzy: string;
    regex: string;
    /** Tooltips of the mode toggles; the shortcut is part of them. */
    fuzzyTitle: string;
    regexTitle: string;
    /** Shown instead of `hint` before anything is typed in that mode. */
    fuzzyHint: string;
    regexHint: string;
    /** The reason comes from the JavaScript engine and stays in English. */
    invalidPattern: (reason: string) => string;
    patternTimeout: string;
  };
  kind: Record<NodeKind, string>;
  /** Kind label for a hypothesis framed as an adverse risk (`risk: true`). */
  riskLabel: string;
  /** Keyboard chord that submits a form. */
  submitHint: string;
  kindPlural: Record<NodeKind, string>;
  status: Record<HypothesisStatus, string>;
  actionStatus: Record<NextActionStatus, string>;
  severity: Record<Severity, string>;
  relation: Record<EdgeRelation, string>;
  /** Label for a `concludes` edge whose source hypothesis is `invalidated` (ruled-out confirmation). */
  relationConcludesRuledOut: string;
  relationConcludesRuledOutWithLabel: (label: string) => string;
  /** Label for a `concludes` edge whose source hypothesis is `inconclusive` (uncertain / violet). */
  relationConcludesInconclusive: string;
  relationConcludesInconclusiveWithLabel: (label: string) => string;
  phase: Record<InvestigationPhase, string>;
  phaseLabel: (letter: string, name: string) => string;
  evidence: {
    supports: string;
    refutes: string;
    supportingCount: (n: number) => string;
    refutingCount: (n: number) => string;
    evidenceCounts: (supports: number, refutes: number) => string;
    noEvidence: string;
    /** Badge for evidence attached to several hypotheses. */
    sharedHyps: (n: number) => string;
    sharedHypsTitle: (n: number) => string;
    attachedList: string;
    selectEvidence: (id: string) => string;
    /** Withdrawn evidence: kept in the graph, no longer counted as support or refutation. */
    retracted: string;
    retractedTitle: (reason?: string) => string;
    retractedNoReason: string;
  };
  workspace: {
    loading: string;
    unavailable: string;
    projects: string;
    investigations: string;
    newProject: string;
    newInvestigation: string;
    projectNamePlaceholder: string;
    investigationTitlePlaceholder: string;
    startInvestigation: string;
    /** The new investigation form's main button where agents can start: creates it and starts one. */
    startWithAgent: string;
    createOnly: string;
    /** Toggles the new session's settings under the new investigation form. */
    agentSettings: string;
    create: string;
    cancel: string;
    moreActions: (title: string) => string;
    pinnedSection: string;
    filterInvestigations: string;
    noFilterMatch: string;
    /** The status filter's button; `shown` lists the picked statuses, empty when every one shows. */
    statusFilter: (shown: string) => string;
    statusFilterAll: string;
    quickTask: {
      placeholder: string;
      start: string;
      notPr: string;
      noTask: (repo: string) => string;
      ambiguous: string;
      noProject: (id: string) => string;
      opened: string;
      launchFailed: string;
      /** Beside a task in the settings. */
      launches: (count: number) => string;
    };
    pinInvestigation: string;
    editLabels: string;
    labelsInput: string;
    labelsPlaceholder: string;
    filterByLabel: (label: string) => string;
    unpinInvestigation: string;
    investigationCount: (n: number) => string;
    nodeCount: (n: number) => string;
    noInvestigations: string;
    status: Record<InvestigationDisplayStatus, string>;
    changeStatus: (next: string) => string;
    archive: string;
    unarchive: string;
    bulkActions: string;
    selectedCount: (n: number) => string;
    bulkResolve: string;
    bulkReopen: string;
    bulkResolveShort: string;
    bulkReopenShort: string;
    bulkClear: string;
    archivedInvestigations: (count: number) => string;
    archivedProjects: (count: number) => string;
    updatedWhileArchived: (relative: string) => string;
    archivedUpdatedCount: (count: number) => string;
    demo: string;
    newInvestigationIn: (project: string) => string;
    expandProject: (name: string) => string;
    collapseProject: (name: string) => string;
    breadcrumbOpenSidebar: (project: string, investigation: string) => string;
    breadcrumbShowInSidebar: (project: string, investigation: string) => string;
    copyIds: string;
    copyAllIds: string;
    copyInvestigationId: string;
    copyProjectId: string;
    copyNodeId: string;
    copiedAllIds: string;
    copiedInvestigationId: (id: string) => string;
    copiedProjectId: (id: string) => string;
    copiedNodeId: (id: string) => string;
    exportMarkdown: string;
    copyAsMarkdown: string;
    copyMarkdownFull: string;
    copyMarkdownDiff: (changes: number) => string;
    noMarkdownChanges: string;
    copiedMarkdownDiff: (chars: number, fullChars: number) => string;
    viewAsMarkdown: string;
    downloadMarkdown: string;
    selectAllMarkdown: string;
    closeMarkdownPreview: string;
    exportMarkdownDetail: string;
    exportMarkdownSummary: string;
    exportMarkdownFull: string;
    exportMarkdownSummaryHint: string;
    exportMarkdownFullHint: string;
    exportMarkdownMermaid: string;
    exportMarkdownReply: string;
    exportMarkdownReplyHint: string;
    pasteReply: string;
    pasteReplyHint: string;
    replyText: string;
    replyAgent: string;
    replyAgentPlaceholder: string;
    checkReply: string;
    applyReply: string;
    replyProblems: string;
    copyFixRequest: string;
    fixRequestCopied: string;
    replyChanges: (count: number) => string;
    replyNoChanges: string;
    replyDuplicate: string;
    replyOperation: (index: number, message: string) => string;
    replyAdd: string;
    replyStatusChange: (status: string) => string;
    replyApplied: (count: number) => string;
    replyFailed: string;
    exportMarkdownStats: (nodes: number, chars: number) => string;
    copiedMarkdown: (chars: number) => string;
    copyFallbackOpened: string;
    copyMarkdownFromMenuFailed: string;
    fetchMarkdownFailed: string;
    downloadedMarkdown: (filename: string) => string;
    nodeMenu: (id: string) => string;
    sortLabel: string;
    /** The "…" button and menu in the sidebar header that hold sort order, grouping and docking. */
    viewOptions: string;
    sortOrder: Record<'updated' | 'name' | 'created', string>;
    groupByProject: string;
    lastDagUpdate: (relative: string) => string;
  };
  rename: {
    node: string;
    project: string;
    investigation: string;
    nodeInput: string;
    projectInput: string;
    investigationInput: string;
    save: string;
    cancel: string;
    hint: string;
    failed: string;
  };
  layout: {
    /** Bottom tab bar on narrow screens, switching between the overview panel and the graph. */
    compactTabs: string;
    compactProjects: string;
    compactOverview: string;
    compactGraph: string;
    openLeftSidebar: string;
    closeLeftSidebar: string;
    openRightPanel: string;
    closeRightPanel: string;
    resizeLeftSidebar: string;
    resizeRightPanel: string;
    resizeDetailsColumns: string;
    resizeOverviewSplit: string;
    resizePanelHeight: string;
    panelDock: string;
    viewOptions: string;
    /** Short item labels in the view options menu; the longer descriptions stay in the tooltips. */
    viewMenu: { layout: string; show: string; position: string; layouts: Record<'single' | 'split' | 'tabs', string>; overview: string; events: string; dock: Record<'right' | 'bottom' | 'top' | 'float', string>; window: string };
    popOut: string;
    popIn: string;
    dock: Record<'right' | 'bottom' | 'top' | 'float', string>;
    overviewSplit: string;
    /** Why the overview split toggle is disabled. */
    overviewSplitTooNarrow: string;
    eventsSplit: string;
    eventsSplitHide: string;
    eventsSplitTooShort: string;
    detailsLayout: string;
    detailsLayouts: Record<'single' | 'split' | 'tabs', string>;
    /** Why the two-column button is disabled. */
    detailsLayoutTooNarrow: string;
    /** Tabs inside the node details in the tabbed layout. */
    detailsTabs: string;
    detailsTab: Record<'overview' | 'verification', string>;
    moveFloatingPanel: string;
    pinLeftSidebar: string;
  };
  settings: {
    open: string;
    title: string;
    close: string;
    fontSection: string;
    fontSizeLabel: string;
    fontPresetsLabel: string;
    fontPreset: Record<FontScalePresetId, string>;
    fontSliderLabel: string;
    fontFamilySection: string;
    fontFamilySans: string;
    fontFamilyMono: string;
    fontFamilyDefault: string;
    fontFamilyNoMatch: string;
    fontFamilyLoadAll: string;
    reset: string;
    previewLabel: string;
    previewTitle: string;
    previewSummary: string;
    displaySection: string;
    categoriesLabel: string;
    searchLabel: string;
    searchPlaceholder: string;
    searchEmpty: string;
    resetItem: string;
    category: Record<'appearance' | 'canvas' | 'input' | 'code' | 'integrations', string>;
    themeLabel: string;
    theme: Record<Theme, string>;
    languageLabel: string;
    currencyLabel: string;
    jpyRateLabel: string;
    directionLabel: string;
    direction: Record<LayoutDirection, string>;
    inputModeLabel: string;
    inputMode: Record<InputModePref, string>;
    canvasHoverPreviewLabel: string;
    followLatestLabel: string;
    slowModeStepLabel: string;
    slowModeStep: Record<SlowModeStepMs, string>;
    codeWrapLabel: string;
    codeHighlightLabel: string;
    toggle: Record<'on' | 'off', string>;
    /** The herdr section: per herdr session, whether Verigraph reads its agents and may type into them. */
    herdr: {
      section: string;
      description: string;
      mode: Record<'off' | 'watch' | 'send', string>;
      kind: Record<'session' | 'machine', string>;
      /** A session that is not running, or a machine that is disabled. */
      unavailable: Record<'session' | 'machine', string>;
      readOnly: string;
      saveFailed: string;
    };
    /** Whether the header shows Claude Code's usage limits, which the status line writes only while this is on. */
    usage: {
      section: string;
      description: string;
      label: string;
      /** On, but no session has written values yet. */
      waiting: string;
      readOnly: string;
      saveFailed: string;
    };
    /** Switches the user's own notification and read-aloud scripts check. */
    alerts: {
      section: string;
      description: string;
      notifications: string;
      speech: string;
      readOnly: string;
      saveFailed: string;
    };
    /** The "Graph invariants (Beta)" switch. */
    invariants: {
      section: string;
      description: string;
      enabled: string;
      rules: string;
      fixedByEnv: string;
      modeOff: string;
      modeEnforce: string;
      readOnly: string;
      saveFailed: string;
    };
    /** What the server does on its own, applied without a restart. */
    behavior: {
      section: string;
      description: string;
      autoPokeMinutes: { label: string; help: string };
      nextStepAskMinutes: { label: string; help: string };
      presetExtractHours: { label: string; help: string };
      invariantsMode: { label: string; help: string; modes: Record<'off' | 'warn' | 'enforce', string> };
      resourceKpiProject: { label: string; help: string; none: string };
      /** {env} is the environment variable that fixes the setting. */
      locked: string;
      wholeNumber: string;
      saved: string;
      readOnly: string;
      saveFailed: string;
    };
    /** Saved ways to start an agent, edited as one list. */
    /** The PR gate of one project. */
    kpiWatch: {
      section: string;
      description: string;
      project: string;
      target: string;
      none: string;
      saved: string;
      cleared: string;
      readOnly: string;
      new: string;
      newNoServer: string;
      server: string;
      launching: string;
    };
    prGate: {
      section: string;
      description: string;
      project: string;
      enabled: string;
      checkId: string;
      checkTitle: string;
      checkWhen: string;
      checkWhenAlways: string;
      optional: string;
      needsImage: string;
      add: string;
      save: string;
      saved: string;
      turnedOn: string;
      turnedOff: string;
      readOnly: string;
      structureDiff: string;
      structureDiffNote: string;
      structureDiffOn: string;
      structureDiffOff: string;
    };
    quickTasks: {
      section: string;
      description: string;
      add: string;
      name: string;
      input: string;
      inputs: Record<'none' | 'pr', string>;
      repo: string;
      title: string;
      prompt: string;
      variables: string;
      project: string;
      modelDefault: string;
      enabled: string;
      save: string;
      saved: string;
      saveFailed: string;
      readOnly: string;
      defaultName: string;
      defaultPrompt: string;
    };
    /** What picks the model when the launch form says auto. */
    modelJudge: {
      section: string;
      description: string;
      label: string;
      judges: Record<'haiku' | 'jev', string>;
      /** Always shown: choosing Jev sends text off this machine. */
      external: string;
      noKey: string;
      /** Jev is saved but the server has no key, so it judges with Haiku. */
      fallback: string;
      readOnly: string;
      saveFailed: string;
    };
  };
  /** Auto-follow of the most recently updated node, shared by the canvas toggle and the settings. */
  follow: {
    /** Stable accessible name; `aria-pressed` carries the on/off state. */
    ariaLabel: string;
    enableTitle: string;
    disableTitle: string;
  };
  /** Good and bad buttons placed on a feature. */
  feedback: {
    /** Names the feature being judged, so the reader knows what the buttons are about. */
    question: Record<FeedbackFeature, string>;
    /** Shown in place of the question once one was pressed. */
    thanks: string;
    /** Shown once the note was sent. */
    noteSent: string;
    good: string;
    bad: string;
    /** The optional note after pressing bad. */
    noteLabel: string;
    send: string;
    feature: Record<FeedbackFeature, string>;
  };
  /** What changed since the reader last marked the investigation as seen, so a reader who looked away finds it again. */
  since: {
    region: string;
    markSeen: string;
    /** Opens and closes the list of every change, read in one place. */
    showList: string;
    hideList: string;
    /** Marks a node in that list that did not exist at the last check. */
    addedOne: string;
    /** Tooltip of a title in that list: pressing it selects the node on the canvas. */
    showNode: string;
    added: (count: number) => string;
    updated: (count: number) => string;
    diff: string;
    /** Read out for the mark that stands for unchanged text left out of a diff. */
    folded: string;
    /** Every key a node update may patch, so an update row never shows a raw key. */
    field: Record<keyof NodePatch, string>;
  };
  /** Slow mode: streamed writes are shown one at a time instead of as they arrive. */
  slowMode: {
    ariaLabel: string;
    enableTitle: string;
    disableTitle: string;
    /** Held-back writes; the button shows them all at once. */
    backlog: (count: number) => string;
    flushTitle: string;
  };
  /** Always-on-top status card in a Document Picture-in-Picture window. */
  pip: {
    open: string;
    close: string;
    backToTab: string;
    lastWrite: (relative: string) => string;
    empty: string;
    recent: string;
    reason: Record<FocusReason, string>;
    /** Heading of the other investigations waiting on someone, shown above the card. */
    waiting: string;
    moreWaiting: (n: number) => string;
  };
  sessions: {
    count: (n: number) => string;
    title: string;
    writes: (n: number) => string;
    lastSeen: (relative: string) => string;
  };
  /** Agents in herdr panes working on an investigation. */
  herdr: {
    status: Record<HerdrAgentStatus, string>;
    /** Badge label: the status shown, and how many agents there are when more than one. */
    badge: (status: string, n: number) => string;
    /** Agent's-turn pill: answers, requests or memos wait while the agent is idle or done. */
    stalled: string;
    unnamed: string;
    /** Under the investigation's title: how full the agent's context is. */
    context: (percent: number) => string;
    /** After the context: the tokens the session used so far, already shortened like "1.23M". */
    tokens: (count: string) => string;
    /** Tooltip of the agent's usage: the model id, the context in words and the full token count. */
    usageTitle: (percent: string, tokens: string, model: string) => string;
    /** Menu item that tells the idle agents whose turn it is to read the graph. */
    poke: string;
    /** Toast after a poke: how many agents were told, and why the others were not. */
    poked: (sent: number, skipped: readonly string[]) => string;
    /** Menu item of a resolved or archived investigation that closes its assignee's herdr workspace, removing its linked worktree if any. */
    cleanUp: string;
    /** Toast after a clean up, by `CleanUpOutcome`. */
    cleanedUp: Record<CleanUpOutcome, string>;
    /** Menu item that writes a question as a memo and nudges the agent to read it. */
    ask: string;
    askInput: string;
    askPlaceholder: string;
    askSubmit: string;
    /** Memo text: marks it as a question, so the agent answers in the memo's note rather than adding nodes. */
    askMemo: (question: string) => string;
    /** Toast after a question: it is saved as a memo either way; how many agents were told. */
    asked: (sent: number, skipped: readonly string[]) => string;
    /** Another machine, and the server has no agent view password. */
    sendLocalOnly: string;
    /** Menu item for the emergency stop: Esc in the agents, and nothing sent to them until resumed. */
    stop: string;
    /** Toast after a stop: how many agents got Esc, and why the others did not. */
    stopped: (sent: number, skipped: readonly string[]) => string;
    /** Header button and the heading of its list: stop the agents of every investigation the user leaves checked. */
    stopAll: string;
    /** Header button and heading for process trees whose parent exited; the button's name counts them. */
    leftovers: (count: number) => string;
    /** The button's name while some trees run in deleted worktrees: those are what it counts. */
    leftoversDeleted: (count: number) => string;
    leftoversHint: string;
    leftoversMeta: (mb: number, processes: number, pid: number) => string;
    /** How long ago the tree's root process started. */
    leftoversAge: (ms: number) => string;
    /** Tooltip of the mark on a tree whose working directory was moved to the Trash or removed. */
    leftoversDeletedMark: string;
    leftoversStop: (n: number) => string;
    leftoversStopped: (n: number) => string;
    /** Header button and heading of the panel with CPU and memory per investigation and the trees left running. */
    processes: string;
    processesHint: string;
    processesUnlinked: string;
    processesMeta: (mb: number, cpu: number, processes: number) => string;
    /** One line of totals per kind, such as `claude 3,200 MB`. */
    processesKinds: (list: string) => string;
    /** The kind for processes under an agent that are none of the named kinds. */
    processesOther: string;
    stopAllHint: string;
    stopAllLoading: string;
    stopAllEmpty: string;
    /** Under an investigation whose agent runs outside a worktree, so it starts unchecked; the second once the user checks it. */
    stopAllOutside: string;
    stopAllOutsideChecked: string;
    stopAllSubmit: (n: number) => string;
    stopAllCancel: string;
    /** Menu item that also ends the assignee's process; asks first. */
    terminate: string;
    terminateConfirm: string;
    terminateSubmit: string;
    resume: string;
    /** Header button that moves herdr to the assignee's terminal, and its toasts. */
    focus: string;
    focused: (raised: boolean) => string;
    focusFailed: (reason: string) => string;
    /** Toast after resuming: whether the ended agent was started again. */
    resumed: (restarted: boolean) => string;
    /** Pill on a stopped investigation, and its tooltip. */
    stoppedPill: string;
    terminatedPill: string;
    stoppedTitle: (terminated: boolean) => string;
    /** Menu items that take an investigation out of the steward's scope and put it back, and the row mark's tooltip. */
    stewardOptOut: string;
    /** Under the menu item that turns it off: what stops. */
    stewardOptOutHint: string;
    stewardOptIn: string;
    stewardOptedOut: string;
    /** The row mark's name for screen readers; the tooltip carries the rest. */
    stewardOptedOutShort: string;
    /** Project row: how many agents of the project are in one status. */
    count: (status: string, n: number) => string;
    /** Row menu heading over the herdr agents no investigation has yet. */
    linkAgent: string;
    /** The same heading when the investigation already has an agent, which a pick replaces. */
    switchAgent: string;
    noLinkableAgents: string;
    unlinkAgent: string;
    /** Placeholder of the search field in the agent picker. */
    searchAgents: string;
    noMatchingAgents: string;
    /** Under the row menu's link item: the agent in charge now. */
    currentAgent: (name: string) => string;
    /** Agent picker item and the heading of its form: start a new claude in herdr in charge of the investigation. */
    launchAgent: string;
    launchTarget: string;
    launchDir: string;
    /** Checkbox: start in a new git worktree herdr names, instead of the directory itself. */
    launchWorktree: string;
    launchModel: string;
    launchAntigravityHint: string;
    launchModels: Record<'auto' | 'sonnet' | 'opus' | 'fable' | 'antigravity', string>;
    /** Under the model choice while "auto" waits for the judgment. */
    launchModelJudging: string;
    /** Under the model choice once "auto" is judged, before the judge's one-sentence reason. */
    launchModelSuggested: (model: string) => string;
    /** Under the model choice when the judge failed and the default model is used. */
    launchModelFallback: (model: string) => string;
    launchSubmit: string;
    /** Button in the form's heading that goes back to the list of agents. */
    launchBack: string;
    launchChecking: string;
    launchSummaryNoDir: string;
    launchDirPlaceholder: string;
    launchLocalOnly: string;
    launchNoTarget: string;
    /** One-click start found no directory the project's agents use. */
    launchNoDir: string;
    /** One-click start needs the login the launch form asks for. */
    launchLoginFirst: string;
    /** "auto" in the settings of an investigation not created yet: its objective is not there to judge. */
    launchModelAfterCreate: string;
    launchResume: string;
    launchNew: string;
    /** The session to resume: a short id, its directory and when it last wrote, already formatted. */
    launchResumeDetail: (id: string, ago: string) => string;
    launchResumeSubmit: string;
    launchResumeRunning: string;
    launchResumeMissing: string;
    launchResumeRecent: string;
    /** Toast once the agent runs; `blocked` when it waits in a startup dialog in herdr. */
    launched: (name: string, blocked: boolean) => string;
  };
  stream: {
    toolbar: string;
    connection: Record<StreamConnection, string>;
    /** The server status button in the header and the popover it opens. */
    server: {
      button: (state: string) => string;
      /** The button's name when the page was built from other code than the server runs. */
      staleButton: (state: string) => string;
      title: string;
      status: string;
      version: string;
      pageVersion: string;
      reload: string;
      startedAt: string;
      serverUrl: string;
      mcpUrl: string;
      copyMcpUrl: string;
      copiedMcpUrl: string;
      graphVersion: string;
      lastEvent: string;
      sseConnections: string;
      allowedHosts: string;
      anyIpAddress: string;
      error: string;
      updateRow: string;
      update: string;
      updating: string;
      updateResult: (result: ServerUpdateResult) => string;
    };
    playback: string;
    play: string;
    replay: string;
    pause: string;
    step: string;
    runAll: string;
    reset: string;
    resetTitle: string;
    playTitle: string;
    replayTitle: string;
    nextStep: (title: string) => string;
    complete: string;
    duplicates: (n: number) => string;
    ignoredTitle: (n: number) => string;
    playing: string;
  };
  filter: {
    toolbar: string;
    kind: string;
    status: string;
    /** Chip tooltip: a click shows only this option, a modifier click adds or removes it. */
    onlyChip: (label: string) => string;
    searchPlaceholder: string;
    searchLabel: string;
    clearSearch: string;
    reset: string;
    resetTitle: string;
    visibleTitle: string;
    session: string;
    allSessions: string;
    /** Heading of the hypothesis status group inside the filter popover. */
    hypothesisStatus: string;
    /** Label of the button that opens the filter popover. */
    openFilters: string;
    filtersTitle: string;
    activeCount: (count: number) => string;
    /** One-click toggle for invalidated hypotheses beside the filters button. */
    hideInvalidated: string;
    hideInvalidatedTitle: string;
    showInvalidatedTitle: string;
    /** Summary chip text for a hidden kind or status. */
    hiddenChip: (label: string) => string;
    sessionChip: (label: string) => string;
    removeFilter: (label: string) => string;
  };
  canvas: {
    /** Names React Flow gives its built-in controls, minimap and nodes for screen readers. */
    flowAria: { controls: string; zoomIn: string; zoomOut: string; minimap: string; node: string };
    noMatchTitle: string;
    noMatchHint: string;
    layoutFailed: string;
    showMiniMap: string;
    hideMiniMap: string;
    /** Accessible name of the quick-fit flyout group. */
    fitModesLabel: string;
    /** Short quick-fit labels shown next to the flyout icons. */
    fitMode: Record<'all' | 'width' | 'height', string>;
    /** Full quick-fit action names used as tooltips and accessible names. */
    fitModeTitle: Record<'all' | 'width' | 'height', string>;
    direction: Record<'RIGHT' | 'DOWN', string>;
    directionTitle: (current: string) => string;
    expandEvidence: string;
    /** Touch-mode menu that holds the view toggles beyond zoom and fit. */
    moreControls: string;
    /** Item labels in that menu, shorter than the toolbar's tooltips. */
    moreMenu: { follow: string; slow: string; direction: Record<'RIGHT' | 'DOWN', string>; expandEvidence: string };
    attachEvidence: string;
    help: string;
    kinds: string;
    /** One-line meaning of each node kind, shown in the help legend. */
    kindHint: Record<NodeKind, string>;
    legend: string;
    /** One-line meaning of each relation, shown in the help legend. */
    relationHint: Record<EdgeRelation, string>;
    relationHintRuledOut: string;
    relationHintInconclusive: string;
    statuses: string;
    tips: string;
    tipsText: string;
  };
  panel: {
    tabs: string;
    details: string;
    events: (n: number) => string;
    /** `n` is the number of memos waiting for an agent. */
    memos: (n: number) => string;
    screen: string;
  };
  inspector: {
    panel: string;
    overview: string;
    nodes: string;
    edges: string;
    distribution: string;
    keyHypotheses: string;
    keyHypothesesEmpty: string;
    conclusions: string;
    concludedFrom: string;
    nextActions: string;
    proposedFrom: string;
    selectHint: string;
    close: string;
    hidden: string;
    evidenceCounts: string;
    source: string;
    updated: string;
    summary: string;
    references: string;
    referencesEmpty: string;
    openReference: (title: string) => string;
    /** Pill beside a GitHub pull request or issue link. */
    githubState: Record<'open' | 'draft' | 'merged' | 'closed', string>;
    githubKind: Record<'pull' | 'issue', string>;
    /** Button beside that pill that asks GitHub again, past the server's cache: tooltip, and the name naming the link. */
    refreshGithubState: string;
    refreshGithubStateOf: (title: string) => string;
    detail: {
      title: string;
      empty: string;
    };
    /** Inspector section listing the evidence attached to a hypothesis or next action in full. */
    evidenceDetails: string;
    /** Bottom section of the node inspector: neighbours grouped by relation and direction. */
    relatedNodes: string;
    /** Order of the related node chips; the button shows the current one. */
    relatedSort: { id: string; updated: string };
    /** Tooltip of the order button, keyed by the order a click switches to. */
    relatedSortSwitch: { id: string; updated: string };
    /** Order menu of the Links list and of a node's References; the button shows the current one. */
    linkSort: Record<'written' | 'cited' | 'added' | 'updated', string>;
    /** Accessible name and tooltip of that order button. */
    linkSortLabel: string;
    /** Tooltip on the updated order: whose update it goes by. */
    linkSortUpdatedHint: string;
    /** Group heading per relation, seen from the selected node: `in` for incoming edges, `out` for outgoing. */
    relatedGroup: { in: Record<EdgeRelation, string>; out: Record<EdgeRelation, string> };
    /** Toggle that expands the node-kind and status counts under the overview stats strip. */
    breakdown: string;
    symptoms: string;
    /** Overview section listing every link the nodes cite, from references and Markdown bodies. */
    citedLinks: string;
    /** Overview section listing investigations linked to this one by mentions in node text. */
    relatedInvestigations: string;
    /** Which way the mentions go between this investigation and a related one. */
    mentionDirection: { in: string; out: string; both: string };
    /** Node details section listing nodes of other investigations that mention this node. */
    mentionedFrom: string;
    /** Accessible label for the node tags under one cited link. */
    citedBy: string;
    none: string;
    createdBy: (label: string) => string;
    updatedBy: (label: string) => string;
    contributors: string;
    /** Copies the shell command that reopens the client conversation behind a contributor. */
    copyResume: (label: string) => string;
    resumeCopied: string;
  };
  markdown: {
    copyCode: string;
    copied: string;
    copyCodeLabel: (lang: string) => string;
    wrapCode: string;
    /** Stable accessible name of the per-block toggle; `aria-pressed` carries the on/off state. */
    highlightCode: string;
    imagePlaceholder: (alt: string) => string;
    imageUntitled: string;
    zoomImage: string;
    closeImage: string;
    imageViewer: string;
    imageBroken: string;
    imageBlocked: (alt: string) => string;
  };
  emptyState: {
    eyebrow: string;
    title: string;
    hint: (incidentId: string, total: number) => string;
    start: string;
    stepOnce: string;
    runFull: string;
    waitingBefore: string;
    waitingAfter: string;
    agentEyebrow: string;
    agentTitle: string;
    agentHint: (title: string) => string;
  };
  eventLog: {
    region: string;
    title: string;
    meta: (received: number, ignored: number, shown: number) => string;
    empty: string;
    select: (id: string) => string;
    actorTitle: (label: string) => string;
    typeFilter: string;
    allTypes: string;
    /** Shown under the totals while a filter hides some events. */
    filtered: (shown: number, total: number) => string;
    /** Toggle that keeps only the selected node's events; `null` when nothing is selected. */
    selectedOnly: (id: string | null) => string;
    milestones: string;
    oldestFirst: string;
    showField: (field: string) => string;
    noMatch: string;
    /** The section in a node's details that lists that node's events. */
    nodeHistory: string;
  };
  /** Event type names for the icon's tooltip and accessible name. */
  eventType: Record<GraphEventType, string>;
  events: {
    snapshot: (nodes: number, edges: number, version: number) => string;
    updated: string;
    /** Updates that only set or cleared the outdated mark, folded into one line per write. */
    markedOutdated: (nodeIds: readonly string[]) => string;
    clearedOutdated: (nodeIds: readonly string[]) => string;
    /** Nodes one write marked outdated and cleared again, so they end as they began. */
    markedThenClearedOutdated: (nodeIds: readonly string[]) => string;
    /** What an update that set or cleared a request did. */
    update: Record<RequestKind, string>;
    memoAdded: (memoId: string, firstLine: string) => string;
    memoDrafted: (memoId: string, firstLine: string) => string;
    draftsSent: (n: number) => string;
    memoResolved: (memoId: string, nodeIds: readonly string[]) => string;
    memoWithdrawn: (memoId: string) => string;
    memoDropped: (memoId: string, note: string) => string;
  };
  nodeRef: {
    jumpHint: string;
    selectHint: string;
    edgeCount: (inCount: number, outCount: number) => string;
    hidden: string;
  };
  /** Nodes awaiting re-verification after an upstream premise change. */
  stale: {
    badge: string;
    sectionTitle: string;
    bannerTitle: string;
    /** `ids` is already joined, e.g. `H1, E1`. */
    fromNodes: (ids: string) => string;
    reason: Record<StaleReason, string>;
    markReviewed: string;
  };
  objective: {
    sectionTitle: string;
    add: string;
    edit: string;
    title: string;
    titlePlaceholder: string;
    doneWhen: string;
    doneWhenPlaceholder: string;
    constraints: string;
    constraintsPlaceholder: string;
    background: string;
    backgroundPlaceholder: string;
    cancel: string;
    create: string;
    save: string;
    emptyHint: string;
  };
  presets: {
    /** Side panel tab; `n` counts the enabled presets that apply to the open project. */
    tab: (n: number) => string;
    unsavedDraft: string;
    serverNotice: string;
    countSummary: (enabled: number, total: number) => string;
    activeSummary: (active: number, total: number) => string;
    /** Characters of text and `when` that reach agents in the open project. */
    charsSummary: (chars: number) => string;
    charsHint: (limit: number) => string;
    thisProject: (name: string) => string;
    noneForProject: string;
    otherProjects: string;
    expandGroup: (name: string) => string;
    collapseGroup: (name: string) => string;
    collapseRow: string;
    add: string;
    allProjects: string;
    always: string;
    whenLabel: string;
    paused: string;
    edit: string;
    archive: string;
    unarchive: string;
    archivedGroup: string;
    delete: string;
    toggleLabel: (id: string) => string;
    confirmDelete: string;
    cancel: string;
    deleting: string;
    newHeading: string;
    editHeading: (id: string) => string;
    textLabel: string;
    textPlaceholder: string;
    whenFieldLabel: string;
    optional: string;
    whenPlaceholder: string;
    whenHelper: string;
    projectsLabel: string;
    noProjectsHelper: string;
    shortcutMac: string;
    shortcutOther: string;
    submitAdd: string;
    submittingAdd: string;
    submitEdit: string;
    submittingEdit: string;
    unsaved: string;
    discard: string;
    keepEditing: string;
    emptyTitle: string;
    emptyDescription: string;
    emptyCta: string;
    loading: string;
    loadFailed: string;
    retry: string;
    textRequired: string;
    saveFailed: string;
    deleteFailed: string;
    archiveFailed: string;
    toggleFailed: string;
    dismissError: string;
    suggestionsGroup: string;
    suggestionsHint: string;
    suggestionsWaiting: string;
    adopt: string;
    editAndAdopt: string;
    reject: string;
    adoptHeading: (id: string) => string;
    submitAdopt: string;
    submittingAdopt: string;
    rationaleLabel: string;
    suggestedIn: (investigationId: string) => string;
    adoptFailed: string;
    rejectFailed: string;
    extractNow: string;
    extracting: string;
    extractHint: string;
    extractNever: string;
    extractSummary: (when: string, read: number, suggested: number) => string;
    extractError: (when: string, message: string) => string;
    extractFailed: string;
    extractPromptOpen: string;
    extractPromptOpenSet: string;
    extractPromptTitle: string;
    extractPromptPlaceholder: string;
    extractPromptHelper: string;
    extractPromptSave: string;
    extractPromptFailed: string;
    reviewNow: string;
    reviewing: string;
    reviewHint: string;
    reviewNever: string;
    reviewSummary: (when: string, reviewed: number, proposed: number) => string;
    reviewError: (when: string, message: string) => string;
    reviewFailed: string;
    reviewsGroup: string;
    reviewsHint: string;
    reviewKind: Record<PresetReviewKind, string>;
    /** What adopting does, so the user knows which presets change before adopting. */
    reviewEffect: (kind: PresetReviewKind, ids: string[]) => string;
    reviewAfter: string;
    reviewAdoptFailed: string;
    auditNow: string;
    auditing: string;
    auditHint: string;
    auditNever: string;
    auditSummary: (when: string, judged: number, found: number) => string;
    auditError: (when: string, message: string) => string;
    auditFailed: string;
    findingsGroup: string;
    findingsHint: string;
    findingKind: Record<AuditFindingKind, string>;
    decisionKind: Record<AgentDecisionKind, string>;
    findingWhere: (investigationId: string, nodeId: string | undefined) => string;
    findingDecision: string;
    findingOverturned: string;
    findingDismiss: string;
    findingDismissFailed: string;
  };
  agentScreen: {
    title: string;
    textLabel: string;
    /** Shown beside the pane id: the panel never types into the terminal. */
    readOnly: string;
    /** herdr gave only the current screen, without history, because the agent is working. */
    visibleOnly: string;
    loading: string;
    needPassword: string;
    /** The server was started without `VERIGRAPH_AGENT_VIEW_PASSWORD`. */
    disabled: string;
    /** The assignee is not running in herdr, or the investigation lost its assignee. */
    noAgent: string;
    locked: (seconds: number) => string;
    failed: (message: string) => string;
  };
  /** The one form another machine logs in with before it reaches agents. */
  agentLogin: {
    /** The server popover's row for this browser's login. */
    title: string;
    label: string;
    placeholder: string;
    note: string;
    wrong: string;
    submit: string;
    /** In the server popover, while this browser is logged in. */
    logOut: string;
    loggedOut: string;
  };
  memo: {
    sectionTitle: string;
    /** Opens the canvas's memo form; `quickOpenKey` is the button's tooltip, with its `M` shortcut. */
    quickOpen: string;
    quickOpenKey: string;
    quickClose: string;
    /** Node menu item that opens the canvas's memo form with the node's id in it. */
    aboutNode: (nodeId: string) => string;
    /** The list of nodes shown after `@` in a memo. */
    mentionList: string;
    pendingTitle: string;
    label: string;
    placeholder: string;
    /** Sends the memo and tells the agent. */
    submit: string;
    submitTitle: string;
    /** Keeps the memo unsent with the other drafts. */
    addToDraft: string;
    addToDraftHint: string;
    submitHint: string;
    /** The button's tooltip and the hint while a question is unanswered, when a memo only joins the drafts. */
    waitingTitle: string;
    waitingHint: string;
    withdraw: string;
    hint: string;
    /** Mark on a memo the user has not sent yet. */
    draftBadge: string;
    archiveTitle: string;
    archivedNote: (note: string) => string;
    archiveEmpty: string;
    appliedTo: string;
  };
  agentRequest: {
    bannerTitle: string;
    open: string;
    askLabel: string;
    askPlaceholder: string;
    submit: string;
    cancel: string;
    withdraw: string;
    handledHint: string;
    draftTitle: string;
    draftHint: string;
    /** Mark on a node whose request the user has not sent yet. */
    draftBadge: string;
    discard: string;
    requestedBy: (label: string) => string;
    you: string;
    byHuman: string;
    objectiveAddedAsk: string;
    objectiveFromTextAsk: string;
    answeredTitle: string;
    /** Over requests from the app or an agent kept behind an answered question until the user settles it. */
    heldTitle: string;
    /** Over requests from the app or an agent that the agent reads with the open question. */
    heldOpenTitle: string;
    answeredBadge: string;
    answerEvidence: string;
    evidenceWarnings: Record<AnswerEvidenceWarning, string>;
    settleSectionTitle: string;
    settle: string;
    sendBack: string;
    sendBackLabel: string;
    sendBackPlaceholder: string;
    sendBackSubmit: string;
    answeredHint: string;
    questionHint: string;
    objectiveChangedAsk: string;
  };
  /** Requests and memos the user wrote but has not sent: the header's tray and the sidebar's mark. */
  drafts: {
    title: string;
    /** Label of the header button; n counts unsent requests and memos. */
    button: (n: number) => string;
    hint: string;
    sendAll: (n: number) => string;
    /** Checkbox beside the send button: tell the agents to read what was sent. */
    notifyAfterSend: string;
    discard: string;
    /** Toast after a draft is discarded, naming the node it was on, and its button that puts the draft back. */
    discardedAnswer: (nodeId: string) => string;
    discardedRequest: (nodeId: string) => string;
    /** `excerpt` is the memo's first line, shortened. */
    discardedMemo: (excerpt: string) => string;
    /** Error when the undo would replace an answer or request written since, or its node is gone. */
    undoStale: string;
    undo: string;
    memo: string;
    /** Inbox section of investigations with drafts left unsent. */
    sectionTitle: string;
    /** Pill on an investigation in the list, so drafts left unsent stand out. */
    pill: (n: number) => string;
  };
  crossRef: {
    /** Tooltip on a mention of another investigation, naming the node when the mention has one. */
    open: (title: string, nodeId?: string) => string;
    /** Second tooltip line when the mentioned investigation is archived. */
    archived: string;
    openHint: string;
  };
  awaitingHuman: {
    badge: string;
    sectionTitle: string;
    bannerTitle: string;
    count: (n: number) => string;
    /** Questions asked since the reader last marked the inbox as seen, on nodes that had none. */
    newAsks: (n: number) => string;
    /** Questions asked since then in place of ones the reader saw. */
    replacedAsks: (n: number) => string;
    /** Heading over the open questions an archived investigation shows on its canvas, since the inbox leaves them out. */
    archivedAsksTitle: string;
    asksCollapse: string;
    asksExpand: string;
    requestedBy: (who: string) => string;
    answeredBadge: string;
    /** Pill for an investigation whose answers the agent has yet to pick up, with the time since the last one. */
    agentTurnFor: (elapsed: string) => string;
    /** Pill for a node or investigation waiting on another investigation (`awaitingNode`); `target` names it. */
    waitingOn: (target: string) => string;
    /** Short form of `waitingOn` for node cards. */
    waiting: string;
    /** Pill for an open investigation nobody has written to for a while, with no agent at work and nothing asked. */
    stalledFor: (elapsed: string) => string;
    stalledSectionTitle: string;
    /** Pill for an open investigation whose agent finished with next actions still open, so it waits for the user's next step. */
    nextStepFor: (elapsed: string) => string;
    nextStepSectionTitle: string;
    answeredBannerTitle: string;
    answeredSectionTitle: string;
    /** Heading of the investigations an agent settled without asking, which only the user's reading closes. */
    reviewSectionTitle: string;
    answerLabel: string;
    /** Tooltip and accessible name of the mark on the option the user usually picks. */
    recommended: string;
    answerPlaceholder: string;
    pickAny: string;
    noOption: string;
    respond: string;
    decline: string;
    outcome: Record<HumanResponseOutcome, string>;
    respondedBy: (who: string) => string;
    answeredHint: string;
    clear: string;
    /** Banner of an answer the user has not sent yet. */
    draftTitle: string;
    draftHint: string;
    /** Mark on a node whose answer the user has not sent yet. */
    draftBadge: string;
    discard: string;
    /** Closes the question without an answer; the agent is not told. */
    dismiss: string;
    dismissHint: string;
    /** Keeps the answer as a draft instead of sending it. */
    saveDraft: string;
    saveDraftHint: string;
    /** The form's keyboard hint: send, or keep as a draft. */
    submitHint: string;
    editDraft: string;
    sendDraft: string;
    /** Banner title, and the button that leaves the draft as it was, while a draft answer is edited. */
    editingDraft: string;
    cancelEdit: string;
    /** Toast when the answer went out but this page may not tell the agent. */
    sentNotTold: string;
    /** The main button while other questions are still unanswered: the answer waits as a draft. */
    addToDraft: string;
    addToDraftHint: string;
    /** The form's keyboard hint while `n` other questions are unanswered. */
    remainingHint: (n: number) => string;
  };
  requestHistory: {
    /** Closed requests, on a node and in the overview. */
    title: string;
    turn: Record<RequestTurn, string>;
    replaced: string;
    unanswered: string;
    /** A question the user closed without telling the agent. */
    dismissed: string;
    dismissedHint: string;
    restore: string;
    restoreHint: string;
    ended: (time: string) => string;
    /** Before the nodes that hold what came of a request to an agent. */
    result: string;
    /** On a request an agent cleared without saying what came of it. */
    noResult: string;
  };
  /** The PR gate's decision on a node. */
  prGate: {
    passed: string;
    stopped: string;
    checks: string;
    notApplicable: string;
    notApplicableHint: string;
    missing: string;
    miss: string;
    flag: string;
    flagHint: string;
    flagPlaceholder: string;
    cancel: string;
  };
  /** An answer an agent gave in the user's place. */
  proxyAnswer: {
    /** Tooltip and accessible name of the mark on a proxy answer. */
    label: (who: string) => string;
    basis: string;
    keep: string;
    keepHint: string;
    kept: string;
    overturn: string;
    overturnHint: string;
    /** On the user's answer that replaced a proxy answer. */
    overturned: (answer: string) => string;
  };
}

const en: Messages = {
  documentTitle: 'Verigraph · Hypothesis DAG',
  header: {
    brandSub: 'Hypothesis DAG',
    languageGroup: 'Language',
    switchToLight: 'Switch to light theme',
    switchToDark: 'Switch to dark theme',
    inbox: 'Inbox',
    inboxWithCount: (n) => `Inbox (${n} waiting on you)`,
    inboxScope: 'All projects',
    inboxEmpty: 'Inbox is empty',
  },
  journeys: {
    title: 'Critical user journeys',
    note: 'What users must be able to get done, most important first. Both you and agents edit this list; product changes are judged against it.',
    use: (reads, agentWrites, humanWrites, investigations, inspections) =>
      `In this period, agent reads: ${reads} · edits: ${agentWrites} by agents, ${humanWrites} by you · included in ${inspections} ${inspections === 1 ? 'inspection' : 'inspections'}. Cited in ${investigations} ${investigations === 1 ? 'investigation' : 'investigations'} overall.`,
    metricsLabel: 'Measured by',
    notMeasured: 'Not measured yet',
    unknownMetric: (name) => `Unknown metric “${name}”`,
    metricUse: (uses, opportunities) => (opportunities === 0 ? 'no chances yet' : `used ${uses.toLocaleString()} of ${opportunities.toLocaleString()} chances`),
    untied: (names) => `Not tied to a journey: ${names.join(', ')}`,
    empty: 'No journeys yet. Add the first one.',
    loadFailed: 'Could not load the journeys.',
    saveFailed: 'Could not save. Please try again.',
    add: 'Add a journey',
    edit: 'Edit',
    up: 'Move up',
    down: 'Move down',
    archive: 'Archive',
    restore: 'Restore',
    archived: 'Archived',
    noBody: 'No steps written yet.',
    updated: (by, when) => `Last updated by ${by} · ${when}`,
    byYou: 'you',
    newHeading: 'New journey',
    editHeading: (id) => `Edit ${id}`,
    titleLabel: 'Title',
    titlePlaceholder: 'What the user gets done',
    bodyLabel: 'Details (Markdown)',
    bodyPlaceholder: 'Who and when, the numbered steps, and what success looks like',
    save: 'Save',
    cancel: 'Cancel',
  },
  kpis: {
    open: 'Steward KPIs',
    close: 'Close',
    title: 'Steward KPIs',
    period: 'Period',
    days: (n) => (n === 1 ? '1 day' : `${n} days`),
    all: 'All time',
    error: 'Could not load the KPIs.',
    adoption: 'Draft adoption rate',
    adoptionPending: 'Measured once drafts are shown in the UI',
    answerTime: 'Human response time',
    answerTimeNote: (p90) => `Median · 90% within ${p90}`,
    noAnswers: 'No answers yet',
    minutes: (n) => `${n} min`,
    hours: (n) => `${n} hr`,
    answered: 'Questions answered by humans',
    perDay: (n) => `${n}/day`,
    answeredNote: (total, days) => `${total} total in ${days} ${days === 1 ? 'day' : 'days'}`,
    sinceChecked: 'Changes reviewed',
    sinceCheckedNote: (viewed, updated, lists, reviews) => `Opened ${viewed} of ${updated} changed ${updated === 1 ? 'node' : 'nodes'} before marking as seen · list of changes opened in ${lists} of ${reviews} ${reviews === 1 ? 'review' : 'reviews'}`,
    noSinceReviews: 'No changes marked as seen yet',
    uiCompare: 'Node history layout comparison',
    uiVariants: { 'node-history': 'History inside node details', 'events-split': 'Event list below node details', 'new-investigation': 'New investigations from overview', 'event-cause': 'Nodes opened from request rows', 'event-diff': 'Nodes opened from diff rows', 'event-milestones': 'Nodes opened in milestones view', 'event-oldest': 'Nodes opened in oldest-first order', 'row-moved': 'Current investigation row moves', 'markdown-export': 'Markdown exports', 'writer-cost': 'Investigations opened from agent cost', 'answer-focus': 'Evidence opened from answers', 'canvas-memo': 'Memos from the canvas', 'node-memo': 'Memos from a node menu', 'memo-mention': 'Nodes picked with @ in memos', 'markdown-reply': 'Replies pasted from Markdown', 'markdown-diff': 'Markdown diffs copied', 'inbox-row': 'Investigations opened from waiting lists', 'draft-bar': 'Drafts sent from the side panel', 'row-pin': 'Pins from the row button', 'sidebar-filter': 'Investigations opened from the filter', 'label-filter': 'Investigations found by label', 'status-filter': 'Investigations found by status', 'header-new-investigation': 'New investigations from the sidebar header', 'kpi-section': 'KPI sections expanded', 'kpi-delta': 'Changes since the previous period read', 'kpi-note': 'Full tile notes read' },
    uiUseNote: (uses, opens) => `${uses === 1 ? 'Row click' : 'Row clicks'} · shown ${opens.toLocaleString()} ${opens === 1 ? 'time' : 'times'}`,
    uiNotShown: 'Not shown yet',
    newInvestigationNote: (opened) => `Created · form opened ${opened.toLocaleString()} ${opened === 1 ? 'time' : 'times'}`,
    eventCauseNote: 'Clicks on request, answer and wait rows in the event lists',
    answerFocusNote: (picked) => `Evidence opened from answers; answers picked in Answers to settle: ${picked}`,
    memoFormNote: (opened) => `Sent or drafted · form opened ${opened.toLocaleString()} ${opened === 1 ? 'time' : 'times'}`,
    mentionNote: (shown) => `Picked · list opened ${shown.toLocaleString()} ${shown === 1 ? 'time' : 'times'}`,
    draftBarNote: (sent) => `Of ${sent.toLocaleString()} ${sent === 1 ? 'send' : 'sends'} from anywhere`,
    kpiSectionNote: (opens, bySection) => `Across ${opens.toLocaleString()} ${opens === 1 ? 'opening' : 'openings'} of this panel${bySection ? `: ${bySection}` : ''}`,
    delta: (points, days, good) => `${good ? 'Better' : 'Worse'}: ${points > 0 ? '+' : ''}${points} ${Math.abs(points) === 1 ? 'point' : 'points'} vs the previous ${days} days`,
    kpiDeltaNote: (used, opens) => `Pointed at or focused in ${used.toLocaleString()} of ${opens.toLocaleString()} ${opens === 1 ? 'opening' : 'openings'} that showed a change`,
    kpiNoteNote: (used, opens) => `Pointed at or focused in ${used.toLocaleString()} of ${opens.toLocaleString()} ${opens === 1 ? 'opening' : 'openings'} that showed a help icon`,
    sections: { people: 'Your answers', agents: 'Agent work', features: 'Feature use', cost: 'Cost and traffic', watch: 'Monitoring' },
    asksEndedUnseen: 'Closed before marked seen',
    asksEndedUnseenNote: (unseen, ended, marks) => `${unseen.toLocaleString()} of ${ended.toLocaleString()} closed ${ended === 1 ? 'question' : 'questions'}; marked as seen ${marks.toLocaleString()} ${marks === 1 ? 'time' : 'times'}`,
    noAskMarks: 'Available after the first Mark as seen',
    proxyAnswers: 'Proxy answers',
    nextStepAsks: 'Next-step asks',
    nextStepAsksNote: (repeated) => `Times an idle agent with open next actions was asked what the user must decide · ${repeated} repeated with no turn between`,
    noNextStepAsks: 'No agent has been asked about its next step yet',
    kpiWatch: 'KPI watch',
    kpiWatchNote: (latest) => (latest ? `Runs that saw a KPI move, out of all runs · latest: ${latest}` : 'Runs that saw a KPI move, out of all runs · nothing moved yet'),
    kpiWatchMemos: (acted, memos) => ` · memos an agent turned into nodes: ${acted}/${memos}`,
    kpiWatchOpened: (opened, launched, settled, tokens) => ` · investigations opened: ${opened}, agent started in ${launched}, settled ${settled}${tokens ? `, ${tokens} tokens` : ''}`,
    noKpiWatch: 'Not run yet. Every 12 hours it compares yesterday with the week before',
    proxyAnswersNote: (overturned, unreviewed) => `${overturned.toLocaleString()} overturned; ${unreviewed.toLocaleString()} unreviewed`,
    noProxyAnswers: 'No proxy answers yet',
    requestResults: 'Requests closed with a result',
    requestResultsNote: (recorded, closed) => `Agents left a result on ${recorded.toLocaleString()} of ${closed.toLocaleString()} ${closed === 1 ? 'request' : 'requests'} they closed`,
    noRequestResults: 'No requests closed by an agent yet',
    releasedEmpty: 'Held requests closed with nothing written',
    releasedEmptyNote: (empty, released) => `Of ${released.toLocaleString()} ${released === 1 ? 'request' : 'requests'} sent after a question was settled or withdrawn and closed by an agent, ${empty.toLocaleString()} closed with nothing written`,
    noReleased: 'No held requests sent yet',
    questionsSettled: 'Answers you settled',
    questionsSettledNote: (settled, sentBack, waiting, settleTime) =>
      `${settled.toLocaleString()} settled, ${sentBack.toLocaleString()} sent back · ${waiting.toLocaleString()} waiting on you${settleTime ? ` · settled ${settleTime} after the answer (median)` : ''}`,
    questionsFreshEvidence: 'Answers with new evidence',
    questionsFreshEvidenceNote: (fresh, answered) =>
      `${fresh.toLocaleString()} of ${answered.toLocaleString()} ${answered === 1 ? 'answer cites' : 'answers cite'} a node made after the question`,
    questionsWithWrite: 'Answers sent with a write',
    questionsWithWriteNote: (withWrite, answered) =>
      `${withWrite.toLocaleString()} of ${answered.toLocaleString()} ${answered === 1 ? 'answer was' : 'answers were'} sent in the same call as the evidence, not a call of their own`,
    questionsOverwritten: 'Questions lost to another request',
    questionsOverwrittenNote: 'Your questions that a request from the app or an agent replaced before you settled them',
    questionsReasked: 'Settled, then asked again',
    questionsReaskedNote: (reasked, settled) =>
      `You sent the same node another question after settling ${reasked.toLocaleString()} of ${settled.toLocaleString()} ${settled === 1 ? 'answer' : 'answers'}`,
    questionsOldestWaiting: 'Oldest answer waiting on you',
    questionsOldestWaitingNote: (waiting) =>
      `Time since the agent answered · ${waiting.toLocaleString()} ${waiting === 1 ? 'answer' : 'answers'} waiting for you to settle or send back`,
    noQuestionsWaiting: 'No answers waiting on you',
    noQuestionsSettled: 'No answers settled yet',
    graphReplySize: 'Graph read size',
    graphReplySizeNote: (reads, largest) => `Median of ${reads.toLocaleString()} get_graph ${reads === 1 ? 'reply' : 'replies'} · largest ${largest}`,
    noGraphReads: 'No graph reads recorded yet',
    graphChangeReads: 'Graph reads answered with changes only',
    graphChangeReadsNote: (changes, full, fullAfterSince) =>
      `Median ${changes} · other reads ${full} · ${fullAfterSince.toLocaleString()} fell back to the full outline`,
    presetsInGraphReads: 'Presets sent to agents over MCP',
    presetsInGraphReadsNote: (fromHook) =>
      `In open_investigation or get_graph replies · ${fromHook.toLocaleString()} more left out because the session start hook had already given them`,
    workspaceTraffic: 'Project list stream traffic',
    workspaceTrafficNote: (connected, total, patched) => `Sent per hour of open connection · ${total} over ${connected} connected, all projects · ${patched}% of that time on patch streams`,
    noWorkspaceTraffic: 'No project list traffic recorded yet · recorded when a connection closes and hourly',
    graphTraffic: 'Graph stream traffic',
    httpCompression: 'HTTP compression ratio',
    httpCompressionNote: (sent, raw, notModified) => `Bytes sent as a share of the uncompressed size · all projects · ${sent} sent for ${raw} of UI files and JSON · ${notModified} UI requests answered from the browser cache`,
    noHttpTraffic: 'No HTTP responses recorded yet · recorded hourly and when the server stops',
    graphTrafficNote: (connected, total) => `Sent per hour of open connection · ${total} over ${connected} connected · the KPI watch records a day over twice the average of the 7 days before`,
    noGraphTraffic: 'No graph traffic recorded yet · recorded when a connection closes and hourly',
    callsPerRequest: 'Tool calls per request',
    callsPerRequestNote: (requests) =>
      `Median graph tool calls from sending a request until the agent answered or cleared it · ${requests.toLocaleString()} ${requests === 1 ? 'request' : 'requests'}`,
    noRequestCalls: 'No requests answered or cleared yet',
    noQuestions: 'No questions answered by an agent yet',
    multiPick: 'Answers that picked several choices',
    leftovers: 'Minutes until processes left running ended',
    processesLinked: 'Agent memory tied to an investigation',
    processesLinkedNote: (reads) => `Over ${reads.toLocaleString()} ${reads === 1 ? 'read' : 'reads'}, one per quarter hour while a page is open`,
    leftoversNote: (appeared, gone, seen) => `${appeared.toLocaleString()} appeared, ${gone ? `${gone.toLocaleString()} ended` : 'none ended yet'}, list opened ${seen.toLocaleString()} ${seen === 1 ? 'time' : 'times'}`,
    multiPickNote: (several, answered) => `You picked more than one choice in ${several.toLocaleString()} of ${answered.toLocaleString()} ${answered === 1 ? 'answer' : 'answers'} that picked a choice on multi-select questions`,
    noMultiPick: 'No answers that picked a choice on multi-select questions yet',
    singlePickTextOnly: 'Text-only answers to single-select questions',
    singlePickTextOnlyNote: (textOnly, answered) => `${textOnly.toLocaleString()} of ${answered.toLocaleString()} ${answered === 1 ? 'answer' : 'answers'} to single-select questions picked no choice`,
    noSinglePick: 'No answers to single-select questions yet',
    prGate: 'PR gate passes',
    prGateNote: (blocked, missed) => `${blocked.toLocaleString()} blocked; ${missed.toLocaleString()} ${missed === 1 ? 'miss' : 'misses'} flagged`,
    noPrGate: 'No PR gate runs yet',
    structureDiff: 'Structure diff runs',
    structureDiffNote: (drawn, pasted, off, medianMs) =>
      `${drawn.toLocaleString()} drew images, ${pasted.toLocaleString()} of them pasted into evidence; ${off.toLocaleString()} stopped while off${medianMs === null ? '' : `; median ${(medianMs / 1000).toFixed(1)}s to draw`}`,
    noStructureDiff: 'No structure diff runs yet',
    invariants: 'Invariant checks',
    invariantsNote: (warned, blocked, overridden, medianMs) =>
      `${warned.toLocaleString()} warned; ${blocked.toLocaleString()} blocked; ${overridden.toLocaleString()} overridden${medianMs !== null ? ` (${medianMs.toFixed(1)} ms median)` : ''}`,
    noInvariants: 'No invariant checks yet',
    invariantsRetracted: (n) => `${n.toLocaleString()} evidence ${n === 1 ? 'item' : 'items'} retracted`,
    invariantSelfCorrection: 'Agent self-correction rate',
    invariantSelfCorrectionNote: (resolved, triggered, oneTurn, medianWrites) =>
      `${resolved.toLocaleString()} of ${triggered.toLocaleString()} fixed · ${oneTurn.toLocaleString()} in 1 write${medianWrites !== null ? ` · median ${medianWrites} ${medianWrites === 1 ? 'write' : 'writes'} to fix` : ''}`,
    noInvariantSelfCorrection: 'No invariant violations to fix yet',
    invariantByCode: 'Triggered invariant rules',
    invariantRule: 'Rule',
    invariantTriggers: 'Writes flagged',
    decisionAudit: 'Decision audit tokens',
    decisionAuditNote: (cost, judged, doubtful, violation) =>
      `${cost} · ${judged.toLocaleString()} judged · ${doubtful.toLocaleString()} doubtful · ${violation.toLocaleString()} ${violation === 1 ? 'violation' : 'violations'}`,
    noDecisionAudit: 'No decision audits recorded yet',
    launches: 'Start with agent',
    oneClick: 'Started in one click',
    oneClickNote: (started, created, quickTasks, blocked) => `${started} of ${created} created from the form · ${blocked} waited at a startup prompt · ${quickTasks} started via Quick tasks`,
    noCreates: 'No investigations created from the form yet',
    launchFailed: 'Failed to start',
    launchFailedNote: (reasons, recovered) => `${reasons} · ${recovered} started later from the menu`,
    noLaunches: '"Start with agent" not used yet',
    noFailures: 'No failures',
    launchReasons: { 'no-dir': 'no repository path', 'no-target': 'no server', 'local-only': 'local only', login: 'login needed', failed: 'error' },
    customOptions: 'Launch options changed',
    customOptionsNote: (custom, started) => `${custom} of ${started} starts changed from defaults`,
    noStarts: 'No agents started from the form yet',
    eventDiffNote: 'Clicks on update and status change rows that show a diff',
    eventViewNote: (opened) => `Event row clicks · turned on ${opened.toLocaleString()} ${opened === 1 ? 'time' : 'times'}`,
    rowMovedNote: (opened) => `Sidebar moves with no sort or status change · opened an investigation ${opened.toLocaleString()} ${opened === 1 ? 'time' : 'times'}`,
    markdownExportNote: (opened) => `Copied or downloaded · menu opened ${opened.toLocaleString()} ${opened === 1 ? 'time' : 'times'}`,
    markdownReplyNote: (checked) => `Applied · checked ${checked.toLocaleString()} ${checked === 1 ? 'time' : 'times'}`,
    markdownDiffNote: (copies, percent) => `Diff offered on ${copies.toLocaleString()} ${copies === 1 ? 'copy' : 'copies'}${percent === null ? '' : ` · diffs were ${percent}% the size of the full text`}`,
    inboxRowNote: (opened) => `Of ${opened.toLocaleString()} ${opened === 1 ? 'investigation' : 'investigations'} opened from the sidebar or the inbox`,
    rowPinNote: (pinned) => `Of ${pinned.toLocaleString()} ${pinned === 1 ? 'pin' : 'pins'}`,
    sidebarFilterNote: (filtered) => `Opened after ${filtered.toLocaleString()} ${filtered === 1 ? 'filter' : 'filters'}`,
    labelFilterNote: (clicked) => `Labels clicked ${clicked.toLocaleString()} ${clicked === 1 ? 'time' : 'times'}`,
    statusFilterNote: (picked) => `Status filter set ${picked.toLocaleString()} ${picked === 1 ? 'time' : 'times'}`,
    featureFeedback: 'Feature feedback',
    featureFeedbackNote: 'Presses of "Useful" and "Not useful", by feature',
    noFeatureFeedback: 'No feedback yet',
    feedbackFeature: 'Feature',
    feedbackGood: 'Useful',
    feedbackBad: 'Not useful',
    feedbackSinceRate: (pressed, lists) => `List of changes: pressed ${pressed.toLocaleString()} ${pressed === 1 ? 'time' : 'times'} over ${lists.toLocaleString()} ${lists === 1 ? 'review' : 'reviews'} in which the list was opened`,
    feedbackNotes: 'Notes left after "Not useful"',
    inspections: 'Due for inspection',
    tokenHealth: 'Claude Code context & tokens',
    tokenHealthNote:
      'Each request re-reads the conversation so far, so total tokens roughly equal requests × context. Counted across all projects on the server machine while "Show in the header" under Claude Code usage is on.',
    weekPace: (used, elapsed, projected) => `Weekly limit: ${used}% used with ${elapsed}% of the week elapsed — on pace for ${projected}% by reset.`,
    noTokenHealth: 'No Claude Code requests in the last 7 days.',
    tokenPeriods: { day: 'Last 24 hours', week: 'Last 7 days' },
    tokenModel: 'Model',
    tokenCalls: 'Requests',
    tokenContext: 'Avg. context',
    tokenLarge: 'Over 200K',
    tokenSessions: 'Largest sessions, last 24 hours',
    tokenPlace: 'Session',
    tokenShare: 'Share',
    tokenLast: 'Last request',
    tokenLargeSession: 'Average context over 200K',
    tokenHeavyShare: (percent) => `Sessions averaging over 200K context used ${percent}% of the last 24 hours' tokens. Compacting or starting fresh brings it down.`,
    tokenTotal: 'Total tokens',
    inspectionsNote: (runs) => `Checked ${runs} ${runs === 1 ? 'time' : 'times'} in this period (only while you were active). Items are inspected as they come due, and you're asked when one may need fixing or removing.`,
    noInspections: 'Nothing due for inspection in this period.',
    inspectionsSummary: (inspected, opened, acted, tokens) => `Inspected ${inspected} · asked you about ${opened} · ${acted} led to a fix or removal · ${tokens} tokens`,
    inspectionMetric: 'Metric',
    inspectionReason: 'Why',
    inspectionCounts: 'Used / chances',
    inspectMetrics: { 'since-review': 'Changes reviewed', 'draft-match': 'Draft matches', 'new-investigation': 'New investigations from overview', 'markdown-export': 'Markdown exports', 'answer-day': 'Questions answered within a day', 'request-result': 'Requests closed with a result' },
    inspectReasons: {
      'due-count': 'Reached target number of chances',
      'due-date': 'Reached target date',
      unused: 'Had chances but was never used',
      declined: 'Used less often than in the previous period',
    },
    tokens: 'Tokens used',
    tokensNote: (cost, draftPercent, modelPercent, auditPercent, draftMax) =>
      `${cost} · ${draftPercent}% drafting (largest run ${draftMax}) · ${modelPercent}% model selection · ${auditPercent}% audit`,
    writerCost: 'Cost of agents writing investigations',
    writerCostNote: (tokens, sessions, foundPercent, unpriced) =>
      `Estimate at list prices · ${tokens} tokens · ${sessions} sessions · session records found for ${foundPercent}% of agent writes${unpriced ? ` · ${unpriced} tokens without a price` : ''}`,
    noWriterCost: 'Estimated while "Show in the header" under Claude Code usage is on.',
    writerCostByInvestigation: 'Agent cost by investigation',
    writerCostInvestigation: 'Investigation',
    writerCostAmount: 'Cost',
    writerCostShare: 'Share',
    writerCostOthers: (count) => `${count.toLocaleString()} other ${count === 1 ? 'investigation' : 'investigations'}`,
    writerCostUnpriced: 'Some tokens have no price, so the cost is higher than shown',
    costRate: (rate) => `Converted from USD at ¥${rate} per dollar`,
    writerCostListUse: (opened, shown) => `Opened from this list ${opened.toLocaleString()} ${opened === 1 ? 'time' : 'times'} · list shown ${shown.toLocaleString()} ${shown === 1 ? 'time' : 'times'}`,
    byKind: 'Matches by question type',
    byKindLegend: 'Counts matching human answers. A green check marks types where the draft beat always picking the first option.',
    noKinds: 'No drafts have been compared with the first option yet.',
    kind: 'Type',
    compared: 'Evaluated',
    draftMatched: 'Draft',
    firstMatched: 'First option',
    ahead: 'Draft matched more often than the first option',
    notAhead: 'Draft did not beat the first option',
    kinds: { merge: 'Merge decision', pr: 'Pull request', choice: 'Choice of approach', other: 'Other' },
  },
  disk: {
    level: {
      ok: (free) => (free === undefined ? 'Could not read the free disk space' : `${free} free on the disk`),
      warning: (free) => `The disk is getting full: ${free} free`,
      critical: (free) => `The disk is almost full: ${free} free. Writes may fail soon`,
    },
    lostWrites: (count) => `${count} log ${count === 1 ? 'line' : 'lines'} could not be written since the server started`,
  },
  usage: {
    title: 'Claude Code usage',
    fiveHour: '5h',
    sevenDay: '7d',
    duration: (hours, minutes) => (hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`),
    remaining: (time) => `resets in ${time}`,
    resetsAt: (clock, remaining) => `Resets ${clock}${remaining ? ` · in ${remaining}` : ''}`,
    fullAt: (clock) => `At this pace, hits limit ${clock}`,
    lasts: 'On pace to last until reset',
    reached: 'Limit reached',
    reset: 'Already reset',
    measured: (ago) => `Updated ${ago}`,
  },
  network: {
    untrusted: 'This network is not trusted, so other machines cannot connect.',
    unidentified: 'Current network cannot be identified, so other machines cannot connect.',
    nameLabel: 'Network name',
    namePlaceholder: 'Network name (e.g. Home)',
    trust: 'Trust this network',
    trustFailed: 'Could not trust this network',
    title: 'Trusted networks',
    stateTrusted: 'Other machines can connect',
    stateUntrusted: 'Other machines cannot connect',
    none: 'None yet',
    current: 'Current',
    remove: (name) => `Stop trusting “${name}”`,
    archivedTitle: 'No longer trusted',
    restore: (name) => `Trust “${name}” again`,
    deletePermanently: (name) => `Delete “${name}” permanently`,
    confirmDelete: (name) => `Delete “${name}” permanently? This cannot be undone.`,
    cancel: 'Cancel',
    confirm: 'Delete permanently',
  },
  search: {
    open: 'Search investigations (⌘K / Ctrl+K)',
    title: 'Search investigations',
    placeholder: 'Search titles, nodes, and memos',
    hint: 'Searches all projects. All words must match; use "connection pool" for an exact phrase.',
    noResults: 'No matches',
    moreHits: (n) => `+${n} more`,
    investigationTitle: 'Investigation title',
    memo: 'Memo',
    close: 'Close',
    keyMove: 'Navigate',
    keyOpen: 'Open',
    resultCount: (n) => (n === 0 ? 'No investigations found' : n === 1 ? '1 investigation found' : `${n} investigations found`),
    modes: 'Search mode',
    fuzzy: 'Fuzzy',
    regex: 'Regex',
    fuzzyTitle: 'Fuzzy match (Alt+F)',
    regexTitle: 'Regular expression (Alt+R)',
    fuzzyHint: 'Searches all projects. Allows up to 1 typo in 5–8 character words and 2 in 9+ character words.',
    regexHint: 'Searches all projects. Treats the entire input as one case-insensitive regular expression, e.g. HTTP 50[23].',
    invalidPattern: (reason) => `Invalid regular expression: ${reason}`,
    patternTimeout: 'Regular expression search timed out after 1 second. Try a simpler pattern.',
  },
  kind: { objective: 'Objective', symptom: 'Symptom', hypothesis: 'Hypothesis', evidence: 'Evidence', conclusion: 'Conclusion', next_action: 'Next action' },
  riskLabel: 'RISK',
  submitHint: '⌘/Ctrl + Enter',
  kindPlural: {
    objective: 'Objectives',
    symptom: 'Symptoms',
    hypothesis: 'Hypotheses',
    evidence: 'Evidence',
    conclusion: 'Conclusions',
    next_action: 'Next actions',
  },
  status: {
    pending: 'Pending',
    investigating: 'Investigating',
    validated: 'Validated',
    invalidated: 'Invalidated',
    inconclusive: 'Inconclusive',
  },
  actionStatus: {
    pending: 'Pending',
    in_progress: 'In progress',
    finished: 'Finished',
    obsolete: 'Obsolete',
  },
  severity: { low: 'LOW', medium: 'MED', high: 'HIGH', critical: 'CRIT' },
  relation: {
    suggests: 'suggests',
    derives: 'derives',
    supports: 'supports',
    refutes: 'refutes',
    concludes: 'concludes',
    proposes: 'proposes',
  },
  relationConcludesRuledOut: 'ruled out → concludes',
  relationConcludesRuledOutWithLabel: (label) => `ruled out · ${label}`,
  relationConcludesInconclusive: 'inconclusive → concludes',
  relationConcludesInconclusiveWithLabel: (label) => `inconclusive · ${label}`,
  phase: {
    triage: 'Triage',
    hypotheses: 'Hypotheses',
    evidence: 'Evidence',
    convergence: 'Convergence',
    resolution: 'Resolution',
  },
  phaseLabel: (letter, name) => `Phase ${letter}: ${name}`,
  evidence: {
    supports: 'Supporting',
    refutes: 'Refuting',
    supportingCount: (n) => `${n} supporting`,
    refutingCount: (n) => `${n} refuting`,
    evidenceCounts: (supports, refutes) => `${supports} supporting · ${refutes} refuting`,
    noEvidence: 'No evidence yet',
    sharedHyps: (n) => `${n} hyps`,
    sharedHypsTitle: (n) => `Shared by ${n} hypotheses`,
    attachedList: 'Linked evidence',
    selectEvidence: (id) => `Show evidence ${id}`,
    retracted: 'Retracted',
    retractedTitle: (reason) => (reason ? `Retracted: ${reason}` : 'Retracted'),
    retractedNoReason: 'No reason was given. It no longer counts as support or refutation.',
  },
  workspace: {
    loading: 'Loading workspace…',
    unavailable: 'Workspace unavailable',
    projects: 'Projects',
    investigations: 'Investigations',
    newProject: 'New project',
    newInvestigation: 'New investigation',
    projectNamePlaceholder: 'Project name',
    investigationTitlePlaceholder: 'What do you want to investigate or build? The first line becomes the title.',
    startInvestigation: 'Start investigation',
    startWithAgent: 'Start with agent',
    createOnly: 'Create only',
    agentSettings: 'Launch options',
    create: 'Create',
    cancel: 'Cancel',
    moreActions: (title) => `Actions for “${title}”`,
    pinnedSection: 'Pinned',
    filterInvestigations: 'Filter by title or label',
    noFilterMatch: 'No investigation matches',
    statusFilter: (shown) => (shown ? `Filter by status: ${shown}` : 'Filter by status'),
    statusFilterAll: 'Show all statuses',
    quickTask: {
      placeholder: 'Paste a PR link to start',
      start: 'Start',
      notPr: 'Paste a GitHub pull request link.',
      noTask: (repo) => `No enabled task for ${repo}.`,
      ambiguous: 'Multiple tasks match. Paste the full link or disable duplicates.',
      noProject: (id) => `The quick task's project ${id} no longer exists.`,
      opened: 'Opened the investigation already in progress.',
      launchFailed: 'Created the investigation, but could not start the agent',
      launches: (count) => `Started ${count} time${count === 1 ? '' : 's'}`,
    },
    pinInvestigation: 'Pin',
    editLabels: 'Labels',
    labelsInput: 'Labels, separated by commas',
    labelsPlaceholder: 'e.g. auth, flaky',
    filterByLabel: (label) => `Show investigations labeled ${label}`,
    unpinInvestigation: 'Unpin',
    investigationCount: (n) => `${n}`,
    nodeCount: (n) => `${n} nodes`,
    noInvestigations: 'No investigations yet.',
    status: { active: 'Active', done: 'In review', resolved: 'Resolved', archived: 'Archived' },
    changeStatus: (next) => `Mark as ${next}`,
    archive: 'Archive',
    unarchive: 'Unarchive',
    bulkActions: 'Actions for selected investigations',
    selectedCount: (n) => `${n} selected`,
    bulkResolve: 'Mark selected as resolved',
    bulkReopen: 'Mark selected as active',
    bulkResolveShort: 'Resolve',
    bulkReopenShort: 'Reopen',
    bulkClear: 'Clear selection',
    archivedInvestigations: (count) => `Archived (${count})`,
    archivedProjects: (count) => `Archived projects (${count})`,
    updatedWhileArchived: (relative) => `Updated while archived ${relative}`,
    archivedUpdatedCount: (count) => `${count} updated while archived`,
    demo: 'Demo',
    newInvestigationIn: (project) => `New investigation in “${project}”`,
    expandProject: (name) => `Expand project “${name}”`,
    collapseProject: (name) => `Collapse project “${name}”`,
    breadcrumbOpenSidebar: (project, investigation) => `${project} / ${investigation} · click to open the project sidebar`,
    breadcrumbShowInSidebar: (project, investigation) => `${project} / ${investigation} · click to show it in the sidebar`,
    copyIds: 'Copy project and investigation IDs',
    copyAllIds: 'Copy IDs',
    copyInvestigationId: 'Copy investigation ID',
    copyProjectId: 'Copy project ID',
    copyNodeId: 'Copy node ID',
    copiedAllIds: 'Copied IDs',
    copiedInvestigationId: (id) => `Copied investigation ID (${id})`,
    copiedProjectId: (id) => `Copied project ID (${id})`,
    copiedNodeId: (id) => `Copied node ID (${id})`,
    exportMarkdown: 'Export as Markdown',
    copyAsMarkdown: 'Copy as Markdown',
    copyMarkdownFull: 'Copy Full',
    copyMarkdownDiff: (changes) => `Copy Diff (+${changes})`,
    noMarkdownChanges: 'No changes since the last copy',
    copiedMarkdownDiff: (chars, fullChars) => `Copied the changes: ${chars.toLocaleString()} of ${fullChars.toLocaleString()} chars`,
    viewAsMarkdown: 'View text',
    downloadMarkdown: 'Download .md',
    selectAllMarkdown: 'Select all',
    closeMarkdownPreview: 'Close Markdown preview',
    exportMarkdownDetail: 'Detail level',
    exportMarkdownSummary: 'Summary',
    exportMarkdownFull: 'Full',
    exportMarkdownSummaryHint: 'All nodes and references without long verification logs — compact for browser AI chats.',
    exportMarkdownFullHint: 'Includes node verification details, queries, and code blocks.',
    exportMarkdownMermaid: 'Include Mermaid graph',
    exportMarkdownReply: 'For an external agent',
    exportMarkdownReplyHint: 'Ends with a Request section and asks the agent to reply with changes you can paste back.',
    pasteReply: 'Paste reply',
    pasteReplyHint: "Paste the agent's whole reply. Verigraph reads the JSON block at the end.",
    replyText: 'Reply',
    replyAgent: 'Agent',
    replyAgentPlaceholder: 'e.g. ChatGPT',
    checkReply: 'Check',
    applyReply: 'Apply',
    replyProblems: 'The reply could not be imported.',
    copyFixRequest: 'Copy fix request',
    fixRequestCopied: 'Copied. Paste it into the chat.',
    replyChanges: (count) => `${count} ${count === 1 ? 'change' : 'changes'} to apply`,
    replyNoChanges: 'The reply has no changes to record.',
    replyDuplicate: 'A node with this title already exists',
    replyOperation: (index, message) => `Operation ${index}: ${message}`,
    replyAdd: 'Add',
    replyStatusChange: (status) => `Status → ${status}`,
    replyApplied: (count) => `Applied ${count} ${count === 1 ? 'change' : 'changes'}`,
    replyFailed: 'Could not reach the server.',
    exportMarkdownStats: (nodes, chars) => `${nodes} ${nodes === 1 ? 'node' : 'nodes'} · ${chars.toLocaleString()} chars`,
    copiedMarkdown: (chars) => `Copied Markdown (${chars.toLocaleString()} chars)`,
    copyFallbackOpened: 'Clipboard blocked — text selected for manual copy.',
    copyMarkdownFromMenuFailed: 'Could not copy Markdown to the clipboard.',
    fetchMarkdownFailed: 'Could not export Markdown. Try again.',
    downloadedMarkdown: (filename) => `Downloaded ${filename}`,
    nodeMenu: (id) => `Actions for ${id}`,
    sortLabel: 'Sort',
    viewOptions: 'View options',
    sortOrder: { updated: 'Updated', name: 'Name', created: 'Created' },
    groupByProject: 'Group by project',
    lastDagUpdate: (relative) => `Last DAG update ${relative}`,
  },
  rename: {
    node: 'Rename node',
    project: 'Rename project',
    investigation: 'Rename',
    nodeInput: 'Node title',
    projectInput: 'Project name',
    investigationInput: 'Investigation title',
    save: 'Save',
    cancel: 'Cancel',
    hint: 'Double-click to rename',
    failed: 'Could not save the new name. Try again.',
  },
  layout: {
    compactTabs: 'View',
    compactProjects: 'Projects',
    compactOverview: 'Overview',
    compactGraph: 'Graph',
    openLeftSidebar: 'Open sidebar',
    closeLeftSidebar: 'Close sidebar',
    openRightPanel: 'Open details panel',
    closeRightPanel: 'Close details panel',
    resizeLeftSidebar: 'Drag to resize the sidebar (double-click to reset)',
    resizeRightPanel: 'Drag to resize the panel width (double-click to reset)',
    resizeDetailsColumns: 'Drag to resize the columns (double-click to reset)',
    resizeOverviewSplit: 'Drag to resize the overview pane (double-click to reset)',
    resizePanelHeight: 'Drag to resize the panel height (double-click to reset)',
    panelDock: 'Panel position',
    viewOptions: 'View options',
    viewMenu: { layout: 'Layout', show: 'Show', position: 'Position', layouts: { single: 'Single column', split: 'Two columns', tabs: 'Tabs' }, overview: 'Overview', events: 'Events', dock: { right: 'Right', bottom: 'Bottom', top: 'Top', float: 'Float' }, window: 'Separate window' },
    popOut: 'Open in a separate window',
    popIn: 'Return to the main window',
    dock: { right: 'Dock to right', bottom: 'Dock to bottom', top: 'Dock to top', float: 'Float panel' },
    overviewSplit: 'Keep overview alongside node details',
    overviewSplitTooNarrow: 'Show overview alongside details (widen the panel or dock top/bottom)',
    eventsSplit: 'Show events below node details',
    eventsSplitHide: 'Hide events below node details',
    eventsSplitTooShort: 'Show events below node details (dock the panel right or float it)',
    detailsLayout: 'Display layout',
    detailsLayouts: { single: 'Single-column view', split: 'Two-column view', tabs: 'Tabbed view' },
    detailsLayoutTooNarrow: 'Two-column view (widen the panel to use it)',
    detailsTabs: 'Node details tabs',
    detailsTab: { overview: 'Overview', verification: 'Verification' },
    moveFloatingPanel: 'Drag to move the panel',
    pinLeftSidebar: 'Keep sidebar open',
  },
  settings: {
    open: 'Settings',
    title: 'Settings',
    close: 'Close settings',
    fontSection: 'Font',
    fontSizeLabel: 'Application font size',
    fontPresetsLabel: 'Font size presets',
    fontPreset: { sm: 'Small', md: 'Default', lg: 'Large', xl: 'Extra large' },
    fontSliderLabel: 'Font size',
    fontFamilySection: 'Typeface',
    fontFamilySans: 'Text',
    fontFamilyMono: 'Code',
    fontFamilyDefault: 'Default',
    fontFamilyNoMatch: 'No installed face matches. Press Enter to use it as typed.',
    fontFamilyLoadAll: 'Load every installed font…',
    reset: 'Reset',
    previewLabel: 'Preview',
    previewTitle: 'Connection pool exhausted on the checkout API',
    previewSummary: 'p99 latency rose sharply right after the 14:05 deploy.',
    displaySection: 'Display',
    categoriesLabel: 'Settings categories',
    searchLabel: 'Search settings',
    searchPlaceholder: 'Search settings',
    searchEmpty: 'No settings match.',
    resetItem: 'Reset to default',
    category: { appearance: 'Appearance', canvas: 'Canvas', input: 'Input', code: 'Code', integrations: 'Integrations' },
    themeLabel: 'Theme',
    theme: { dark: 'Dark', light: 'Light' },
    languageLabel: 'Language',
    currencyLabel: 'Currency',
    jpyRateLabel: 'Yen per dollar',
    directionLabel: 'Graph layout',
    direction: { RIGHT: 'Left → Right (LR)', DOWN: 'Top → Bottom (TB)' },
    inputModeLabel: 'Input mode',
    inputMode: { auto: 'Auto', touch: 'Touch', mouse: 'Mouse' },
    canvasHoverPreviewLabel: 'Card hover preview',
    followLatestLabel: 'Auto-focus latest updated node',
    slowModeStepLabel: 'Slow mode interval',
    slowModeStep: { 600: 'Fast 0.6s', 1200: 'Normal 1.2s', 2400: 'Slow 2.4s' },
    codeWrapLabel: 'Wrap code blocks',
    codeHighlightLabel: 'Code syntax highlighting',
    toggle: { off: 'Off', on: 'On' },
    herdr: {
      section: 'herdr integration',
      description:
        'Verigraph only shows agents from herdr sessions and SSH machines set to View only or View & send. With View & send, it can also send them a message when an investigation is waiting on them.',
      mode: { off: 'Off', watch: 'View only', send: 'View & send' },
      kind: { session: 'Local session', machine: 'SSH machine' },
      unavailable: { session: 'Stopped', machine: 'Disabled' },
      readOnly: 'These settings can only be changed from a browser on the machine running the server.',
      saveFailed: 'Could not save herdr integration settings',
    },
    usage: {
      section: 'Claude Code usage',
      description:
        "Displays Claude Code's usage, reset times, and burn rate in the header. Turning this on creates the ~/.claude/verigraph-usage directory; turning it off removes it and its contents. Values are written by your status line script while the directory exists. See the README for setup.",
      label: 'Show in the header',
      waiting: 'No values yet. They appear once a Claude Code session replies. If they never do, add the status line lines from the README.',
      readOnly: 'This setting can only be changed from a browser on the machine running the server.',
      saveFailed: 'Could not save the usage limits setting',
    },
    alerts: {
      section: 'Agent notifications & read-aloud',
      description:
        'Controls whether your own scripts on this machine play notification sounds or read aloud for agents. Your scripts must check these switches first. See the README for setup.',
      notifications: 'Notifications',
      speech: 'Read aloud',
      readOnly: 'These settings can only be changed from a browser on the machine running the server.',
      saveFailed: 'Could not save agent notification and read-aloud settings',
    },
    invariants: {
      section: 'Graph invariants (Beta)',
      description:
        'Verigraph checks every write to an investigation against the rules a sound graph keeps. When on, a write that breaks one of the basic rules is rejected, and the agent is told how to fix it. All other rules only warn.',
      enabled: 'Reject writes that break basic rules',
      rules: 'Rules that reject writes:',
      fixedByEnv: 'VERIGRAPH_INVARIANTS_ENFORCE_CODES is set, so the server uses that list instead of this switch.',
      modeOff: '"Graph checks on writes" in Automatic actions is Off, so writes are not checked.',
      modeEnforce: '"Graph checks on writes" in Automatic actions is Enforce, so every rule rejects writes.',
      readOnly: 'This setting can only be changed from a browser on the machine running the server.',
      saveFailed: 'Could not save the graph invariants setting',
    },
    behavior: {
      section: 'Automatic actions',
      description: 'What the server does on its own. Changes apply right away, without a restart.',
      autoPokeMinutes: {
        label: 'Nudge idle agents after (minutes)',
        help: 'Sends a message to an idle herdr agent once an investigation has waited on it this long, on herdr servers set to Send. 0 turns this off; the sidebar button still works.',
      },
      nextStepAskMinutes: {
        label: 'Ask for the next step after (minutes)',
        help: 'Once an investigation has had open next actions this long, asks its idle agent once what you need to decide. 0 turns this off.',
      },
      presetExtractHours: {
        label: 'Suggest presets and audit decisions every (hours)',
        help: 'Runs claude -p on this schedule, which uses tokens. 0 turns off the hourly schedule, including answer drafts and loop checks; the buttons still work.',
      },
      invariantsMode: {
        label: 'Graph checks on writes',
        help: 'Checks every write to a graph, such as a hypothesis validated without supporting evidence. Warn records the problem, and Enforce rejects the write.',
        modes: { off: 'Off', warn: 'Warn', enforce: 'Enforce' },
      },
      resourceKpiProject: {
        label: 'Project for KPIs of processes left running',
        help: 'Records in this project’s KPIs how long the processes left running on this machine stay, and how often you open their list.',
        none: 'None',
      },
      locked: 'Set by {env}. Unset it and restart the server to change this here.',
      wholeNumber: 'Enter a whole number, 0 or more',
      saved: 'Saved',
      readOnly: 'These settings can only be changed from a browser on the machine running the server.',
      saveFailed: 'Could not save automatic actions',
    },
    kpiWatch: {
      section: 'KPI watch',
      description: 'Every 12 hours the server compares the KPIs with the week before. When one moves, it leaves a memo in the investigation chosen here, and that memo wakes its agent. Or it opens a new investigation and starts an agent in it; while that investigation is still active, later moves go to it as memos.',
      project: 'Project',
      target: 'Write to',
      none: 'Nowhere, only record',
      saved: 'The KPI watch will write to this investigation',
      cleared: 'The KPI watch will only record',
      readOnly: 'The KPI watch can only be changed from a browser on the machine running the server, or after logging in.',
      new: 'A new investigation, with an agent started in it',
      newNoServer: 'A new investigation with an agent: turn on sending to a herdr server first',
      server: 'Start agents on',
      launching: 'The KPI watch will open an investigation and start an agent when a KPI moves',
    },
    prGate: {
      section: 'PR gate',
      description: 'When on, an agent that reports every check with proof can open a pull request without asking.',
      project: 'Project',
      enabled: 'Allow opening PRs without asking',
      checkId: 'ID',
      checkTitle: 'Check',
      checkWhen: 'Applies when',
      checkWhenAlways: 'Always',
      optional: 'Can be marked not applicable',
      needsImage: 'Proof must include an image',
      add: 'Add check',
      save: 'Save',
      saved: 'PR gate settings saved',
      turnedOn: 'PR gate turned on',
      turnedOff: 'PR gate turned off',
      readOnly: 'The PR gate can only be changed from a browser on the machine running the server, or after logging in.',
      structureDiff: 'Attach structure diffs to reviews',
      structureDiffNote: 'When on, verigraph-cli structure-diff compares a change with Projections and prints images for evidence. When off, it prints nothing.',
      structureDiffOn: 'Structure diffs turned on',
      structureDiffOff: 'Structure diffs turned off',
    },
    quickTasks: {
      section: 'Quick tasks',
      description: 'Save recurring tasks. Pasting a PR link starts the agent right away.',
      add: 'Add quick task',
      name: 'Name',
      input: 'Starts from',
      inputs: { none: 'Button (no input)', pr: 'Pull request link' },
      repo: 'GitHub repository',
      title: 'Investigation title',
      prompt: 'Request',
      variables: 'Supports {{pr.number}}, {{pr.url}}, and {{date}}.',
      project: 'Project',
      modelDefault: 'Default',
      enabled: 'Enabled',
      save: 'Save',
      saved: 'Saved quick tasks',
      saveFailed: 'Could not save quick tasks',
      readOnly: 'Quick tasks can only be changed from a browser on the machine running the server.',
      defaultName: 'PR review',
      defaultPrompt:
        'Review the pull request {{pr.url}}. Record what you find as a conclusion, then ask with verigraph_request_human whether to post it to the pull request. Do not post to GitHub before the user answers.',
    },
    modelJudge: {
      section: 'Auto model selection',
      description: 'Switches how the model is chosen when the agent launch form is set to Auto. Changes apply from the next selection.',
      label: 'Method',
      judges: { haiku: 'Haiku', jev: 'Jev' },
      external: "Using Jev sends the text of the investigation's objectives to the external service TypeSafe.",
      noKey: 'To use Jev, set the TYPESAFE_API_KEY environment variable and restart the server.',
      fallback: 'Jev is selected, but the TYPESAFE_API_KEY environment variable is not set on the server, so Haiku is choosing the model for now.',
      readOnly: 'This setting can only be changed from a browser on the machine running the server.',
      saveFailed: 'Could not save the auto model selection setting',
    },
  },
  follow: {
    ariaLabel: 'Auto-follow the latest updated node',
    enableTitle: 'Auto-follow off · click to focus each newly updated node',
    disableTitle: 'Auto-follow on · click to stop following updates',
  },
  feedback: {
    question: { 'since-list': 'Was this list of changes useful?' },
    thanks: 'Thanks for the feedback.',
    noteSent: 'Note sent. Thank you.',
    good: 'Useful',
    bad: 'Not useful',
    noteLabel: 'What was wrong? (optional)',
    send: 'Send',
    feature: { 'since-list': 'List of changes' },
  },
  since: {
    region: 'Unseen changes',
    markSeen: 'Mark as seen',
    showList: 'Show changes',
    hideList: 'Hide changes',
    addedOne: 'Added',
    showNode: 'Show on canvas',
    added: (count) => `${count} added`,
    updated: (count) => `${count} changed`,
    diff: 'What changed',
    folded: 'Unchanged text omitted',
    field: { title: 'Title', summary: 'Summary', detail: 'Verification details', status: 'Status', polarity: 'Polarity', doneWhen: 'Done criteria', references: 'References', constraints: 'Constraints', severity: 'Severity', source: 'Source', risk: 'Risk', retracted: 'Retracted', retractedReason: 'Retraction reason' },
  },
  slowMode: {
    ariaLabel: 'Show streamed writes one at a time',
    enableTitle: 'Slow mode off · click to show incoming writes one at a time',
    disableTitle: 'Slow mode on · click to show every write as it arrives',
    backlog: (count) => `+${count}`,
    flushTitle: 'Show all held-back writes now',
  },
  pip: {
    open: 'Open status in picture-in-picture',
    close: 'Close picture-in-picture',
    backToTab: 'Back to tab',
    lastWrite: (relative) => `Last write ${relative}`,
    empty: 'No nodes yet',
    recent: 'Recent events',
    reason: { human: 'Waiting on you', alert: 'Needs a look', milestone: 'Milestone', latest: 'Latest' },
    waiting: 'Other investigations not moving',
    moreWaiting: (n) => `${n} more`,
  },
  sessions: {
    count: (n) => `${n} ${n === 1 ? 'session' : 'sessions'}`,
    title: 'Active sessions',
    writes: (n) => `${n} ${n === 1 ? 'write' : 'writes'}`,
    lastSeen: (relative) => `seen ${relative}`,
  },
  herdr: {
    status: { working: 'Working', blocked: 'Needs approval', idle: 'Idle', done: 'Done', unknown: 'Unknown' },
    badge: (status, n) => (n > 1 ? `Agent: ${status} (${n} agents)` : `Agent: ${status}`),
    stalled: "Unread messages: the agent isn't running",
    unnamed: 'Unnamed agent',
    context: (percent) => `ctx ${percent}%`,
    tokens: (count) => `${count} tok`,
    usageTitle: (percent, tokens, model) => `Model: ${model} · Context used: ${percent} · Session total tokens: ${tokens}`,
    poke: 'Notify agent',
    poked: (sent, skipped) =>
      [sent > 0 ? `Notified ${sent} agent${sent > 1 ? 's' : ''}` : 'No agents notified', ...skipped].join(' · '),
    cleanUp: 'Remove herdr workspace',
    cleanedUp: {
      closed: 'Removed the herdr workspace. If it was a worktree, its branch was kept.',
      asked: 'Not removed due to uncommitted changes. Answer the question in this investigation.',
      later: 'Will remove the herdr workspace once the agent is idle',
      refused: 'Could not remove the herdr workspace',
      kept: 'Kept the herdr workspace as you previously chose',
      in_use: 'Cannot remove: this workspace is in use by an open investigation',
      protected: 'Cannot remove: this workspace is the main checkout or runs the Verigraph server',
      no_workspace: 'No herdr workspace to remove',
    },
    ask: 'Ask agent',
    askInput: 'Question for the agent',
    askPlaceholder: 'e.g. How far along are you?',
    askSubmit: 'Ask',
    askMemo: (question) => `User question. Write your answer in this memo's resolution note: ${question}`,
    asked: (sent, skipped) =>
      [
        sent > 0 ? `Saved as a memo and notified ${sent} agent${sent > 1 ? 's' : ''}` : 'Saved as a memo; no agents notified',
        ...skipped,
      ].join(' · '),
    sendLocalOnly: 'Cannot send from this device. Start the server with VERIGRAPH_AGENT_VIEW_PASSWORD to allow remote access.',
    stop: 'Emergency stop',
    stopped: (sent, skipped) =>
      [sent > 0 ? `Stopped ${sent} agent${sent > 1 ? 's' : ''}` : 'Stopped; no agent was running', ...skipped].join(' · '),
    stopAll: 'Bulk emergency stop',
    leftovers: (count) => `${count.toLocaleString()} ${count === 1 ? 'process tree' : 'process trees'} left running`,
    leftoversDeleted: (count) => `${count.toLocaleString()} ${count === 1 ? 'process tree' : 'process trees'} left running in deleted worktrees`,
    leftoversHint: 'Their parent exited, but these Verigraph, vite or vitest processes still run. Those in deleted worktrees are selected; the others may be servers started on purpose.',
    leftoversMeta: (mb, processes, pid) => `${mb.toLocaleString()} MB · ${processes.toLocaleString()} ${processes === 1 ? 'process' : 'processes'} · PID ${pid}`,
    leftoversAge: (ms) => (ms >= 86_400_000 ? `${Math.floor(ms / 86_400_000)} d ago` : ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h ago` : `${Math.max(1, Math.floor(ms / 60_000))} min ago`),
    leftoversDeletedMark: 'Its worktree was deleted',
    leftoversStop: (n) => (n === 1 ? 'Stop 1 process tree' : `Stop ${n} process trees`),
    leftoversStopped: (n) => (n === 1 ? 'Asked 1 process tree to stop' : `Asked ${n} process trees to stop`),
    processes: 'Processes',
    processesHint: 'CPU is a recent average from ps. Memory counts each agent with everything it started.',
    processesUnlinked: 'Agents not tied to an investigation',
    processesMeta: (mb, cpu, processes) => `${mb.toLocaleString()} MB · ${cpu.toLocaleString()}% CPU · ${processes.toLocaleString()} ${processes === 1 ? 'process' : 'processes'}`,
    processesKinds: (list) => `By kind: ${list}`,
    processesOther: 'other under agents',
    stopAllHint: 'Sends Esc to agents in the selected investigations and marks them stopped. Resume each investigation individually.',
    stopAllLoading: 'Loading…',
    stopAllEmpty: 'No investigations to stop',
    stopAllOutside: 'Running outside a worktree; may be the parent session. Unchecked by default.',
    stopAllOutsideChecked: 'This may stop the parent session.',
    stopAllSubmit: (n) => (n === 1 ? 'Stop 1 investigation' : `Stop ${n} investigations`),
    stopAllCancel: 'Cancel',
    terminate: 'Terminate agent process',
    terminateConfirm: 'Terminate the agent process? Worktree changes and the conversation are kept, and Resume continues it.',
    terminateSubmit: 'Terminate',
    resume: 'Resume',
    focus: 'Switch to agent terminal in herdr',
    focused: (raised) => (raised ? 'Switched to the agent in herdr' : 'Switched to the agent in herdr. Check herdr to view it.'),
    focusFailed: (reason) => `Could not switch to the agent: ${reason}`,
    resumed: (restarted) => (restarted ? 'Resumed: the agent was started again' : 'Resumed'),
    stoppedPill: 'Stopped',
    terminatedPill: 'Terminated',
    stoppedTitle: (terminated) =>
      terminated ? 'Stopped, agent process terminated. Resuming starts the agent again; until then nothing is sent to it.' : 'Stopped. Nothing is sent to agents until resumed.',
    stewardOptOut: 'Turn off auto-assist',
    stewardOptOutHint: 'Stops draft answers, next-step prompts, and automatic workspace cleanup. Agent notifications still go out.',
    stewardOptIn: 'Turn on auto-assist',
    stewardOptedOut: 'Auto-assist is off: no draft answers, next-step prompts, or automatic workspace cleanup. Agent notifications still go out.',
    stewardOptedOutShort: 'Auto-assist off',
    count: (status, n) => `${status}: ${n} ${n === 1 ? 'agent' : 'agents'}`,
    linkAgent: 'Link existing herdr agent',
    switchAgent: 'Switch herdr agent',
    noLinkableAgents: 'No unlinked agents',
    unlinkAgent: 'Unlink agent',
    searchAgents: 'Search by name or task',
    noMatchingAgents: 'No matching agents',
    currentAgent: (name) => `Current: ${name}`,
    launchAgent: 'Start new agent',
    launchTarget: 'herdr server',
    launchDir: 'Repository path',
    launchWorktree: 'Create worktree',
    launchModel: 'Agent / Model',
    launchAntigravityHint: 'Starts Antigravity CLI (agy) with the default model, skipping all permission prompts.',
    launchModels: { auto: 'Auto', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable', antigravity: 'Antigravity' },
    launchModelJudging: 'Choosing a model…',
    launchModelSuggested: (model) => `Will use ${model}.`,
    launchModelFallback: (model) => `Couldn't auto-select a model. Will use ${model}.`,
    launchSubmit: 'Start',
    launchBack: 'Back to agents',
    launchChecking: 'Checking…',
    launchSummaryNoDir: 'No path',
    launchDirPlaceholder: '/path/to/repo',
    launchLocalOnly: "Can't start agents from this device. Set VERIGRAPH_AGENT_VIEW_PASSWORD when starting the Verigraph server to allow remote access.",
    launchNoTarget: 'No herdr server is available to start agents. Choose "View & send" in herdr settings.',
    launchNoDir: "No repository path is set for this project yet. Start the agent from the investigation's ⋯ menu, or set a path in Launch options next time.",
    launchLoginFirst: "Log in to start agents from this device, then start it from the investigation's ⋯ menu.",
    launchModelAfterCreate: 'Auto picks a model from the objective when created.',
    launchResume: 'Resume the previous session',
    launchNew: 'Start a new session',
    launchResumeDetail: (id, ago) => `${id} · last written ${ago}`,
    launchResumeSubmit: 'Resume',
    launchResumeRunning: "Can't resume while this session is running in herdr. Link it from the agent list instead.",
    launchResumeMissing: "The working directory no longer exists, so this session can't be resumed.",
    launchResumeRecent: "This session was written to within the last 10 minutes. Make sure it isn't still running elsewhere to avoid conflicts.",
    launched: (name, blocked) => (blocked ? `Started ${name}. Action needed in herdr.` : `Started ${name} and linked it`),
  },
  stream: {
    toolbar: 'Stream and playback',
    connection: {
      connected: 'Connected',
      connecting: 'Connecting',
      reconnecting: 'Reconnecting',
      disconnected: 'Disconnected',
    },
    server: {
      button: (state) => `Server connection: ${state}`,
      staleButton: (state) => `Server connection: ${state}. Server updated — reload page`,
      title: 'Server',
      status: 'Status',
      version: 'Version',
      pageVersion: 'Page version',
      reload: 'Reload page',
      startedAt: 'Started',
      serverUrl: 'Server URL',
      mcpUrl: 'MCP URL',
      copyMcpUrl: 'Copy MCP URL',
      copiedMcpUrl: 'Copied the MCP URL',
      graphVersion: 'Graph version',
      lastEvent: 'Last event',
      sseConnections: 'SSE connections',
      allowedHosts: 'Allowed hosts',
      anyIpAddress: 'Any IP address',
      error: 'Error',
      updateRow: 'Update',
      update: 'Check & update',
      updating: 'Checking for updates…',
      updateResult: (r) =>
        r.status === 'updated' ? `Updated ${r.fromSha} → ${r.toSha}. The server is restarting` :
        r.status === 'up_to_date' ? 'Already up to date' :
        r.status === 'dirty' ? 'A newer version exists, but the working tree has uncommitted changes' :
        r.status === 'skipped' ? `Update check skipped (${r.reason})` :
        `Update failed (${r.reason ?? 'error'}): ${r.message ?? ''}`,
    },
    playback: 'Playback',
    play: 'Play',
    replay: 'Replay',
    pause: 'Pause',
    step: 'Step',
    runAll: 'Run All',
    reset: 'Reset',
    resetTitle: 'Reset scenario',
    playTitle: 'Play the scenario',
    replayTitle: 'Replay from the first step',
    nextStep: (title) => `Next: ${title}`,
    complete: 'Scenario complete',
    duplicates: (n) => `${n} dup`,
    ignoredTitle: (n) => `${n} duplicate/stale event(s) ignored by the reducer`,
    playing: 'Playing',
  },
  filter: {
    toolbar: 'Graph filters',
    kind: 'Kind',
    status: 'Status',
    onlyChip: (label) => `Show only ${label}. Shift- or ⌘-click to add or remove it`,
    searchPlaceholder: 'Search ID, title, details…',
    searchLabel: 'Search nodes',
    clearSearch: 'Clear search',
    reset: 'Clear filters',
    resetTitle: 'Reset all filters',
    visibleTitle: 'Visible nodes / total nodes',
    session: 'Session',
    allSessions: 'All sessions',
    hypothesisStatus: 'Hypothesis status',
    openFilters: 'Filters',
    filtersTitle: 'Filter by kind, status and session',
    activeCount: (count) => (count === 1 ? '1 active filter' : `${count} active filters`),
    hideInvalidated: 'Hide invalidated',
    hideInvalidatedTitle: 'Hide invalidated hypotheses',
    showInvalidatedTitle: 'Show invalidated hypotheses again',
    hiddenChip: (label) => `No ${label}`,
    sessionChip: (label) => `Session: ${label}`,
    removeFilter: (label) => `Remove filter: ${label}`,
  },
  canvas: {
    flowAria: { controls: 'Canvas controls', zoomIn: 'Zoom in', zoomOut: 'Zoom out', minimap: 'Minimap', node: 'Press Enter or Space to select this node.' },
    noMatchTitle: 'No nodes match the current filters',
    noMatchHint: 'Adjust status, kind, or search — or reset filters.',
    layoutFailed: 'Layout failed',
    showMiniMap: 'Show minimap',
    hideMiniMap: 'Hide minimap',
    fitModesLabel: 'Fit modes',
    fitMode: { all: 'Fit all', width: 'Fit width', height: 'Fit height' },
    fitModeTitle: { all: 'Fit the entire graph', width: 'Fit to width', height: 'Fit to height' },
    direction: { RIGHT: 'Left → right (LR)', DOWN: 'Top → bottom (TB)' },
    directionTitle: (current) => `Layout: ${current} · click to switch`,
    expandEvidence: 'Expand evidence nodes',
    moreControls: 'More view options',
    moreMenu: {
      follow: 'Auto-follow the latest update',
      slow: 'Show updates one at a time',
      direction: { RIGHT: 'Arrange left to right', DOWN: 'Arrange top to bottom' },
      expandEvidence: 'Show evidence as nodes',
    },
    attachEvidence: 'Attach evidence to hypotheses',
    help: 'Help & legend',
    kinds: 'Node kinds',
    kindHint: {
      objective: 'What the investigation is for: the goal, when it is done, and the constraints to keep',
      symptom: 'An observed problem: alert, error or metric',
      hypothesis: 'A candidate cause under investigation',
      evidence: 'Data that supports or refutes a hypothesis',
      conclusion: 'Final root cause and fix drawn from validated hypotheses; negative conclusions appear in red',
      next_action: 'Concrete remediation or follow-up task drawn from a conclusion or hypothesis',
    },
    legend: 'Edge legend',
    relationHint: {
      supports: 'Evidence backs the hypothesis',
      refutes: 'Evidence contradicts the hypothesis',
      suggests: 'A symptom or objective raises the hypothesis',
      derives: 'A hypothesis branches into a narrower one',
      concludes: 'A hypothesis leads to the conclusion',
      proposes: 'A conclusion or hypothesis proposes a concrete next action',
    },
    relationHintRuledOut: 'A ruled-out hypothesis positively backs the conclusion (e.g. PR risk cleared)',
    relationHintInconclusive: 'An inconclusive hypothesis passes into a conclusion or follow-up hypothesis (dashed violet)',
    statuses: 'Hypothesis status',
    tips: 'Tips',
    tipsText: 'Click a node to open its details panel, click empty canvas to close it. Card hover previews can be turned on in Settings. Browser back and forward work too.',
  },
  panel: {
    tabs: 'Details panel tabs',
    details: 'Inspector',
    events: (n) => `Events (${n})`,
    memos: (n) => (n > 0 ? `Memos (${n})` : 'Memos'),
    screen: 'Terminal',
  },
  inspector: {
    panel: 'Details panel',
    overview: 'Graph overview',
    nodes: 'Nodes',
    edges: 'Edges',
    distribution: 'Hypothesis status distribution',
    keyHypotheses: 'Key hypotheses',
    keyHypothesesEmpty: 'No hypotheses to show with the current filters.',
    conclusions: 'Conclusions',
    concludedFrom: 'Concluded from',
    nextActions: 'Next actions',
    proposedFrom: 'Proposed from',
    selectHint: 'Click any node to see its summary, verification details, and related nodes.',
    close: 'Deselect node',
    hidden: 'Hidden by current filters',
    evidenceCounts: 'Recorded evidence',
    source: 'Source',
    updated: 'Updated',
    summary: 'Summary',
    references: 'References',
    referencesEmpty: 'No reference links yet. Attach primary docs, dashboards, or PR URLs to ground this node.',
    openReference: (title) => `Open “${title}” in a new tab`,
    githubState: { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' },
    githubKind: { pull: 'PR', issue: 'Issue' },
    refreshGithubState: 'Refresh status from GitHub',
    refreshGithubStateOf: (title) => `Refresh status for “${title}” from GitHub`,
    detail: {
      title: 'Verification details',
      empty: 'No verification details yet.',
    },
    evidenceDetails: 'Verification evidence',
    relatedNodes: 'Related nodes',
    relatedSort: { id: 'ID', updated: 'Updated' },
    relatedSortSwitch: { id: 'Sort by ID', updated: 'Sort by last updated' },
    linkSort: { written: 'As written', cited: 'Most cited', added: 'Recently added', updated: 'Recently updated' },
    linkSortLabel: 'Sort links',
    linkSortUpdatedHint: "By the citing nodes' last update",
    relatedGroup: {
      in: {
        supports: 'Supported by',
        refutes: 'Refuted by',
        suggests: 'Suggested by',
        derives: 'Derived from',
        concludes: 'Concluded from',
        proposes: 'Proposed by',
      },
      out: {
        supports: 'Supports',
        refutes: 'Refutes',
        suggests: 'Suggests',
        derives: 'Derives',
        concludes: 'Concludes',
        proposes: 'Proposes',
      },
    },
    breakdown: 'Breakdown',
    symptoms: 'Symptoms',
    citedLinks: 'Referenced links',
    relatedInvestigations: 'Related investigations',
    mentionDirection: { in: 'Mentions this', out: 'Mentioned here', both: 'Both ways' },
    mentionedFrom: 'Mentioned in other investigations',
    citedBy: 'Referenced by',
    none: 'None',
    createdBy: (label) => `Created by ${label}`,
    updatedBy: (label) => `Updated by ${label}`,
    contributors: 'Contributors',
    copyResume: (label) => `Copy the command that resumes ${label}`,
    resumeCopied: 'Copied',
  },
  markdown: {
    copyCode: 'Copy',
    copied: 'Copied',
    copyCodeLabel: (lang) => (lang ? `Copy ${lang} code` : 'Copy code'),
    wrapCode: 'Wrap long lines',
    highlightCode: 'Syntax highlighting',
    imagePlaceholder: (alt) => `[Image: ${alt}]`,
    imageUntitled: 'untitled',
    zoomImage: 'Enlarge image',
    closeImage: 'Close',
    imageViewer: 'Image viewer',
    imageBroken: 'Could not load the image',
    imageBlocked: (alt) => (alt ? `Image not shown (unsupported URL): ${alt}` : 'Image not shown (unsupported URL)'),
  },
  emptyState: {
    eyebrow: 'Live SSE · localhost',
    title: 'The investigation hasn’t started yet',
    hint: (id, total) =>
      `Drive the ${id} agent through its ${total || ''} steps and watch the hypothesis DAG grow event by event.`,
    start: 'Start Live Stream',
    stepOnce: 'Step Once',
    runFull: 'Run Full Scenario',
    waitingBefore: 'Waiting for the SSE endpoint… run ',
    waitingAfter: '.',
    agentEyebrow: 'Agent-driven investigation',
    agentTitle: 'Waiting for the first finding',
    agentHint: (title) =>
      `“${title}” has no scripted scenario. Nodes appear here as soon as an MCP client or the CLI writes to this investigation.`,
  },
  eventLog: {
    region: 'Event log',
    title: 'Event stream',
    meta: (received, ignored, shown) => `${shown} total · ${received} live${ignored > 0 ? ` · ${ignored} duplicates skipped` : ''}`,
    empty: 'No events yet. Press Play or Step to drive the investigation.',
    select: (id) => `Select ${id}`,
    actorTitle: (label) => `Written by ${label}`,
    typeFilter: 'Event type',
    allTypes: 'All types',
    filtered: (shown, total) => `${shown} of ${total} shown`,
    selectedOnly: (id) => (id ? `Show only ${id} events` : 'Select a node to filter to its events'),
    milestones: 'Show milestones only (added nodes, status changes, requests, answers, memos)',
    oldestFirst: 'Sort oldest first',
    showField: (field) => `Show ${field} in Inspector`,
    noMatch: 'No matching events',
    nodeHistory: 'Event history',
  },
  eventType: {
    snapshot: 'Snapshot',
    node_added: 'Node added',
    node_updated: 'Node updated',
    status_changed: 'Status changed',
    edge_added: 'Link added',
    edge_removed: 'Link removed',
    memo_added: 'Memo added',
    memo_resolved: 'Memo resolved',
    drafts_sent: 'Drafts sent',
  },
  events: {
    snapshot: (nodes, edges, version) => `${nodes} nodes · ${edges} edges · v${version}`,
    updated: 'updated',
    markedOutdated: (ids) => `Marked outdated: ${ids.join(' ')}`,
    clearedOutdated: (ids) => `Outdated cleared: ${ids.join(' ')}`,
    markedThenClearedOutdated: (ids) => `Marked outdated, cleared: ${ids.join(' ')}`,
    update: {
      human_asked: 'Asked a human',
      human_answered: 'Answered',
      human_declined: 'Declined',
      answer_drafted: 'Draft answer saved',
      answer_discarded: 'Draft answer discarded',
      human_closed: 'Human request closed',
      agent_asked: 'Asked an agent',
      agent_drafted: 'Draft request saved',
      agent_draft_discarded: 'Draft request discarded',
      agent_closed: 'Agent request closed',
      agent_answered: 'Agent answered',
      answer_settled: 'Answer settled',
      answer_sent_back: 'Answer sent back',
      request_held: 'Request held behind your question',
      wait_started: 'Wait started',
      wait_released: 'Wait ended — asked an agent',
      wait_cancelled: 'Wait cancelled',
    },
    memoAdded: (memoId, firstLine) => `${memoId} sent · ${firstLine}`,
    memoDrafted: (memoId, firstLine) => `${memoId} drafted · ${firstLine}`,
    draftsSent: (n) => `Sent ${n} drafts`,
    memoResolved: (memoId, nodeIds) => `${memoId} applied to ${nodeIds.join(', ')}`,
    memoWithdrawn: (memoId) => `${memoId} withdrawn`,
    memoDropped: (memoId, note) => `${memoId} handled · ${note}`,
  },
  nodeRef: {
    jumpHint: 'Click to jump in graph',
    selectHint: 'Click the card for details',
    edgeCount: (inCount, outCount) => `${inCount} in · ${outCount} out`,
    hidden: 'Hidden by current filters',
  },
  stale: {
    badge: 'Outdated',
    sectionTitle: 'Outdated',
    bannerTitle: 'Outdated',
    fromNodes: (ids) => 'Premise changed: ' + ids,
    reason: {
      node_updated: 'An upstream node was updated',
      status_changed: 'An upstream hypothesis status changed',
      evidence_added: 'New evidence was added to a settled hypothesis',
      edge_removed: 'An upstream link was removed',
    },
    markReviewed: 'Mark as reviewed',
  },
  objective: {
    sectionTitle: 'Objectives',
    add: 'Add objective',
    edit: 'Edit',
    title: 'Objective',
    titlePlaceholder: 'What do you want to achieve or decide?',
    doneWhen: 'Done when',
    doneWhenPlaceholder: 'What has to be true to call it done?',
    constraints: 'Constraints',
    constraintsPlaceholder: 'One per line, e.g. Do not touch production',
    background: 'Background',
    backgroundPlaceholder: 'Why this matters, what is known so far',
    cancel: 'Cancel',
    create: 'Add',
    save: 'Save',
    emptyHint: 'Write what this investigation is for. Agents read it before planning.',
  },
  presets: {
    tab: (n) => (n > 0 ? `Presets (${n})` : 'Presets'),
    unsavedDraft: 'Unsaved draft',
    serverNotice: 'Saved in ~/.verigraph. Edits apply to running agents on next sync.',
    countSummary: (enabled, total) => `${enabled} of ${total} enabled`,
    activeSummary: (active, total) => `${active} active · ${total} total`,
    charsSummary: (chars) => ` · ${chars.toLocaleString('en')} chars`,
    charsHint: (limit) =>
      `Total characters in the text and "When" field for presets sent to agents in this project. Claude Code caps SessionStart hook context at ${limit.toLocaleString('en')} characters.`,
    thisProject: (name) => `This project · ${name}`,
    noneForProject: 'No presets apply to this project.',
    otherProjects: 'Other projects',
    expandGroup: (name) => `Expand “${name}”`,
    collapseGroup: (name) => `Collapse “${name}”`,
    collapseRow: 'Collapse',
    add: 'Add',
    allProjects: 'All projects',
    always: 'Always',
    whenLabel: 'When',
    paused: 'Paused',
    edit: 'Edit',
    archive: 'Archive',
    unarchive: 'Unarchive',
    archivedGroup: 'Archived',
    delete: 'Delete permanently',
    toggleLabel: (id) => `Toggle ${id} enabled`,
    confirmDelete: 'Delete permanently? This cannot be undone.',
    cancel: 'Cancel',
    deleting: 'Deleting…',
    newHeading: 'New preset',
    editHeading: (id) => `Edit ${id}`,
    textLabel: 'Instruction',
    textPlaceholder: 'e.g. Review UI copy before opening a PR.',
    whenFieldLabel: 'When to apply',
    optional: 'Optional',
    whenPlaceholder: 'Blank = always apply (e.g. When writing a PR)',
    whenHelper: 'Plain language — the agent decides when it applies.',
    projectsLabel: 'Projects',
    noProjectsHelper: 'Create a project to scope presets to specific projects.',
    shortcutMac: '⌘↵ to save',
    shortcutOther: 'Ctrl+↵ to save',
    submitAdd: 'Add',
    submittingAdd: 'Adding…',
    submitEdit: 'Save',
    submittingEdit: 'Saving…',
    unsaved: 'Unsaved changes',
    discard: 'Discard',
    keepEditing: 'Keep editing',
    emptyTitle: 'No presets yet',
    emptyDescription: 'Add standing rules for agents to follow across investigations — e.g. "Don\'t include node IDs in PRs."',
    emptyCta: 'Add your first preset',
    loading: 'Loading…',
    loadFailed: 'Failed to load presets.',
    retry: 'Retry',
    textRequired: 'Please enter an instruction.',
    saveFailed: 'Failed to save. Please try again.',
    deleteFailed: 'Failed to delete. Please try again.',
    archiveFailed: 'Failed to archive or unarchive. Please try again.',
    toggleFailed: 'Failed to update status.',
    dismissError: 'Dismiss error',
    suggestionsGroup: 'Suggestions',
    suggestionsHint: 'Suggested by agents from your instructions. They won’t apply until you adopt them.',
    suggestionsWaiting: 'Pending suggestions',
    adopt: 'Adopt',
    editAndAdopt: 'Edit & adopt',
    reject: 'Reject',
    adoptHeading: (id) => `Adopt ${id}`,
    submitAdopt: 'Adopt',
    submittingAdopt: 'Adopting…',
    rationaleLabel: 'Why',
    suggestedIn: (investigationId) => `From ${investigationId}`,
    adoptFailed: 'Failed to adopt. Please try again.',
    rejectFailed: 'Failed to reject. Please try again.',
    extractNow: 'Find suggestions',
    extracting: 'Searching…',
    extractHint: 'Claude reads what you wrote in this project’s investigations and suggests presets. It also runs once a day, and only when there is something new.',
    extractNever: 'Not checked yet',
    extractSummary: (when, read, suggested) => `Checked ${when} · ${read} read · ${suggested} suggested`,
    extractError: (when, message) => `Check failed (${when}): ${message}`,
    extractFailed: 'Failed to find suggestions. Please try again.',
    extractPromptOpen: 'Instructions for finding suggestions',
    extractPromptOpenSet: 'Instructions for finding suggestions (configured)',
    extractPromptTitle: 'Instructions for finding suggestions',
    extractPromptPlaceholder: 'e.g., Focus on my preferences for reviews and testing.',
    extractPromptHelper: 'Saved for this project and appended to the built-in instructions sent to Claude. Leave empty to use only the built-in instructions.',
    extractPromptSave: 'Save',
    extractPromptFailed: 'Failed to save instructions. Please try again.',
    reviewNow: 'Review',
    reviewing: 'Reviewing…',
    reviewHint:
      'Claude reviews the presets that apply to this project and proposes merging, resolving conflicts, narrowing conditions, or disabling them. Presets are not changed until you adopt a proposal.',
    reviewNever: 'Not reviewed yet',
    reviewSummary: (when, reviewed, proposed) => `Reviewed ${reviewed}, proposed ${proposed} (${when})`,
    reviewError: (when, message) => `Last review failed (${when}): ${message}`,
    reviewFailed: 'Could not review presets. Please try again.',
    reviewsGroup: 'Preset review proposals',
    reviewsHint: 'Adopting a proposal rewrites or disables presets. Nothing is deleted.',
    reviewKind: { merge: 'Merge', conflict: 'Resolve conflict', narrow: 'Narrow condition', disable: 'Disable' },
    reviewEffect: (kind, ids) =>
      kind === 'merge'
        ? `Disables ${ids.join(', ')} and adds the merged preset.`
        : kind === 'disable'
          ? `Disables ${ids.join(', ')}.`
          : `Updates ${ids[0]}'s text and condition.`,
    reviewAfter: 'After',
    reviewAdoptFailed: 'Could not adopt this proposal. Presets may have changed. Please review again.',
    auditNow: 'Audit now',
    auditing: 'Auditing…',
    auditHint:
      'Claude checks the decisions agents made on their own in this project against your presets: settled hypotheses, conclusions, closed actions and handled memos. It also runs once a day, and only when there is something new.',
    auditNever: 'Not audited yet',
    auditSummary: (when, judged, found) => `Checked ${judged} decisions, ${found} flagged (${when})`,
    auditError: (when, message) => `Last audit failed (${when}): ${message}`,
    auditFailed: 'Could not audit decisions. Please try again.',
    findingsGroup: 'Audit findings',
    findingsHint: 'What the daily check of agent decisions found. Nothing is undone automatically.',
    findingKind: { violation: 'Breaks a preset', doubtful: 'Questionable', overturned: 'Changed by you' },
    decisionKind: { status: 'Hypothesis verdict', conclusion: 'Conclusion', action: 'Closed action', memo: 'Memo' },
    findingWhere: (investigationId, nodeId) => (nodeId ? `${investigationId} / ${nodeId}` : investigationId),
    findingDecision: 'Decision',
    findingOverturned: 'You changed this decision after the agent made it.',
    findingDismiss: 'Mark as seen',
    findingDismissFailed: 'Could not update this finding. Please try again.',
  },
  agentScreen: {
    title: 'Agent terminal',
    textLabel: 'Assigned agent terminal output',
    readOnly: 'Read only',
    visibleOnly: 'History hidden while working',
    loading: 'Loading terminal…',
    needPassword: 'Log in to view the terminal.',
    disabled: 'Terminal viewing is disabled. To enable it, set a password in VERIGRAPH_AGENT_VIEW_PASSWORD when starting the server.',
    noAgent: 'The assigned agent is not running in herdr.',
    locked: (seconds) => `Too many incorrect attempts. Try again in ${seconds}s.`,
    failed: (message) => `Could not load terminal: ${message}`,
  },
  agentLogin: {
    title: 'Agent login',
    label: 'Verigraph server password',
    placeholder: 'Password set when the server started',
    note: "You'll stay signed in on this browser for 30 days.",
    wrong: 'Incorrect password.',
    submit: 'Log in',
    logOut: 'Log out of this browser',
    loggedOut: 'Logged out',
  },
  memo: {
    sectionTitle: 'Memos',
    quickOpen: 'Write a memo',
    quickOpenKey: 'Write a memo (M)',
    quickClose: 'Close memo',
    aboutNode: (nodeId) => `Write a memo about ${nodeId}`,
    mentionList: 'Nodes to mention',
    pendingTitle: 'Pending memos',
    label: 'Memo to the agent',
    placeholder: 'Anything: a hunch, an observation, a request. The agent decides where it goes. Type @ to mention a node.',
    submit: 'Send',
    submitTitle: 'Send with your other drafts and notify the agent',
    addToDraft: 'Add to draft',
    addToDraftHint: 'Save without notifying the agent',
    submitHint: '⌘↵ Send · ⇧⌘↵ Add to draft',
    waitingTitle: 'Sent with your answers once all questions are answered',
    waitingHint: '⌘↵ Add to draft · Sent with your answers',
    withdraw: 'Withdraw',
    draftBadge: 'Not sent',
    hint: 'The agent applies each memo by updating or adding nodes, then moves it to Applied memos below. It also appears in the details of those nodes.',
    archiveTitle: 'Applied memos',
    archivedNote: (note) => `Agent: ${note}`,
    archiveEmpty: 'No applied memos yet.',
    appliedTo: 'Applied to',
  },
  agentRequest: {
    bannerTitle: 'Request to the agent',
    open: 'Ask the agent',
    askLabel: 'What should the agent do?',
    askPlaceholder: 'e.g. This was ruled out too early: check the pool size in production',
    submit: 'Add to drafts',
    cancel: 'Cancel',
    withdraw: 'Withdraw',
    handledHint: 'The agent reads it from the graph and clears it once handled.',
    draftTitle: 'Draft request',
    draftHint: 'Not sent · Send it to the agent from the drafts tray in the header.',
    draftBadge: 'Request not sent',
    discard: 'Discard',
    requestedBy: (label) => `Requested by ${label}`,
    you: 'you',
    byHuman: 'Written by you',
    objectiveAddedAsk: 'I added this objective. Read it, keep its constraints, and plan hypotheses toward it.',
    objectiveFromTextAsk:
      'I started this investigation with this objective. Read it, propose and confirm any unclear completion criteria or constraints, and plan hypotheses toward it.',
    objectiveChangedAsk: 'I changed this objective. Review the nodes downstream of it against the new goal and constraints.',
    answeredTitle: "Agent's answer",
    heldTitle: 'Held until you settle',
    heldOpenTitle: 'Also asked of the agent',
    answeredBadge: 'Answered',
    answerEvidence: 'Evidence',
    evidenceWarnings: {
      none: 'No evidence nodes. Check the answer before settling it.',
      self: 'The only evidence is this node itself.',
      stale: 'Some evidence is stale or retracted.',
      old: 'No evidence was added or updated after the question.',
    },
    settleSectionTitle: 'Answers to settle',
    settle: 'Settle',
    sendBack: 'Send back',
    sendBackLabel: 'What does the answer lack?',
    sendBackPlaceholder: 'e.g. This has not been checked in production yet',
    sendBackSubmit: 'Send back',
    answeredHint: 'Settle if the answer is enough, or send it back.',
    questionHint: 'The agent answers with a conclusion and evidence, then you settle it.',
  },
  drafts: {
    title: 'Drafts',
    sectionTitle: 'Has drafts',
    button: (n) => (n > 0 ? `Drafts (${n} not sent)` : 'Drafts'),
    hint: 'Memos, requests and answers are kept here until you send them. Sending delivers them to the agent together.',
    sendAll: (n) => `Send all ${n}`,
    notifyAfterSend: 'Notify agent',
    discard: 'Discard',
    discardedAnswer: (nodeId) => `Draft answer for ${nodeId} discarded`,
    discardedRequest: (nodeId) => `Draft request on ${nodeId} discarded`,
    discardedMemo: (excerpt) => `Draft memo discarded: “${excerpt}”`,
    undoStale: 'Cannot undo: something newer is already there',
    undo: 'Undo',
    memo: 'Memo',
    pill: (n) => `${n}`,
  },
  crossRef: {
    open: (title, nodeId) => (nodeId ? `Open ${nodeId} in “${title}”` : `Open “${title}”`),
    archived: 'Archived investigation',
    openHint: 'Click to open investigation and jump',
  },
  awaitingHuman: {
    badge: 'Waiting on you',
    sectionTitle: 'Waiting on you',
    bannerTitle: 'Waiting on you',
    count: (n) => `Unanswered questions: ${n}`,
    newAsks: (n) => `New questions since you marked as seen: ${n}`,
    replacedAsks: (n) => `Questions replaced since you marked as seen: ${n}`,
    archivedAsksTitle: 'Waiting on you · Archived',
    asksCollapse: 'Collapse',
    asksExpand: 'Expand',
    requestedBy: (who) => `Asked by ${who}`,
    answeredBadge: 'Waiting on agent',
    agentTurnFor: (elapsed) => `Waiting on agent (${elapsed})`,
    waitingOn: (target) => `Waiting on ${target}`,
    waiting: 'Waiting',
    stalledFor: (elapsed) => `Stalled (${elapsed})`,
    stalledSectionTitle: 'Stalled',
    nextStepFor: (elapsed) => `Needs next step: Agent is idle while the investigation is still open (${elapsed})`,
    nextStepSectionTitle: 'Needs next step',
    answeredBannerTitle: 'Waiting on agent',
    answeredSectionTitle: 'Waiting on agent',
    reviewSectionTitle: 'Ready for review',
    answerLabel: 'Your answer',
    recommended: 'Recommended',
    answerPlaceholder: 'Answer or note in Markdown',
    pickAny: 'Pick any that apply',
    noOption: 'Reply in text',
    respond: 'Answer',
    decline: 'Decline',
    outcome: { respond: 'Answered', decline: 'Declined' },
    respondedBy: (who) => `by ${who}`,
    answeredHint: 'The agent picks this up from the graph and clears it once handled.',
    clear: 'Clear request',
    draftTitle: 'Unsent answer',
    draftHint: 'Send here, or send all from Drafts in the header.',
    draftBadge: 'Answer draft',
    discard: 'Discard draft',
    dismiss: 'Close silently',
    dismissHint: 'Close without telling the agent',
    saveDraft: 'Save draft',
    saveDraftHint: 'Save without notifying the agent',
    submitHint: '⌘↵ Answer · ⇧⌘↵ Save draft',
    editDraft: 'Edit',
    sendDraft: 'Send',
    editingDraft: 'Editing draft',
    cancelEdit: 'Cancel',
    sentNotTold: 'Answer sent. Log in on this page to notify the agent.',
    addToDraft: 'Add to draft',
    addToDraftHint: 'All answers are sent together when you answer the last question',
    remainingHint: (n) => `⌘↵ Add to draft · ${n} more to send all`,
  },
  requestHistory: {
    title: 'Past requests',
    turn: { human: 'Asked of you', agent: 'Asked of the agent' },
    replaced: 'Replaced',
    unanswered: 'No answer',
    dismissed: 'Closed silently',
    dismissedHint: 'You closed this without telling the agent',
    restore: 'Restore',
    restoreHint: 'Reopen this question as originally asked',
    ended: (time) => `Closed ${time}`,
    result: 'Result in',
    noResult: 'Closed with no result recorded',
  },
  prGate: {
    passed: 'PR gate passed',
    stopped: 'PR gate blocked',
    checks: 'Reported checks',
    notApplicable: 'n/a',
    notApplicableHint: 'Not applicable',
    missing: 'Missing',
    miss: 'Missed by the gate',
    flag: 'Flag a miss',
    flagHint: 'Log what slipped past the checks. Asks the agent to fix it and propose a new check.',
    flagPlaceholder: 'What did the checks miss?',
    cancel: 'Cancel',
  },
  proxyAnswer: {
    label: (who) => `Answered for you by ${who}`,
    basis: 'Based on',
    keep: 'Keep',
    keepHint: 'Mark as seen and leave as is',
    kept: 'You kept this answer',
    overturn: 'Overturn',
    overturnHint: 'Replace with your own answer and notify the agent',
    overturned: (answer) => `Replaced proxy answer: ${answer}`,
  },
};

const ja: Messages = {
  documentTitle: 'Verigraph · 仮説 DAG',
  header: {
    brandSub: '仮説 DAG',
    languageGroup: '表示言語',
    switchToLight: 'ライトテーマに切り替え',
    switchToDark: 'ダークテーマに切り替え',
    inbox: 'インボックス',
    inboxWithCount: (n) => `インボックス (要対応 ${n} 件)`,
    inboxScope: '全プロジェクト',
    inboxEmpty: 'インボックスは空です',
  },
  journeys: {
    title: 'CUJ',
    note: 'CUJ は、利用者が達成できなければならないことです。重要な順に並べます。あなたとエージェントの両方が更新し、プロダクトの変更はこの一覧に照らして評価します。',
    use: (reads, agentWrites, humanWrites, investigations, inspections) =>
      `この期間: エージェント参照 ${reads}\u00a0回・編集はエージェント ${agentWrites}\u00a0回 / あなた ${humanWrites}\u00a0回・検査に含めた回数 ${inspections}\u00a0回。言及のある調査は全期間で ${investigations}\u00a0件です。`,
    metricsLabel: '計測に使う指標',
    notMeasured: 'まだ測っていません',
    unknownMetric: (name) => `不明な指標「${name}」`,
    metricUse: (uses, opportunities) => (opportunities === 0 ? '機会はまだありません' : `機会 ${opportunities.toLocaleString()} 回のうち ${uses.toLocaleString()} 回で使用`),
    untied: (names) => `どの CUJ にも紐づいていない指標: ${names.join('、')}`,
    empty: 'まだ登録されていません。最初の 1 件を追加してください。',
    loadFailed: 'CUJ を読み込めませんでした。',
    saveFailed: '保存できませんでした。もう一度お試しください。',
    add: 'CUJ を追加',
    edit: '編集',
    up: '上へ',
    down: '下へ',
    archive: 'アーカイブ',
    restore: 'アーカイブ解除',
    archived: 'アーカイブ済み',
    noBody: '手順はまだ書かれていません。',
    updated: (by, when) => `最終更新: ${by}・${when}`,
    byYou: 'あなた',
    newHeading: '新しい CUJ',
    editHeading: (id) => `${id} を編集`,
    titleLabel: 'タイトル',
    titlePlaceholder: '利用者が達成すること',
    bodyLabel: '詳細 (Markdown)',
    bodyPlaceholder: '誰がどんなときに、番号つきの手順、成功の条件',
    save: '保存',
    cancel: 'キャンセル',
  },
  kpis: {
    open: '取りまとめ役の指標',
    close: '閉じる',
    title: '取りまとめ役の指標',
    period: '期間',
    days: (n) => `${n} 日`,
    all: '全期間',
    error: '指標を読み込めませんでした。',
    adoption: '案の採用率',
    adoptionPending: '案の提示を始めると計測されます',
    answerTime: '人の回答時間',
    answerTimeNote: (p90) => `中央値・90% は ${p90}以内`,
    noAnswers: 'まだ回答がありません',
    minutes: (n) => `${n} 分`,
    hours: (n) => `${n} 時間`,
    answered: '人が回答した質問',
    perDay: (n) => `${n} 件/日`,
    answeredNote: (total, days) => `${days} 日間で計 ${total} 件`,
    sinceChecked: '変更の確認率',
    sinceCheckedNote: (viewed, updated, lists, reviews) => `確認済みにする前に、変更された ${updated} 件のうち ${viewed} 件を開きました。確認 ${reviews} 回のうち ${lists} 回は変更の一覧を開きました。`,
    noSinceReviews: '確認済みにした変更はまだありません',
    uiCompare: 'ノード履歴レイアウトの比較',
    uiVariants: { 'node-history': 'ノード詳細内の履歴', 'events-split': 'ノード詳細下のイベント一覧', 'new-investigation': '概要からの新規調査', 'event-cause': '依頼の行から開いたノード', 'event-diff': '差分の行から開いたノード', 'event-milestones': '節目表示で開いたノード', 'event-oldest': '古い順で開いたノード', 'row-moved': '開いている調査の行の移動', 'markdown-export': 'Markdown 出力', 'writer-cost': 'エージェントの費用から開いた調査', 'answer-focus': '回答から開いた根拠', 'canvas-memo': 'キャンバスから書いたメモ', 'node-memo': 'ノードのメニューから書いたメモ', 'memo-mention': 'メモで @ から選んだノード', 'markdown-reply': 'Markdown から貼り付けた返答', 'markdown-diff': 'Markdown の差分コピー', 'inbox-row': '待ちの一覧から開いた調査', 'draft-bar': 'サイドパネルから送った下書き', 'row-pin': '行のボタンからのピン留め', 'sidebar-filter': '絞り込みから開いた調査', 'label-filter': 'ラベルで探して開いた調査', 'status-filter': '状態で絞り込んで開いた調査', 'header-new-investigation': 'サイドバー上部からの新規調査', 'kpi-section': '開いた KPI の節', 'kpi-delta': '前の期間との差を読んだ割合', 'kpi-note': 'タイルの補足の全文を読んだ割合' },
    uiUseNote: (_uses, opens) => `行クリック · 表示 ${opens.toLocaleString()} 回`,
    uiNotShown: 'まだ表示されていません',
    newInvestigationNote: (opened) => `作成 · フォーム表示 ${opened.toLocaleString()} 回`,
    eventCauseNote: 'イベント一覧で依頼・回答・待機の行をクリックした回数',
    answerFocusNote: (picked) => `回答から根拠を開いた回数。決着待ちの一覧で回答を選んだ回数は ${picked}`,
    memoFormNote: (opened) => `送信か下書きにした · フォームを開いた ${opened.toLocaleString()} 回`,
    mentionNote: (shown) => `選ばれた · 候補を出した ${shown.toLocaleString()} 回`,
    draftBarNote: (sent) => `全体の送信 ${sent.toLocaleString()} 回のうち`,
    kpiSectionNote: (opens, bySection) => `このパネルを開いた ${opens.toLocaleString()} 回のうち${bySection ? `。${bySection}` : ''}`,
    delta: (points, days, good) => `${good ? '改善' : '悪化'}: 前の ${days} 日間より ${points > 0 ? '+' : ''}${points} ポイント`,
    kpiDeltaNote: (used, opens) => `差が出ていた ${opens.toLocaleString()} 回のうち、差を指したのは ${used.toLocaleString()} 回`,
    kpiNoteNote: (used, opens) => `ヘルプのアイコンが出ていた ${opens.toLocaleString()} 回のうち、アイコンを指したのは ${used.toLocaleString()} 回`,
    sections: { people: 'あなたの回答', agents: 'エージェントの作業', features: '機能の利用', cost: '費用と通信', watch: '監視' },
    asksEndedUnseen: '確認前に終了した質問',
    asksEndedUnseenNote: (unseen, ended, marks) => `終了した ${ended.toLocaleString()} 件中 ${unseen.toLocaleString()} 件、確認済みにしたのは ${marks.toLocaleString()} 回`,
    noAskMarks: 'まだ確認済みにしていません',
    proxyAnswers: '代行の回答',
    nextStepAsks: '次の一手の問い合わせ',
    nextStepAsksNote: (repeated) => `次の一手を残して止まったエージェントに、ユーザーが決めることを尋ねた回数。そのうち間にターンがなく同じ相手に繰り返したのは ${repeated} 回`,
    noNextStepAsks: 'まだどのエージェントにも次の一手を尋ねていない',
    kpiWatch: 'KPI の監視',
    kpiWatchNote: (latest) => (latest ? `変化を見つけた回と全実行の回数。直近は ${latest}` : '変化を見つけた回と全実行の回数。まだ変化はない'),
    kpiWatchMemos: (acted, memos) => `。エージェントがノードにしたメモは ${acted}/${memos}`,
    kpiWatchOpened: (opened, launched, settled, tokens) => `。作った調査は ${opened} 件で、エージェントを起動したのは ${launched} 件、決着したのは ${settled} 件${tokens ? `。消費は ${tokens} トークン` : ''}`,
    noKpiWatch: 'まだ実行していない。12 時間ごとに、前日をその前の 1 週間と比べる',
    proxyAnswersNote: (overturned, unreviewed) => `覆したのは ${overturned.toLocaleString()} 件、未確認は ${unreviewed.toLocaleString()} 件`,
    noProxyAnswers: '代行の回答はまだありません',
    requestResults: '結果つきで完了した依頼',
    requestResultsNote: (recorded, closed) => `エージェントが完了させた依頼 ${closed.toLocaleString()} 件のうち、結果が残ったのは ${recorded.toLocaleString()} 件`,
    noRequestResults: 'エージェントが完了させた依頼はまだありません',
    releasedEmpty: '何も書かずに閉じた保留の依頼',
    releasedEmptyNote: (empty, released) => `質問の決着や取り下げのあとに送り、エージェントが閉じた依頼 ${released.toLocaleString()} 件のうち、何も書かずに閉じたのは ${empty.toLocaleString()} 件`,
    noReleased: '保留から送った依頼はまだありません',
    questionsSettled: '決着させた回答',
    questionsSettledNote: (settled, sentBack, waiting, settleTime) =>
      `決着 ${settled.toLocaleString()} 件、差し戻し ${sentBack.toLocaleString()} 件 · あなたの確認待ち ${waiting.toLocaleString()} 件${settleTime ? ` · 回答から決着まで中央値 ${settleTime}` : ''}`,
    questionsFreshEvidence: '新しい根拠つきの回答',
    questionsFreshEvidenceNote: (fresh, answered) =>
      `回答 ${answered.toLocaleString()} 件のうち、質問の後に作られたノードを根拠に挙げたのは ${fresh.toLocaleString()} 件`,
    questionsWithWrite: '書き込みと同時の回答',
    questionsWithWriteNote: (withWrite, answered) =>
      `回答 ${answered.toLocaleString()} 件のうち、根拠を書くのと同じ呼び出しで送られたのは ${withWrite.toLocaleString()} 件`,
    questionsOverwritten: 'ほかの依頼で消えた質問',
    questionsOverwrittenNote: 'あなたが決着させる前に、アプリやエージェントの依頼で置き換えられた質問の件数',
    questionsReasked: '決着後に質問し直した回答',
    questionsReaskedNote: (reasked, settled) => `決着させた回答 ${settled.toLocaleString()} 件のうち、その後で同じノードに質問し直したのは ${reasked.toLocaleString()} 件`,
    questionsOldestWaiting: '最も長く確認を待っている回答',
    questionsOldestWaitingNote: (waiting) => `エージェントが答えてからの時間 · 決着か差し戻しを待つ回答 ${waiting.toLocaleString()} 件`,
    noQuestionsWaiting: 'あなたの確認を待っている回答はありません',
    noQuestionsSettled: '決着させた回答はまだありません',
    graphReplySize: 'グラフを読んだときの応答サイズ',
    graphReplySizeNote: (reads, largest) => `get_graph の応答 ${reads.toLocaleString()} 件の中央値 · 最大 ${largest}`,
    noGraphReads: 'グラフを読んだ記録はまだありません',
    graphChangeReads: 'グラフの差分だけを返した回数',
    graphChangeReadsNote: (changes, full, fullAfterSince) =>
      `中央値 ${changes} · ほかの読み取りは ${full} · 全体を返し直したのは ${fullAfterSince.toLocaleString()} 回`,
    presetsInGraphReads: 'MCP でプリセットを渡した回数',
    presetsInGraphReadsNote: (fromHook) => `open_investigation と get_graph の応答に載せた回数 · セッション開始フックで渡し済みのため省いたのは ${fromHook.toLocaleString()} 回`,
    workspaceTraffic: 'プロジェクトと調査の一覧の送信量',
    workspaceTrafficNote: (connected, total, patched) => `接続 1 時間あたりの送信量 · 全プロジェクト合計 ${connected}の接続で ${total} · 接続時間の ${patched}% は差分で受信`,
    noWorkspaceTraffic: '一覧の送信はまだ記録されていません · 接続を閉じたときと 1 時間ごとに記録します',
    graphTraffic: 'グラフの送信量',
    httpCompression: 'HTTP 応答の圧縮率',
    httpCompressionNote: (sent, raw, notModified) => `元のサイズに対する送信量の割合 · 全プロジェクト合計 · UI のファイルと JSON ${raw} を ${sent} に圧縮して送信 · UI の要求 ${notModified} 件はブラウザのキャッシュで済んだ`,
    noHttpTraffic: 'HTTP 応答はまだ記録されていません · 1 時間ごととサーバーの停止時に記録します',
    graphTrafficNote: (connected, total) => `接続 1 時間あたりの送信量 · ${connected}の接続で ${total} · 直前 7 日間の平均の 2 倍を超えた日は KPI の監視が記録します`,
    noGraphTraffic: 'グラフの送信はまだ記録されていません · 接続を閉じたときと 1 時間ごとに記録します',
    callsPerRequest: '依頼 1 件あたりのツール呼び出し',
    callsPerRequestNote: (requests) => `依頼を送ってからエージェントが答えるか片付けるまでのグラフのツール呼び出し回数の中央値 · 依頼 ${requests.toLocaleString()} 件`,
    noRequestCalls: 'エージェントが答えたか片付けた依頼はまだありません',
    noQuestions: 'エージェントが答えた質問はまだありません',
    multiPick: '複数を選んだ回答',
    leftovers: '残ったプロセスが終わるまでの分数',
    processesLinked: '調査に結び付いたエージェントのメモリ',
    processesLinkedNote: (reads) => `${reads.toLocaleString()} 回の読み取りの合計。画面を開いている間、15 分ごとに記録します`,
    leftoversNote: (appeared, gone, seen) => `検出 ${appeared.toLocaleString()} 件、終了 ${gone ? `${gone.toLocaleString()} 件` : 'まだなし'}、一覧表示 ${seen.toLocaleString()} 回`,
    multiPickNote: (several, answered) => `複数選択の質問で選択肢を選んだ回答 ${answered.toLocaleString()} 件のうち、複数を選んだのは ${several.toLocaleString()} 件`,
    noMultiPick: '複数選択の質問で選択肢を選んだ回答はまだありません',
    singlePickTextOnly: '単一選択の質問へのテキストだけの回答',
    singlePickTextOnlyNote: (textOnly, answered) => `単一選択の質問への回答 ${answered.toLocaleString()} 件のうち、選択肢を選ばなかったのは ${textOnly.toLocaleString()} 件`,
    noSinglePick: '単一選択の質問への回答はまだありません',
    prGate: 'PR の関門の通過',
    prGateNote: (blocked, missed) => `止まったのは ${blocked.toLocaleString()} 件、見落としが付いたのは ${missed.toLocaleString()} 件`,
    noPrGate: 'PR の関門はまだ動いていません',
    structureDiff: '構造の比較図の実行',
    structureDiffNote: (drawn, pasted, off, medianMs) =>
      `図を出したのは ${drawn.toLocaleString()} 回で、そのうち evidence に貼られたのは ${pasted.toLocaleString()} 回。無効のため止まったのは ${off.toLocaleString()} 回${medianMs === null ? '' : `。図を出すまでの時間の中央値は ${(medianMs / 1000).toFixed(1)} 秒`}`,
    noStructureDiff: '構造の比較図はまだ実行されていません',
    invariants: 'グラフ整合チェック',
    invariantsNote: (warned, blocked, overridden, medianMs) =>
      `警告 ${warned.toLocaleString()} 件、ブロック ${blocked.toLocaleString()} 件、例外許可 ${overridden.toLocaleString()} 件${medianMs !== null ? `・中央値 ${medianMs.toFixed(1)} ms` : ''}`,
    noInvariants: '整合チェックはまだ動いていません',
    invariantsRetracted: (n) => `取り下げた証拠 ${n.toLocaleString()} 件`,
    invariantSelfCorrection: '整合違反の自己修正率',
    invariantSelfCorrectionNote: (resolved, triggered, oneTurn, medianWrites) =>
      `${resolved.toLocaleString()}/${triggered.toLocaleString()} 件解消・1 回の書き込みで解消 ${oneTurn.toLocaleString()} 件${medianWrites !== null ? `・解消までの中央値 ${medianWrites} 回` : ''}`,
    noInvariantSelfCorrection: '解消対象となる違反はまだありません',
    invariantByCode: 'ルール別の検出回数',
    invariantRule: 'ルール',
    invariantTriggers: '検出回数',
    decisionAudit: '判断監査のトークン',
    decisionAuditNote: (cost, judged, doubtful, violation) =>
      `${cost}・判定済み ${judged.toLocaleString()} 件・疑わしい ${doubtful.toLocaleString()} 件・違反 ${violation.toLocaleString()} 件`,
    noDecisionAudit: '判断監査の記録はまだありません',
    launches: 'エージェントで開始',
    oneClick: '1 クリックで起動',
    oneClickNote: (started, created, quickTasks, blocked) => `フォームで作成した ${created} 件のうち ${started} 件・起動時の確認で止まった ${blocked} 件・クイックタスクから起動 ${quickTasks} 件`,
    noCreates: 'フォームで作成した調査はまだありません',
    launchFailed: '起動に失敗',
    launchFailedNote: (reasons, recovered) => `${reasons}・後でメニューから起動 ${recovered} 件`,
    noLaunches: '「エージェントで開始」はまだ使われていません',
    noFailures: '失敗なし',
    launchReasons: { 'no-dir': 'リポジトリパス未設定', 'no-target': 'サーバーなし', 'local-only': 'ローカルのみ', login: '要ログイン', failed: 'エラー' },
    customOptions: '起動オプションを変更',
    customOptionsNote: (custom, started) => `起動した ${started} 件のうち ${custom} 件`,
    noStarts: 'フォームから起動したエージェントはまだありません',
    eventDiffNote: 'イベント一覧で差分のある更新・状態変更の行をクリックした回数',
    eventViewNote: (opened) => `イベント行クリック · オン ${opened.toLocaleString()} 回`,
    rowMovedNote: (opened) => `サイドバーで並び順・状態の変更なし · 調査表示 ${opened.toLocaleString()} 回`,
    markdownExportNote: (opened) => `コピー・保存 · メニュー表示 ${opened.toLocaleString()} 回`,
    markdownReplyNote: (checked) => `反映 · 確認 ${checked.toLocaleString()} 回`,
    markdownDiffNote: (copies, percent) => `差分を選べたコピー ${copies.toLocaleString()} 回${percent === null ? '' : ` · 差分の長さは全文の ${percent}%`}`,
    inboxRowNote: (opened) => `サイドバーとインボックスから開いた ${opened.toLocaleString()} 回のうち`,
    rowPinNote: (pinned) => `ピン留めした ${pinned.toLocaleString()} 回のうち`,
    sidebarFilterNote: (filtered) => `${filtered.toLocaleString()} 回の絞り込みに対して`,
    labelFilterNote: (clicked) => `ラベルを押した回数 ${clicked.toLocaleString()}`,
    statusFilterNote: (picked) => `状態の絞り込みを始めた回数 ${picked.toLocaleString()}`,
    featureFeedback: '機能への評価',
    featureFeedbackNote: '「役に立った」「役に立たなかった」を押した回数を機能ごとに集計',
    noFeatureFeedback: '評価はまだありません',
    feedbackFeature: '機能',
    feedbackGood: '役に立った',
    feedbackBad: '役に立たなかった',
    feedbackSinceRate: (pressed, lists) => `変更の一覧: 一覧を開いて確認した ${lists.toLocaleString()} 回に対し、ボタンを押したのは ${pressed.toLocaleString()} 回`,
    feedbackNotes: '「役に立たなかった」のあとに書かれた一言',
    inspections: '検査時期に達した項目',
    tokenHealth: 'Claude Code のコンテキストとトークン',
    tokenHealthNote:
      'リクエストのたびに会話全体を読み直すため、総トークン数はほぼリクエスト数とコンテキスト量の掛け算になります。「Claude Code 利用枠」をヘッダーに表示している間、サーバー稼働マシンのセッション記録から全プロジェクト分を集計します。',
    weekPace: (used, elapsed, projected) => `週間利用枠: 期間の ${elapsed}% が経過し、${used}% を使用済み。このペースだとリセット時点で ${projected}% の見込みです。`,
    noTokenHealth: '直近 7 日間に Claude Code のリクエストはありません。',
    tokenPeriods: { day: '直近 24 時間', week: '直近 7 日間' },
    tokenModel: 'モデル',
    tokenCalls: 'リクエスト数',
    tokenContext: '平均コンテキスト',
    tokenLarge: '200K 超',
    tokenSessions: '直近 24 時間に消費の多いセッション',
    tokenPlace: 'セッション',
    tokenShare: '割合',
    tokenLast: '最後のリクエスト',
    tokenLargeSession: '平均コンテキストが 200K 超',
    tokenHeavyShare: (percent) => `平均コンテキストが 200K を超えるセッションが、直近 24 時間のトークンの ${percent}% を使いました。圧縮するか新しく始め直すと減らせます。`,
    tokenTotal: '総トークン',
    inspectionsNote: (runs) => `この期間に ${runs} 回集計しました。集計するのは操作があった時間だけです。時期が来た項目を検査し、修正か削除が必要そうなときに判断を尋ねます。`,
    noInspections: 'この期間に検査時期に達した項目はありません。',
    inspectionsSummary: (inspected, opened, acted, tokens) => `検査 ${inspected} 回・判断依頼 ${opened} 件・うち修正/削除へ ${acted} 件・${tokens} トークン`,
    inspectionMetric: '指標',
    inspectionReason: '理由',
    inspectionCounts: '使用 / 機会',
    inspectMetrics: { 'since-review': '変更の確認', 'draft-match': '案の一致', 'new-investigation': '概要からの新規調査', 'markdown-export': 'Markdown 出力', 'answer-day': '1 日以内に答えた質問', 'request-result': '結果つきで完了した依頼' },
    inspectReasons: {
      'due-count': '設定した機会数に達しました',
      'due-date': '設定した期日に達しました',
      unused: '機会はありましたが未使用です',
      declined: '前の期間より使用頻度が下がっています',
    },
    tokens: 'トークン消費量',
    tokensNote: (cost, draftPercent, modelPercent, auditPercent, draftMax) =>
      `${cost}・うち案の作成 ${draftPercent}% で 1 回の最大は ${draftMax}、モデル選択 ${modelPercent}%、判断監査 ${auditPercent}%`,
    writerCost: '調査を書くエージェントの費用',
    writerCostNote: (tokens, sessions, foundPercent, unpriced) =>
      `定価での見積もり・${tokens} トークン・${sessions} セッション・書き込みの ${foundPercent}% でセッション記録を確認${unpriced ? `・料金不明 ${unpriced} トークン` : ''}`,
    noWriterCost: '「Claude Code 利用枠」をヘッダーに表示している間に見積もります。',
    writerCostByInvestigation: '調査ごとのエージェントの費用',
    writerCostInvestigation: '調査',
    writerCostAmount: '費用',
    writerCostShare: '割合',
    writerCostOthers: (count) => `ほかの調査 ${count.toLocaleString()} 件`,
    writerCostUnpriced: '料金不明のトークンを含むため、実際の費用はこれより高くなります',
    costRate: (rate) => `1 ドル ${rate} 円で USD から換算`,
    writerCostListUse: (opened, shown) => `この一覧から開いた回数 ${opened.toLocaleString()}・一覧の表示回数 ${shown.toLocaleString()}`,
    byKind: '質問の種類別の一致数',
    byKindLegend: '人の回答と一致した件数です。緑のチェックは、常に先頭の選択肢を選んだ場合を上回った種類です。',
    noKinds: '先頭の選択肢と比較できる案はまだありません。',
    kind: '種類',
    compared: '対象件数',
    draftMatched: '案が一致',
    firstMatched: '先頭が一致',
    ahead: '先頭の選択肢より多く一致しています',
    notAhead: '先頭の選択肢を上回っていません',
    kinds: { merge: 'マージ判断', pr: 'PR 作成', choice: '方針・案の選択', other: 'その他' },
  },
  disk: {
    level: {
      ok: (free) => (free === undefined ? 'ディスクの空き容量を読めませんでした' : `ディスクの空きは ${free} です`),
      warning: (free) => `ディスクの空きが少なくなっています。残りは ${free} です`,
      critical: (free) => `ディスクがほぼ満杯です。残りは ${free} で、まもなく書き込みに失敗します`,
    },
    lostWrites: (count) => `サーバーの起動後、ログを ${count} 行書き込めませんでした`,
  },
  usage: {
    title: 'Claude Code 利用枠',
    fiveHour: '5h',
    sevenDay: '7d',
    duration: (hours, minutes) => (hours >= 24 ? `${Math.floor(hours / 24)} 日 ${hours % 24} 時間` : hours > 0 ? `${hours} 時間 ${minutes} 分` : `${minutes} 分`),
    remaining: (time) => `リセットまで ${time}`,
    resetsAt: (clock, remaining) => `${clock} にリセット${remaining ? ` · あと ${remaining}` : ''}`,
    fullAt: (clock) => `今のペースだと ${clock} に上限に達します`,
    lasts: '今のペースならリセットまで持ちます',
    reached: '上限に達しています',
    reset: 'リセット済み',
    measured: (ago) => `更新: ${ago}`,
  },
  network: {
    untrusted: 'このネットワークは未許可のため、別のマシンからは接続できません。',
    unidentified: '現在のネットワークを特定できないため、別のマシンからは接続できません。',
    nameLabel: 'ネットワーク名',
    namePlaceholder: 'ネットワーク名 (例: 自宅)',
    trust: 'このネットワークを許可',
    trustFailed: 'ネットワークを許可できませんでした',
    title: '許可ネットワーク',
    stateTrusted: '別のマシンから接続できます',
    stateUntrusted: '別のマシンからは接続できません',
    none: 'まだありません',
    current: '現在',
    remove: (name) => `「${name}」の許可を解除`,
    archivedTitle: '許可を解除したネットワーク',
    restore: (name) => `「${name}」を再び許可`,
    deletePermanently: (name) => `「${name}」を完全に削除`,
    confirmDelete: (name) => `「${name}」を完全に削除しますか？元には戻せません。`,
    cancel: 'キャンセル',
    confirm: '完全に削除',
  },
  search: {
    open: '調査を検索 (⌘K / Ctrl+K)',
    title: '調査を検索',
    placeholder: 'タイトル、ノード、メモを検索',
    hint: '全プロジェクトを検索します。スペースで区切るとすべての語に一致します。"connection pool" のように引用符で囲むとフレーズ検索になります。',
    noResults: '見つかりませんでした',
    moreHits: (n) => `ほか ${n} 件`,
    investigationTitle: '調査タイトル',
    memo: 'メモ',
    close: '閉じる',
    keyMove: '選択',
    keyOpen: '開く',
    resultCount: (n) => (n === 0 ? '該当する調査はありません' : `調査が ${n} 件見つかりました`),
    modes: '検索モード',
    fuzzy: 'あいまい',
    regex: '正規表現',
    fuzzyTitle: 'あいまい検索 (Alt+F)',
    regexTitle: '正規表現で検索 (Alt+R)',
    fuzzyHint: '全プロジェクトを検索します。5〜8 文字の語は 1 文字、9 文字以上の語は 2 文字までの入力ミスを許容します。',
    regexHint: '全プロジェクトを検索します。入力全体を 1 つの正規表現として扱い、大文字・小文字を区別しません。例: HTTP 50[23]',
    invalidPattern: (reason) => `正規表現が正しくありません: ${reason}`,
    patternTimeout: '正規表現の検索が 1 秒でタイムアウトしました。パターンを単純にしてください。',
  },
  kind: { objective: '目的', symptom: '事象', hypothesis: '仮説', evidence: '証拠', conclusion: '結論', next_action: 'ネクストアクション' },
  riskLabel: 'リスク',
  submitHint: '⌘/Ctrl + Enter',
  kindPlural: { objective: '目的', symptom: '事象', hypothesis: '仮説', evidence: '証拠', conclusion: '結論', next_action: 'ネクストアクション' },
  status: {
    pending: '未検証',
    investigating: '検証中',
    validated: '立証済み',
    invalidated: '棄却',
    inconclusive: '判断保留',
  },
  actionStatus: {
    pending: '未実施',
    in_progress: '実施中',
    finished: '実施済み',
    obsolete: '不要',
  },
  severity: { low: '低', medium: '中', high: '高', critical: '重大' },
  relation: { suggests: '示唆', derives: '派生', supports: '支持', refutes: '反証', concludes: '結論づけ', proposes: '提案' },
  relationConcludesRuledOut: '棄却により結論',
  relationConcludesRuledOutWithLabel: (label) => `棄却確認 · ${label}`,
  relationConcludesInconclusive: '保留のまま結論',
  relationConcludesInconclusiveWithLabel: (label) => `判断保留 · ${label}`,
  phase: {
    triage: 'トリアージ',
    hypotheses: '仮説立案',
    evidence: '証拠収集',
    convergence: '仮説の収束',
    resolution: '特定完了',
  },
  phaseLabel: (letter, name) => `Phase ${letter}: ${name}`,
  evidence: {
    supports: '支持',
    refutes: '反証',
    supportingCount: (n) => `支持 ${n}`,
    refutingCount: (n) => `反証 ${n}`,
    evidenceCounts: (supports, refutes) => `支持 ${supports} · 反証 ${refutes}`,
    noEvidence: '証拠なし',
    sharedHyps: (n) => `${n} 仮説`,
    sharedHypsTitle: (n) => `${n} 件の仮説で共有されている証拠`,
    attachedList: '紐づく証拠',
    selectEvidence: (id) => `証拠 ${id} の詳細を表示`,
    retracted: '取り下げ済み',
    retractedTitle: (reason) => (reason ? `取り下げ済み: ${reason}` : '取り下げ済み'),
    retractedNoReason: '理由は書かれていません。支持にも反証にも数えません。',
  },
  workspace: {
    loading: 'ワークスペースを読み込み中…',
    unavailable: 'ワークスペースに接続できません',
    projects: 'プロジェクト',
    investigations: '調査',
    newProject: '新規プロジェクト',
    newInvestigation: '新規調査',
    projectNamePlaceholder: 'プロジェクト名',
    investigationTitlePlaceholder: '調べたいことや作りたいこと。1 行目がタイトルになります',
    startInvestigation: '調査を開始',
    startWithAgent: 'エージェントで開始',
    createOnly: '作成のみ',
    agentSettings: '起動オプション',
    create: '作成',
    cancel: 'キャンセル',
    moreActions: (title) => `「${title}」の操作`,
    pinnedSection: 'ピン留め',
    filterInvestigations: '題やラベルで絞り込む',
    noFilterMatch: '一致する調査はありません',
    statusFilter: (shown) => (shown ? `状態で絞り込む: ${shown}` : '状態で絞り込む'),
    statusFilterAll: 'すべての状態を表示',
    quickTask: {
      placeholder: 'PR リンクを貼って開始',
      start: '起動',
      notPr: 'GitHub の PR のリンクを貼ってください。',
      noTask: (repo) => `${repo} 用の有効なタスクがありません。`,
      ambiguous: '複数タスクが一致。全リンクを貼るか重複を無効にしてください。',
      noProject: (id) => `クイックタスクのプロジェクト ${id} がありません。`,
      opened: '進行中の調査を開きました。',
      launchFailed: '調査は作りましたが、エージェントを起動できませんでした',
      launches: (count) => `起動 ${count} 回`,
    },
    pinInvestigation: 'ピン留め',
    editLabels: 'ラベル',
    labelsInput: 'カンマで区切ったラベル',
    labelsPlaceholder: '例: 認証, 再現待ち',
    filterByLabel: (label) => `ラベル「${label}」の調査を表示`,
    unpinInvestigation: 'ピン留めを外す',
    investigationCount: (n) => `${n}`,
    nodeCount: (n) => `${n} ノード`,
    noInvestigations: '調査はまだありません。',
    status: { active: '進行中', done: 'レビュー中', resolved: '解決済み', archived: 'アーカイブ' },
    changeStatus: (next) => `${next}にする`,
    archive: 'アーカイブ',
    unarchive: 'アーカイブを解除',
    bulkActions: '選択した調査の操作',
    selectedCount: (n) => `${n} 件を選択中`,
    bulkResolve: '選択した調査を解決にする',
    bulkReopen: '選択した調査を進行中に戻す',
    bulkResolveShort: '解決',
    bulkReopenShort: '再開',
    bulkClear: '選択を解除',
    archivedInvestigations: (count) => `アーカイブ済み (${count})`,
    archivedProjects: (count) => `アーカイブ済みのプロジェクト (${count})`,
    updatedWhileArchived: (relative) => `アーカイブ後に更新 ${relative}`,
    archivedUpdatedCount: (count) => `アーカイブ後に更新された調査 ${count} 件`,
    demo: 'デモ',
    newInvestigationIn: (project) => `「${project}」に調査を追加`,
    expandProject: (name) => `プロジェクト「${name}」を展開`,
    collapseProject: (name) => `プロジェクト「${name}」を折りたたむ`,
    breadcrumbOpenSidebar: (project, investigation) => `${project} / ${investigation} · クリックでサイドバーを開く`,
    breadcrumbShowInSidebar: (project, investigation) => `${project} / ${investigation} · クリックでサイドバー内の位置を表示`,
    copyIds: 'プロジェクトと調査の ID をコピー',
    copyAllIds: 'ID をコピー',
    copyInvestigationId: '調査 ID をコピー',
    copyProjectId: 'プロジェクト ID をコピー',
    copyNodeId: 'ノード ID をコピー',
    copiedAllIds: 'ID をコピーしました',
    copiedInvestigationId: (id) => `調査 ID をコピーしました (${id})`,
    copiedProjectId: (id) => `プロジェクト ID をコピーしました (${id})`,
    copiedNodeId: (id) => `ノード ID をコピーしました (${id})`,
    exportMarkdown: 'Markdown 出力',
    copyAsMarkdown: 'Markdown をコピー',
    copyMarkdownFull: '全文をコピー',
    copyMarkdownDiff: (changes) => `差分をコピー (+${changes})`,
    noMarkdownChanges: '前回のコピーから変更なし',
    copiedMarkdownDiff: (chars, fullChars) => `差分をコピーしました。全文 ${fullChars.toLocaleString()} 文字のうち ${chars.toLocaleString()} 文字です`,
    viewAsMarkdown: 'テキスト表示',
    downloadMarkdown: '.md を保存',
    selectAllMarkdown: 'すべて選択',
    closeMarkdownPreview: 'Markdown プレビューを閉じる',
    exportMarkdownDetail: '出力の詳細度',
    exportMarkdownSummary: '要約',
    exportMarkdownFull: '詳細',
    exportMarkdownSummaryHint: '検証詳細の長いログを除き、全ノードと参照リンクを簡潔にまとめます (AI チャット向け)。',
    exportMarkdownFullHint: '各ノードの検証詳細 (クエリやコードブロック) も含めて出力します。',
    exportMarkdownMermaid: 'Mermaid グラフを含める',
    exportMarkdownReply: '外部エージェント向け',
    exportMarkdownReplyHint: '末尾に依頼を書く欄を付け、貼り戻せる形で変更を返すようエージェントに頼みます。',
    pasteReply: '返答を貼り付け',
    pasteReplyHint: 'エージェントの返答を丸ごと貼り付けてください。末尾の JSON ブロックを読み取ります。',
    replyText: '返答',
    replyAgent: 'エージェント',
    replyAgentPlaceholder: '例: ChatGPT',
    checkReply: '確認',
    applyReply: '反映',
    replyProblems: '返答を取り込めませんでした。',
    copyFixRequest: '修正の依頼をコピー',
    fixRequestCopied: 'コピーしました。チャットに貼り付けてください。',
    replyChanges: (count) => `反映する変更 ${count} 件`,
    replyNoChanges: '返答に記録する変更はありません。',
    replyDuplicate: '同じ題のノードが既にあります',
    replyOperation: (index, message) => `${index} 件目の操作: ${message}`,
    replyAdd: '追加',
    replyStatusChange: (status) => `状態 → ${status}`,
    replyApplied: (count) => `${count} 件を反映しました`,
    replyFailed: 'サーバーに接続できませんでした。',
    exportMarkdownStats: (nodes, chars) => `${nodes} ノード · ${chars.toLocaleString()} 文字`,
    copiedMarkdown: (chars) => `Markdown をコピーしました (${chars.toLocaleString()} 文字)`,
    copyFallbackOpened: '直接コピーできなかったためテキストを選択しました。そのままコピーしてください。',
    copyMarkdownFromMenuFailed: 'Markdown をクリップボードにコピーできませんでした。',
    fetchMarkdownFailed: 'Markdown を取得できませんでした。もう一度お試しください。',
    downloadedMarkdown: (filename) => `${filename} を保存しました`,
    nodeMenu: (id) => `${id} の操作`,
    sortLabel: '並び替え',
    viewOptions: '表示の設定',
    sortOrder: { updated: '更新順', name: '名前順', created: '作成順' },
    groupByProject: 'プロジェクトごとにまとめる',
    lastDagUpdate: (relative) => `DAG 最終更新 ${relative}`,
  },
  rename: {
    node: 'タイトルを編集',
    project: 'プロジェクト名を変更',
    investigation: '名前を変更',
    nodeInput: 'ノードのタイトル',
    projectInput: 'プロジェクト名',
    investigationInput: '調査名',
    save: '保存',
    cancel: 'キャンセル',
    hint: 'ダブルクリックで名前を変更',
    failed: '名前を保存できませんでした。もう一度お試しください。',
  },
  layout: {
    compactTabs: '表示',
    compactProjects: 'プロジェクト',
    compactOverview: '概要',
    compactGraph: 'グラフ',
    openLeftSidebar: 'サイドバーを開く',
    closeLeftSidebar: 'サイドバーを閉じる',
    openRightPanel: '詳細パネルを開く',
    closeRightPanel: '詳細パネルを閉じる',
    resizeLeftSidebar: 'サイドバー幅をドラッグで調整 (ダブルクリックで初期幅)',
    resizeRightPanel: 'パネルの幅をドラッグで調整 (ダブルクリックで初期幅)',
    resizeDetailsColumns: '列の幅をドラッグで調整 (ダブルクリックで初期幅)',
    resizeOverviewSplit: '概要ペインの幅をドラッグで調整 (ダブルクリックで初期幅)',
    resizePanelHeight: 'パネルの高さをドラッグで調整 (ダブルクリックで初期の高さ)',
    panelDock: 'パネルの位置',
    viewOptions: '表示の設定',
    viewMenu: { layout: 'レイアウト', show: '表示', position: '位置', layouts: { single: '1 列', split: '2 列', tabs: 'タブ' }, overview: '概要', events: 'イベント', dock: { right: '右', bottom: '下', top: '上', float: 'フローティング' }, window: '別ウィンドウ' },
    popOut: '別ウィンドウで開く',
    popIn: '元のウィンドウに戻す',
    dock: { right: '右にドッキング', bottom: '下にドッキング', top: '上にドッキング', float: 'フローティング表示' },
    overviewSplit: '概要とノード詳細を並べて表示',
    overviewSplitTooNarrow: '概要との並置表示はパネルの幅を広げるか上下ドッキングで使えます',
    eventsSplit: 'ノード詳細の下にイベントを表示',
    eventsSplitHide: '下のイベント表示を閉じる',
    eventsSplitTooShort: 'ノード詳細の下へのイベント表示は、パネルを右か浮動にすると使えます',
    detailsLayout: '表示レイアウト',
    detailsLayouts: { single: '1 列表示', split: '2 列表示', tabs: 'タブ表示' },
    detailsLayoutTooNarrow: '2 列表示はパネルの幅を広げると使えます',
    detailsTabs: 'ノードの内容のタブ',
    detailsTab: { overview: '概要', verification: '検証' },
    moveFloatingPanel: 'パネルをドラッグで移動',
    pinLeftSidebar: 'サイドバーを常に表示',
  },
  settings: {
    open: '設定',
    title: '設定',
    close: '設定を閉じる',
    fontSection: '文字',
    fontSizeLabel: 'アプリ全体の文字サイズ',
    fontPresetsLabel: '文字サイズのプリセット',
    fontPreset: { sm: '小', md: '標準', lg: '大', xl: '特大' },
    fontSliderLabel: '文字サイズ',
    fontFamilySection: '書体',
    fontFamilySans: '本文',
    fontFamilyMono: 'コード',
    fontFamilyDefault: '既定',
    fontFamilyNoMatch: '一致する書体がありません。Enter で入力したまま使います。',
    fontFamilyLoadAll: 'インストール済みの書体をすべて読み込む…',
    reset: 'リセット',
    previewLabel: 'プレビュー',
    previewTitle: '決済 API のコネクションプールが枯渇している',
    previewSummary: '14:05 のデプロイ直後から p99 レイテンシが急上昇した。',
    displaySection: '表示',
    categoriesLabel: '設定のカテゴリ',
    searchLabel: '設定を検索',
    searchPlaceholder: '設定を検索',
    searchEmpty: '一致する設定がありません。',
    resetItem: '既定に戻す',
    category: { appearance: '外観', canvas: 'キャンバス', input: '操作', code: 'コード', integrations: '連携' },
    themeLabel: 'テーマ',
    theme: { dark: 'ダーク', light: 'ライト' },
    languageLabel: '言語',
    currencyLabel: '通貨',
    jpyRateLabel: '1 ドルあたりの円',
    directionLabel: 'グラフの向き',
    direction: { RIGHT: '横方向 (LR)', DOWN: '縦方向 (TB)' },
    inputModeLabel: '操作モード',
    inputMode: { auto: '自動', touch: 'タッチ', mouse: 'マウス' },
    canvasHoverPreviewLabel: 'カードのホバープレビュー',
    followLatestLabel: '直近更新ノードへの自動フォーカス',
    slowModeStepLabel: 'スロー反映の間隔',
    slowModeStep: { 600: '速い 0.6 秒', 1200: '標準 1.2 秒', 2400: '遅い 2.4 秒' },
    codeWrapLabel: 'コードブロックの折り返し',
    codeHighlightLabel: 'コードのシンタックスハイライト',
    toggle: { off: 'オフ', on: 'オン' },
    herdr: {
      section: 'herdr 連携',
      description:
        'herdr のセッションと SSH マシンのうち、「表示のみ」か「表示と送信」にしたものだけ Verigraph にエージェントを表示します。「表示と送信」にすると、調査が待っているときにそのエージェントへメッセージを送ることもできます。',
      mode: { off: 'オフ', watch: '表示のみ', send: '表示と送信' },
      kind: { session: 'ローカルセッション', machine: 'SSH マシン' },
      unavailable: { session: '停止中', machine: '無効' },
      readOnly: 'この設定は、サーバーが動いているマシンのブラウザからだけ変えられます。',
      saveFailed: 'herdr 連携の設定を保存できませんでした',
    },
    usage: {
      section: 'Claude Code 利用枠',
      description:
        'Claude Code の利用枠の使用率、リセット時刻、消費のペースをヘッダーに表示します。オンにすると ~/.claude/verigraph-usage ディレクトリを作成し、オフにすると中身ごと削除します。値はステータスラインのスクリプトから書き出されます。追記するコードは README を参照してください。',
      label: 'ヘッダーに表示',
      waiting: 'まだ値が届いていません。Claude Code のセッションが一度応答すると、ヘッダーに表示されます。届かないときは、README のとおりステータスラインに行を足してください。',
      readOnly: 'この設定は、サーバーが動いているマシンのブラウザからだけ変えられます。',
      saveFailed: '利用枠の表示設定を保存できませんでした',
    },
    alerts: {
      section: 'エージェントの通知と読み上げ',
      description:
        'このマシンのスクリプトが行うエージェントの通知や読み上げを、オン・オフで切り替えられます。スクリプト側で実行前にこのスイッチを確かめる必要があります。設定のしかたは README を参照してください。',
      notifications: '通知',
      speech: '読み上げ',
      readOnly: 'この設定は、サーバーが動いているマシンのブラウザからだけ変えられます。',
      saveFailed: '通知と読み上げの設定を保存できませんでした',
    },
    invariants: {
      section: 'グラフの整合チェック（ベータ）',
      description:
        '調査への書き込みが、グラフの守るべきルールに沿っているかを確かめます。オンにすると、基本のルールを破る書き込みは拒否され、エージェントに直し方が伝わります。そのほかのルールは警告だけです。',
      enabled: '基本のルールを破る書き込みを拒否する',
      rules: '書き込みを拒否するルール:',
      fixedByEnv: 'VERIGRAPH_INVARIANTS_ENFORCE_CODES が設定されているため、サーバーはこのスイッチではなくその一覧を使います。',
      modeOff: '「自動の動作」の「書き込み時のグラフ検査」がオフのため、書き込みは確かめません。',
      modeEnforce: '「自動の動作」の「書き込み時のグラフ検査」が拒否のため、すべてのルールで書き込みを拒否します。',
      readOnly: 'この設定は、サーバーが動いているマシンのブラウザからだけ変えられます。',
      saveFailed: '整合チェックの設定を保存できませんでした',
    },
    behavior: {
      section: '自動の動作',
      description: 'サーバーが自動で行う動作です。変更は再起動なしで、すぐに反映されます。',
      autoPokeMinutes: {
        label: '待機中のエージェントに声をかけるまで（分）',
        help: '調査がエージェントを待ったままこの時間が過ぎると、待機中の herdr のエージェントに知らせます。送信が有効な herdr サーバーだけが対象です。0 で止まります。サイドバーのボタンはそのまま使えます。',
      },
      nextStepAskMinutes: {
        label: '次の一手を尋ねるまで（分）',
        help: '未完了の next action が残ったままこの時間が過ぎると、待機中の担当エージェントに、あなたが決めることを 1 回だけ尋ねます。0 で止まります。',
      },
      presetExtractHours: {
        label: 'プリセットの提案と判断の監査の間隔（時間）',
        help: 'この間隔で claude -p を実行するので、トークンを使います。0 にすると、回答の下書きやループの検査も含めて 1 時間ごとの処理が止まります。ボタンからの実行はそのまま使えます。',
      },
      invariantsMode: {
        label: '書き込み時のグラフ検査',
        help: '裏付けのないまま検証済みにした仮説など、グラフへの書き込みを毎回検査します。警告では記録だけを行い、拒否では書き込みを受け付けません。',
        modes: { off: 'オフ', warn: '警告', enforce: '拒否' },
      },
      resourceKpiProject: {
        label: '残ったプロセスの KPI を出すプロジェクト',
        help: 'このマシンで残ったプロセスが終わるまでの時間と、その一覧を開いた回数を、このプロジェクトの KPI に記録します。',
        none: 'なし',
      },
      locked: '{env} で設定されています。ここで変えるには、この変数を外してサーバーを再起動してください。',
      wholeNumber: '0 以上の整数を入れてください',
      saved: '保存しました',
      readOnly: 'この設定は、サーバーが動いているマシンのブラウザからだけ変えられます。',
      saveFailed: '自動の動作の設定を保存できませんでした',
    },
    kpiWatch: {
      section: 'KPI の監視',
      description: 'サーバーが 12 時間ごとに KPI を前の週と比べます。変化があれば、ここで選んだ調査にメモを書き、その調査のエージェントを起こします。新しい調査を作ってエージェントを起動することもできます。その調査が進行中のあいだは、次の変化もその調査にメモで書きます。',
      project: 'プロジェクト',
      target: '書き先',
      none: '書かずに記録だけする',
      saved: 'KPI の監視がこの調査に書くようにしました',
      cleared: 'KPI の監視は記録だけにしました',
      readOnly: 'KPI の監視は、サーバーが動いているマシンのブラウザか、ログインしたブラウザからだけ変えられます。',
      new: '新しい調査を作り、エージェントを起動する',
      newNoServer: '新しい調査を作り、エージェントを起動する。先に herdr サーバーへの送信を有効にしてください',
      server: '起動先',
      launching: 'KPI が変化したら、KPI の監視が調査を作ってエージェントを起動します',
    },
    prGate: {
      section: 'PR の関門',
      description: '有効にすると、エージェントがすべての検査を証跡つきで申告した場合、ユーザーに尋ねずに PR を作成できます。',
      project: 'プロジェクト',
      enabled: '確認なしで PR の作成を許可する',
      checkId: 'ID',
      checkTitle: '検査項目',
      checkWhen: '適用条件',
      checkWhenAlways: '常に',
      optional: '対象外としての申告を許可',
      needsImage: '証跡に画像を必須にする',
      add: '検査を追加',
      save: '保存',
      saved: 'PR の関門の設定を保存しました',
      turnedOn: 'PR の関門を有効にしました',
      turnedOff: 'PR の関門を無効にしました',
      readOnly: 'PR の関門は、サーバーが動いているマシンのブラウザか、ログインしたブラウザからだけ変えられます。',
      structureDiff: 'レビューに構造の比較図を添える',
      structureDiffNote: '有効にすると、verigraph-cli structure-diff が Projections で変更を比べ、evidence に貼る図を出します。無効のときは何も出しません。',
      structureDiffOn: '構造の比較図を有効にしました',
      structureDiffOff: '構造の比較図を無効にしました',
    },
    quickTasks: {
      section: 'クイックタスク',
      description: '定型作業を起動設定ごと保存。PR リンクを貼ると確認なしで即起動します。',
      add: 'クイックタスクを追加',
      name: '名前',
      input: '始め方',
      inputs: { none: 'ボタン (入力なし)', pr: 'PR のリンク' },
      repo: 'GitHub のリポジトリ',
      title: '調査のタイトル',
      prompt: '依頼文',
      variables: '{{pr.number}}、{{pr.url}}、{{date}} が使えます。',
      project: 'プロジェクト',
      modelDefault: '既定',
      enabled: '有効',
      save: '保存',
      saved: 'クイックタスクを保存しました',
      saveFailed: 'クイックタスクを保存できませんでした',
      readOnly: 'クイックタスクは、サーバーが動いているマシンのブラウザからだけ変えられます。',
      defaultName: 'PR レビュー',
      defaultPrompt:
        'PR {{pr.url}} をレビューしてください。指摘は conclusion に記録し、PR に投稿するかどうかを verigraph_request_human で尋ねてください。ユーザーが答えるまで GitHub には投稿しないでください。',
    },
    modelJudge: {
      section: 'モデルの自動判定',
      description: 'エージェントの起動フォームでモデルを「自動」にしたとき、モデルを選ぶ仕組みを切り替えます。変更は次の判定から反映されます。',
      label: '判定方法',
      judges: { haiku: 'Haiku', jev: 'Jev' },
      external: 'Jev を使うと、調査の目的の文章を外部サービスの TypeSafe に送って判定します。',
      noKey: 'Jev を使うには、環境変数 TYPESAFE_API_KEY を設定してサーバーを再起動してください。',
      fallback: 'Jev が選択されていますが、サーバーに環境変数 TYPESAFE_API_KEY が設定されていないため、現在は Haiku で判定しています。',
      readOnly: 'この設定は、サーバーが動いているマシンのブラウザからのみ変更できます。',
      saveFailed: 'モデルの自動判定の設定を保存できませんでした',
    },
  },
  follow: {
    ariaLabel: '直近更新ノードを自動追従',
    enableTitle: '自動追従: オフ · クリックすると更新されたノードへ自動でフォーカスします',
    disableTitle: '自動追従: オン · クリックで追従を止めます',
  },
  feedback: {
    question: { 'since-list': 'この変更の一覧は役に立ちましたか' },
    thanks: 'ありがとうございます。',
    noteSent: '送信しました。ありがとうございます。',
    good: '役に立った',
    bad: '役に立たなかった',
    noteLabel: 'よくなかった点があれば書いてください',
    send: '送信',
    feature: { 'since-list': '変更の一覧' },
  },
  since: {
    region: '前回確認からの変更',
    markSeen: '確認済みにする',
    showList: '一覧を開く',
    hideList: '一覧を閉じる',
    addedOne: '新規追加',
    showNode: 'キャンバスで表示',
    added: (count) => `追加 ${count}`,
    updated: (count) => `変更 ${count}`,
    diff: '変更内容',
    folded: '変更のない部分を省略',
    field: { title: 'タイトル', summary: '検証サマリー', detail: '検証詳細', status: '状態', polarity: '極性', doneWhen: '完了条件', references: '出典', constraints: '制約', severity: '重大度', source: '取得元', risk: 'リスク', retracted: '取り下げ', retractedReason: '取り下げの理由' },
  },
  slowMode: {
    ariaLabel: '受信した書き込みを 1 件ずつ反映',
    enableTitle: 'スロー: オフ · クリックすると受信した書き込みを 1 件ずつ反映します',
    disableTitle: 'スロー: オン · クリックで受信と同時に反映します',
    backlog: (count) => `+${count}`,
    flushTitle: '待機中の書き込みをすべて反映',
  },
  pip: {
    open: 'ピクチャー イン ピクチャーで状態を表示',
    close: 'ピクチャー イン ピクチャーを閉じる',
    backToTab: 'タブに戻る',
    lastWrite: (relative) => `最終更新 ${relative}`,
    empty: 'ノードはまだありません',
    recent: '直近のイベント',
    reason: { human: 'あなたの対応待ち', alert: '要確認', milestone: '進展', latest: '最新' },
    waiting: '進んでいない他の調査',
    moreWaiting: (n) => `ほか ${n} 件`,
  },
  sessions: {
    count: (n) => `${n} セッション`,
    title: 'アクティブなセッション',
    writes: (n) => `書き込み ${n} 件`,
    lastSeen: (relative) => `最終更新 ${relative}`,
  },
  herdr: {
    status: { working: '作業中', blocked: '承認待ち', idle: '待機中', done: '完了', unknown: '不明' },
    badge: (status, n) => (n > 1 ? `エージェント: ${status} (${n} 件)` : `エージェント: ${status}`),
    stalled: 'メッセージが未読のまま、エージェントが動いていません',
    unnamed: '名前のないエージェント',
    context: (percent) => `ctx ${percent}%`,
    tokens: (count) => `計 ${count} tok`,
    usageTitle: (percent, tokens, model) => `モデル: ${model} · コンテキスト使用率: ${percent} · セッション累計トークン: ${tokens}`,
    poke: 'エージェントに通知する',
    poked: (sent, skipped) => [sent > 1 ? `${sent} 件のエージェントに通知しました` : sent === 1 ? 'エージェントに通知しました' : 'どのエージェントにも通知できませんでした', ...skipped].join(' · '),
    cleanUp: 'herdr ワークスペースを削除',
    cleanedUp: {
      closed: 'herdr ワークスペースを削除しました。worktree の場合、ブランチは残っています。',
      asked: '未コミットの変更があるため削除していません。この調査の質問に回答してください。',
      later: 'エージェントが待機中になったら herdr ワークスペースを削除します',
      refused: 'herdr ワークスペースを削除できませんでした',
      kept: '以前に残すことを選んだため、herdr ワークスペースはそのままにしています',
      in_use: '未解決の調査で使われているため削除できません',
      protected: 'main チェックアウトまたは Verigraph サーバーのワークスペースのため削除できません',
      no_workspace: '削除する herdr ワークスペースがありません',
    },
    ask: 'エージェントに質問する',
    askInput: 'エージェントへの質問',
    askPlaceholder: '例: いまどこまで進んでいますか？',
    askSubmit: '質問する',
    askMemo: (question) => `ユーザーからの質問です。回答はこのメモを反映済みにするときの note に書いてください: ${question}`,
    asked: (sent, skipped) =>
      [sent > 0 ? `質問をメモに残し、${sent} 件のエージェントに通知しました` : '質問をメモに残しましたが、どのエージェントにも通知できませんでした', ...skipped].join(' · '),
    sendLocalOnly: 'この端末からは送信できません。サーバー起動時に環境変数 VERIGRAPH_AGENT_VIEW_PASSWORD を設定してください。',
    stop: '緊急停止',
    stopped: (sent, skipped) => [sent > 0 ? `${sent} つのエージェントを停止しました` : '停止状態にしました。実行中のエージェントはありませんでした', ...skipped].join(' · '),
    stopAll: '一括緊急停止',
    leftovers: (count) => `残ったプロセス ${count.toLocaleString()} 件`,
    leftoversDeleted: (count) => `削除した worktree に残ったプロセス ${count.toLocaleString()} 件`,
    leftoversHint: '親が終わったあとも動き続けている Verigraph、vite、vitest のプロセスです。削除した worktree のものを選んであります。それ以外は、意図して起動したサーバーかもしれません。',
    leftoversMeta: (mb, processes, pid) => `${mb.toLocaleString()} MB · ${processes.toLocaleString()} プロセス · PID ${pid}`,
    leftoversAge: (ms) => (ms >= 86_400_000 ? `${Math.floor(ms / 86_400_000)} 日前から` : ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} 時間前から` : `${Math.max(1, Math.floor(ms / 60_000))} 分前から`),
    leftoversDeletedMark: 'worktree は削除済みです',
    leftoversStop: (n) => `${n} 件を停止`,
    leftoversStopped: (n) => `${n} 件に停止を送りました`,
    processes: 'プロセス',
    processesHint: 'CPU は ps の最近の平均です。メモリは、各エージェントとそれが起動したプロセスの合計です。',
    processesUnlinked: '調査に結び付かないエージェント',
    processesMeta: (mb, cpu, processes) => `${mb.toLocaleString()} MB · CPU ${cpu.toLocaleString()}% · ${processes.toLocaleString()} 個`,
    processesKinds: (list) => `種類別: ${list}`,
    processesOther: 'エージェント配下のその他',
    stopAllHint: '選択した調査のエージェントに Esc を送信し、停止状態にします。再開は各調査から個別に行います。',
    stopAllLoading: '読み込み中…',
    stopAllEmpty: '停止できる調査はありません',
    stopAllOutside: 'worktree 外で稼働中。親セッションの可能性があるため、初期状態では未選択です。',
    stopAllOutsideChecked: '親セッションを停止する可能性があります。',
    stopAllSubmit: (n) => `${n} 件の調査を停止`,
    stopAllCancel: 'キャンセル',
    terminate: 'エージェントプロセスを終了',
    terminateConfirm: 'エージェントプロセスを終了しますか？worktree の変更と会話は保持され、再開時に引き継がれます。',
    terminateSubmit: '終了する',
    resume: '再開',
    focus: 'herdr でエージェントのターミナルに切り替え',
    focused: (raised) => (raised ? 'herdr のエージェントに切り替えました' : 'herdr の表示をエージェントに切り替えました。herdr の画面で確認してください'),
    focusFailed: (reason) => `エージェントに切り替えられませんでした: ${reason}`,
    resumed: (restarted) => (restarted ? 'エージェントを再起動して再開しました' : 'エージェントを再開しました'),
    stoppedPill: '停止中',
    terminatedPill: '終了済み',
    stoppedTitle: (terminated) =>
      terminated
        ? 'プロセス終了により停止中です。再開するとエージェントが再起動され、それまで指示や通知は送信されません。'
        : '停止中です。再開するまでエージェントへの指示や通知は送信されません。',
    stewardOptOut: '自動サポートをオフにする',
    stewardOptOutHint: '回答案の作成、次の一手の確認、アーカイブ時のワークスペースの自動片付けを止めます。エージェントへの通知は送ります。',
    stewardOptIn: '自動サポートをオンにする',
    stewardOptedOut: '自動サポートがオフです。回答案の作成、次の一手の確認、アーカイブ時のワークスペースの自動片付けを行いません。エージェントへの通知は送ります。',
    stewardOptedOutShort: '自動サポートオフ',
    count: (status, n) => `${status}のエージェント ${n} 件`,
    linkAgent: '既存の herdr エージェントを紐づける',
    switchAgent: 'herdr エージェントを変更',
    noLinkableAgents: '未紐づけのエージェントがありません',
    unlinkAgent: 'エージェントの紐づけを外す',
    searchAgents: '名前や作業内容で検索',
    noMatchingAgents: '一致するエージェントがありません',
    currentAgent: (name) => `現在: ${name}`,
    launchAgent: '新しいエージェントを起動',
    launchTarget: 'herdr サーバー',
    launchDir: 'リポジトリのパス',
    launchWorktree: 'worktree を作る',
    launchModel: 'エージェント / モデル',
    launchAntigravityHint: 'Antigravity CLI (agy) をデフォルトモデルで起動します。すべての操作が確認なしで実行されます。',
    launchModels: { auto: '自動', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable', antigravity: 'Antigravity' },
    launchModelJudging: 'モデルを自動選択中…',
    launchModelSuggested: (model) => `${model} で起動します。`,
    launchModelFallback: (model) => `自動選択できなかったため、${model} で起動します。`,
    launchSubmit: '起動',
    launchBack: 'エージェントの一覧に戻る',
    launchChecking: '確認中…',
    launchSummaryNoDir: 'パス未設定',
    launchDirPlaceholder: '/path/to/repo',
    launchLocalOnly: 'この端末からはエージェントを起動できません。リモートから起動するには、Verigraph サーバー起動時に環境変数 VERIGRAPH_AGENT_VIEW_PASSWORD を設定してください。',
    launchNoTarget: 'エージェントを起動できる herdr サーバーが見つかりません。herdr の設定で「表示と送信」を選んでください。',
    launchNoDir: 'このプロジェクトのリポジトリのパスが未設定です。調査の ⋯ メニューからエージェントを起動するか、次回は起動オプションで指定してください。',
    launchLoginFirst: 'この端末からの起動にはログインが必要です。ログイン後、調査の ⋯ メニューから起動してください。',
    launchModelAfterCreate: '調査の作成後、目的に合わせてモデルを自動で選びます。',
    launchResume: '前回のセッションを再開',
    launchNew: '新しいセッションで始める',
    launchResumeDetail: (id, ago) => `${id} ・ 最終書き込み ${ago}`,
    launchResumeSubmit: '再開',
    launchResumeRunning: 'herdr で実行中のため、再開できません。エージェント一覧から紐付けてください。',
    launchResumeMissing: '作業ディレクトリが見つからないため、再開できません。',
    launchResumeRecent: '直近 10 分以内に書き込みがありました。競合を防ぐため、別の場所で終了しているか確認してから再開してください。',
    launched: (name, blocked) => (blocked ? `${name} を起動しました。herdr での操作が必要です` : `${name} を起動して紐づけました`),
  },
  stream: {
    toolbar: 'ストリームと再生操作',
    connection: {
      connected: '接続済み',
      connecting: '接続中',
      reconnecting: '再接続中',
      disconnected: '未接続',
    },
    server: {
      button: (state) => `サーバー接続: ${state}`,
      staleButton: (state) => `サーバー接続: ${state}。サーバーが更新されています。ページを再読み込みしてください`,
      title: 'サーバー',
      status: '状態',
      version: 'バージョン',
      pageVersion: 'ページバージョン',
      reload: 'ページを再読み込み',
      startedAt: '起動日時',
      serverUrl: 'サーバー URL',
      mcpUrl: 'MCP URL',
      copyMcpUrl: 'MCP URL をコピー',
      copiedMcpUrl: 'MCP URL をコピーしました',
      graphVersion: 'グラフバージョン',
      lastEvent: '最終受信イベント',
      sseConnections: 'SSE 接続数',
      allowedHosts: '許可ホスト',
      anyIpAddress: 'すべての IP アドレス',
      error: 'エラー',
      updateRow: '更新',
      update: '更新を確認して適用',
      updating: '更新を確認しています…',
      updateResult: (r) =>
        r.status === 'updated' ? `${r.fromSha} から ${r.toSha} に更新しました。サーバーを再起動しています` :
        r.status === 'up_to_date' ? '最新の状態です' :
        r.status === 'dirty' ? '新しいバージョンがありますが、作業ツリーに未コミットの変更があるため適用できません' :
        r.status === 'skipped' ? `更新の確認を見送りました (${r.reason})` :
        `更新に失敗しました (${r.reason ?? 'error'}): ${r.message ?? ''}`,
    },
    playback: '再生操作',
    play: '再生',
    replay: '再実行',
    pause: '一時停止',
    step: '1 ステップ',
    runAll: 'すべて実行',
    reset: 'リセット',
    resetTitle: 'シナリオをリセット',
    playTitle: '調査シナリオを自動再生',
    replayTitle: '最初のステップからやり直す',
    nextStep: (title) => `次のステップ: ${title}`,
    complete: '全ステップ完了',
    duplicates: (n) => `重複 ${n}`,
    ignoredTitle: (n) => `重複・古いイベント ${n} 件を冪等スキップしました`,
    playing: '再生中',
  },
  filter: {
    toolbar: 'グラフフィルタ',
    kind: '種別',
    status: 'ステータス',
    onlyChip: (label) => `${label}だけを表示する。Shift か ⌘ を押しながらクリックすると追加・解除できる`,
    searchPlaceholder: 'ID・タイトル・検証詳細で検索…',
    searchLabel: 'ノードを検索',
    clearSearch: '検索をクリア',
    reset: 'フィルタ解除',
    resetTitle: 'フィルタ条件をすべてリセット',
    visibleTitle: '表示中ノード数 / 全ノード数',
    session: 'セッション',
    allSessions: '全セッション',
    hypothesisStatus: '仮説ステータス',
    openFilters: 'フィルタ',
    filtersTitle: '種別・ステータス・セッションで絞り込む',
    activeCount: (count) => `${count} 件のフィルタを適用中`,
    hideInvalidated: '棄却を隠す',
    hideInvalidatedTitle: '棄却された仮説を非表示にする',
    showInvalidatedTitle: '棄却された仮説を再び表示する',
    hiddenChip: (label) => `${label}を非表示`,
    sessionChip: (label) => `セッション: ${label}`,
    removeFilter: (label) => `「${label}」の絞り込みを解除`,
  },
  canvas: {
    flowAria: { controls: 'キャンバスの操作', zoomIn: '拡大', zoomOut: '縮小', minimap: 'ミニマップ', node: 'Enter またはスペースキーで選択します。' },
    noMatchTitle: '条件に一致するノードがありません',
    noMatchHint: '種別・ステータス・検索語を調整するか、フィルタをリセットしてください。',
    layoutFailed: 'レイアウトの計算に失敗しました',
    showMiniMap: 'ミニマップを表示',
    hideMiniMap: 'ミニマップを隠す',
    fitModesLabel: '表示範囲の合わせ方',
    fitMode: { all: '全体', width: '横幅', height: '縦幅' },
    fitModeTitle: { all: '全体を表示', width: '横幅に合わせる', height: '縦幅に合わせる' },
    direction: { RIGHT: '左 → 右 (LR)', DOWN: '上 → 下 (TB)' },
    directionTitle: (current) => `レイアウト方向: ${current} · クリックで切り替え`,
    expandEvidence: '証拠をノード展開',
    moreControls: 'その他の表示オプション',
    moreMenu: {
      follow: '最新の更新を自動追従',
      slow: '更新を 1 件ずつ反映',
      direction: { RIGHT: '左から右に配置', DOWN: '上から下に配置' },
      expandEvidence: '証拠をノードとして表示',
    },
    attachEvidence: '証拠を仮説カードにまとめる',
    help: 'ヘルプ・凡例',
    kinds: 'ノードの種類',
    kindHint: {
      objective: '調査で達成したいこと。完了条件と守るべき制約を持つ',
      symptom: 'アラートやエラー、メトリクスなど観測された問題',
      hypothesis: '検証中の原因候補',
      evidence: '仮説を支持または反証するデータ',
      conclusion: '検証済みの仮説から導かれた最終的な結論・対処方針。否定的な結論は赤で表示する',
      next_action: '結論や仮説から導かれた具体的な対処や確認',
    },
    legend: 'エッジの凡例',
    relationHint: {
      supports: '証拠が仮説を裏付ける',
      refutes: '証拠が仮説と矛盾する',
      suggests: '事象や目的が仮説を示唆する',
      derives: '仮説からより具体的な仮説を派生する',
      concludes: '仮説が結論を導く',
      proposes: '結論や仮説からネクストアクションを提案する',
    },
    relationHintRuledOut: '棄却された仮説が否定の根拠として結論を裏付ける (PR レビューの懸念除外など)',
    relationHintInconclusive: '判断保留の仮説が未確定のまま結論や後続仮説へ渡る (紫破線)',
    statuses: '仮説ステータス',
    tips: '操作ヒント',
    tipsText: 'カードをクリックすると詳細パネルが開き、余白をクリックすると閉じます。ホバープレビューは設定からオンにできます。ブラウザの戻る／進むにも対応しています。',
  },
  panel: {
    tabs: '詳細パネルのタブ',
    details: 'インスペクタ',
    events: (n) => `イベント (${n})`,
    memos: (n) => (n > 0 ? `メモ (${n})` : 'メモ'),
    screen: 'ターミナル',
  },
  inspector: {
    panel: '詳細パネル',
    overview: 'グラフ概要',
    nodes: 'ノード',
    edges: 'エッジ',
    distribution: '仮説ステータスの内訳',
    keyHypotheses: '注目の仮説',
    keyHypothesesEmpty: '現在のフィルタで表示できる仮説はありません。',
    conclusions: '結論',
    concludedFrom: '根拠となる仮説',
    nextActions: 'ネクストアクション',
    proposedFrom: '提案元',
    selectHint: 'ノードをクリックすると、検証サマリーや検証詳細、関連ノードを確認できます。',
    close: 'ノードの選択を解除',
    hidden: '現在のフィルタで非表示中',
    evidenceCounts: '記録された証拠',
    source: '取得元',
    updated: '更新日時',
    summary: '検証サマリー',
    references: '出典',
    referencesEmpty: '出典リンクは未登録です。根拠となるドキュメント・ダッシュボード・PR の URL を紐づけられます。',
    openReference: (title) => `「${title}」を新しいタブで開く`,
    githubState: { open: 'オープン', draft: 'ドラフト', merged: 'マージ済み', closed: 'クローズ済み' },
    githubKind: { pull: 'PR', issue: 'Issue' },
    refreshGithubState: 'GitHub から状態を再取得',
    refreshGithubStateOf: (title) => `「${title}」の状態を GitHub から再取得`,
    detail: {
      title: '検証詳細',
      empty: '検証詳細 (クエリ・ログ・画像等) は未登録です。',
    },
    evidenceDetails: '検証エビデンス',
    relatedNodes: '関連ノード',
    relatedSort: { id: 'ID 順', updated: '更新順' },
    relatedSortSwitch: { id: 'ID 順に並べ替える', updated: '更新順に並べ替える' },
    linkSort: { written: '書かれた順', cited: '引用が多い順', added: '追加が新しい順', updated: '更新が新しい順' },
    linkSortLabel: 'リンクの並び替え',
    linkSortUpdatedHint: '引用ノードの最終更新が新しい順',
    relatedGroup: {
      in: {
        supports: '支持元',
        refutes: '反証元',
        suggests: '示唆元',
        derives: '派生元',
        concludes: '結論の根拠',
        proposes: '提案元',
      },
      out: {
        supports: '支持先',
        refutes: '反証先',
        suggests: '示唆先',
        derives: '派生先',
        concludes: '導いた結論',
        proposes: '提案先',
      },
    },
    breakdown: '内訳',
    symptoms: '事象',
    citedLinks: '参照リンク',
    relatedInvestigations: '関連する調査',
    mentionDirection: { in: '相手から言及', out: 'こちらから言及', both: '相互に言及' },
    mentionedFrom: '他の調査からの言及',
    citedBy: '参照しているノード',
    none: 'なし',
    createdBy: (label) => `作成: ${label}`,
    updatedBy: (label) => `更新: ${label}`,
    contributors: '記録したセッション',
    copyResume: (label) => `${label} を再開するコマンドをコピー`,
    resumeCopied: 'コピーしました',
  },
  markdown: {
    copyCode: 'コピー',
    copied: 'コピー済み',
    copyCodeLabel: (lang) => (lang ? `${lang} のコードをコピー` : 'コードをコピー'),
    wrapCode: '長い行を折り返す',
    highlightCode: 'シンタックスハイライト',
    imagePlaceholder: (alt) => `[画像: ${alt}]`,
    imageUntitled: '無題',
    zoomImage: '画像を拡大表示',
    closeImage: '閉じる',
    imageViewer: '画像ビューア',
    imageBroken: '画像を読み込めませんでした',
    imageBlocked: (alt) => (alt ? `表示できない画像 URL です: ${alt}` : '表示できない画像 URL です'),
  },
  emptyState: {
    eyebrow: 'ライブ SSE · localhost',
    title: '調査シナリオは待機中です',
    hint: (id, total) =>
      `${id} の調査シナリオ${total ? ` (全 ${total} ステップ) ` : ''}を実行すると、仮説 DAG がイベント単位でリアルタイムに構築されます。`,
    start: 'ライブ配信を開始',
    stepOnce: '1 ステップ進める',
    runFull: '最後まで実行',
    waitingBefore: 'SSE サーバーへの接続を待機しています。',
    waitingAfter: ' を起動してください。',
    agentEyebrow: 'エージェント駆動の調査',
    agentTitle: '最初の調査結果を待っています',
    agentHint: (title) =>
      `「${title}」にはシナリオがありません。MCP クライアントや CLI がこの調査に書き込むと、ここにノードが表示されます。`,
  },
  eventLog: {
    region: 'イベントログ',
    title: 'イベントストリーム',
    meta: (received, ignored, shown) => `全 ${shown} 件 · ライブ ${received} 件${ignored > 0 ? ` · 重複スキップ ${ignored} 件` : ''}`,
    empty: 'イベントはまだ受信していません。「再生」または「1 ステップ」で調査を開始してください。',
    select: (id) => `${id} を選択`,
    actorTitle: (label) => `書き込み元: ${label}`,
    typeFilter: '種別',
    allTypes: 'すべての種別',
    filtered: (shown, total) => `${total} 件中 ${shown} 件を表示`,
    selectedOnly: (id) => (id ? `${id} に関わるイベントだけを表示` : 'ノードを選ぶとそのイベントだけに絞り込めます'),
    milestones: '節目だけを表示 (ノード追加・状態変更・依頼と回答・メモ)',
    oldestFirst: '古い順に並べ替える',
    showField: (field) => `インスペクタの「${field}」を表示`,
    noMatch: '条件に合うイベントはありません。',
    nodeHistory: 'イベント履歴',
  },
  eventType: {
    snapshot: 'スナップショット',
    node_added: 'ノード追加',
    node_updated: 'ノード更新',
    status_changed: '状態変更',
    edge_added: 'リンク追加',
    edge_removed: 'リンク削除',
    memo_added: 'メモ追加',
    memo_resolved: 'メモ解決',
    drafts_sent: '下書き送信',
  },
  events: {
    snapshot: (nodes, edges, version) => `${nodes} ノード · ${edges} エッジ · v${version}`,
    updated: '更新',
    markedOutdated: (ids) => `要再確認に設定: ${ids.join(' ')}`,
    clearedOutdated: (ids) => `要再確認を解除: ${ids.join(' ')}`,
    markedThenClearedOutdated: (ids) => `要再確認を設定・解除: ${ids.join(' ')}`,
    update: {
      human_asked: '人に依頼',
      human_answered: '回答を送信',
      human_declined: '見送り',
      answer_drafted: '回答を下書き保存',
      answer_discarded: '回答の下書きを破棄',
      human_closed: '人への依頼を解除',
      agent_asked: 'エージェントに依頼',
      agent_drafted: 'エージェントへの依頼を下書き保存',
      agent_draft_discarded: '依頼の下書きを破棄',
      agent_closed: 'エージェントへの依頼を解除',
      agent_answered: 'エージェントが回答',
      answer_settled: '回答を決着',
      answer_sent_back: '回答を差し戻し',
      request_held: '質問の後ろに依頼を保留',
      wait_started: '待機を開始',
      wait_released: '待機終了・エージェントに依頼',
      wait_cancelled: '待機を取り消し',
    },
    memoAdded: (memoId, firstLine) => `${memoId} を送信 · ${firstLine}`,
    memoDrafted: (memoId, firstLine) => `${memoId} を下書きに追加 · ${firstLine}`,
    draftsSent: (n) => `下書き ${n} 件を送信`,
    memoResolved: (memoId, nodeIds) => `${memoId} を ${nodeIds.join('、')} に反映`,
    memoWithdrawn: (memoId) => `${memoId} を取り下げ`,
    memoDropped: (memoId, note) => `${memoId} を処理 · ${note}`,
  },
  nodeRef: {
    jumpHint: 'クリックでグラフへ移動',
    selectHint: 'カードをクリックで詳細を表示',
    edgeCount: (inCount, outCount) => `入力 ${inCount} · 出力 ${outCount}`,
    hidden: '現在のフィルタで非表示中',
  },
  stale: {
    badge: '要再確認',
    sectionTitle: '要再確認',
    bannerTitle: '要再確認',
    fromNodes: (ids) => '前提変更: ' + ids,
    reason: {
      node_updated: '上流ノードの内容が更新されました',
      status_changed: '上流仮説のステータスが変更されました',
      evidence_added: '確定済み仮説に新しい証拠が追加されました',
      edge_removed: '上流との接続が削除されました',
    },
    markReviewed: '確認済みにする',
  },
  objective: {
    sectionTitle: '目的',
    add: '目的を追加',
    edit: '編集',
    title: '目的',
    titlePlaceholder: '何を達成したいか、何を決めたいか',
    doneWhen: '完了条件',
    doneWhenPlaceholder: '何が分かれば、何ができれば終わりか',
    constraints: '制約',
    constraintsPlaceholder: '1 行に 1 つ。例: 本番環境には触らない',
    background: '背景',
    backgroundPlaceholder: 'なぜ必要か、分かっていること',
    cancel: '取り消し',
    create: '追加',
    save: '保存',
    emptyHint: 'この調査で達成したいことを書きます。エージェントは計画の前にこれを読みます。',
  },
  presets: {
    tab: (n) => (n > 0 ? `プリセット (${n})` : 'プリセット'),
    unsavedDraft: '未保存の下書きあり',
    serverNotice: '~/.verigraph に保存され、変更は次の同期でエージェントに反映されます。',
    countSummary: (enabled, total) => `有効 ${enabled} / ${total} 件`,
    activeSummary: (active, total) => `適用中 ${active} / 全 ${total} 件`,
    charsSummary: (chars) => ` · ${chars.toLocaleString('ja')} 文字`,
    charsHint: (limit) =>
      `このプロジェクトでエージェントに渡されるプリセットの文面と「条件」を合計した文字数です。Claude Code の SessionStart フックで追加できるコンテキストは ${limit.toLocaleString('ja')} 文字までです。`,
    thisProject: (name) => `このプロジェクト · ${name}`,
    noneForProject: 'このプロジェクトに適用されるプリセットはありません。',
    otherProjects: '他のプロジェクト',
    expandGroup: (name) => `「${name}」を展開`,
    collapseGroup: (name) => `「${name}」を折りたたむ`,
    collapseRow: '折りたたむ',
    add: '追加',
    allProjects: '全プロジェクト',
    always: '常時適用',
    whenLabel: '条件',
    paused: '一時停止中',
    edit: '編集',
    archive: 'アーカイブ',
    unarchive: 'アーカイブを解除',
    archivedGroup: 'アーカイブ済み',
    delete: '完全に削除',
    toggleLabel: (id) => `${id} の有効・無効を切り替え`,
    confirmDelete: '完全に削除しますか？元には戻せません。',
    cancel: 'キャンセル',
    deleting: '削除中…',
    newHeading: '新しいプリセット',
    editHeading: (id) => `${id} を編集`,
    textLabel: '指示',
    textPlaceholder: '例: UI の文言は、PR 前にレビューして反映する。',
    whenFieldLabel: '適用条件',
    optional: '任意',
    whenPlaceholder: '空欄なら常時適用 (例: PR やコミットを書くとき)',
    whenHelper: '自然言語で書くと、エージェントが状況を見て判断します。',
    projectsLabel: '対象プロジェクト',
    noProjectsHelper: 'プロジェクトを作成すると個別指定できます。',
    shortcutMac: '⌘↵ で保存',
    shortcutOther: 'Ctrl+↵ で保存',
    submitAdd: '追加',
    submittingAdd: '追加中…',
    submitEdit: '保存',
    submittingEdit: '保存中…',
    unsaved: '未保存の変更があります',
    discard: '破棄',
    keepEditing: '続ける',
    emptyTitle: 'プリセットはまだありません',
    emptyDescription: 'エージェントに毎回守ってほしいルールやレビュー観点を登録できます。例：「PR にノード ID を書かない」',
    emptyCta: '最初のプリセットを追加',
    loading: '読み込み中…',
    loadFailed: 'プリセットの読み込みに失敗しました。',
    retry: '再試行',
    textRequired: '指示を入力してください。',
    saveFailed: '保存に失敗しました。もう一度お試しください。',
    deleteFailed: '削除に失敗しました。もう一度お試しください。',
    archiveFailed: 'アーカイブの切り替えに失敗しました。もう一度お試しください。',
    toggleFailed: '状態の切り替えに失敗しました。',
    dismissError: 'エラーを閉じる',
    suggestionsGroup: '提案',
    suggestionsHint: 'これまでの指示からエージェントが提案した候補です。採用するまで適用されません。',
    suggestionsWaiting: '未確認の提案あり',
    adopt: '採用',
    editAndAdopt: '編集して採用',
    reject: '却下',
    adoptHeading: (id) => `${id} を採用`,
    submitAdopt: '採用',
    submittingAdopt: '採用中…',
    rationaleLabel: '理由',
    suggestedIn: (investigationId) => `調査: ${investigationId}`,
    adoptFailed: '採用に失敗しました。もう一度お試しください。',
    rejectFailed: '却下に失敗しました。もう一度お試しください。',
    extractNow: '候補を探す',
    extracting: '探しています…',
    extractHint: 'このプロジェクトの調査であなたが書いたものを Claude が読み、プリセットの候補を出します。1 日 1 回、新しい書き込みがあるときだけ自動でも動きます。',
    extractNever: 'まだ探していません',
    extractSummary: (when, read, suggested) => `${read} 件を読み、${suggested} 件を提案 (${when})`,
    extractError: (when, message) => `前回失敗 (${when}): ${message}`,
    extractFailed: '候補を探せませんでした。もう一度お試しください。',
    extractPromptOpen: '候補を探すときの指示',
    extractPromptOpenSet: '候補を探すときの指示 (設定済み)',
    extractPromptTitle: '候補を探すときの指示',
    extractPromptPlaceholder: '例: レビューやテストの進め方の好みを中心に探してください。',
    extractPromptHelper: 'このプロジェクト用に保存され、組み込みの指示の後ろに追加して Claude に渡します。空にすると組み込みの指示だけで探します。',
    extractPromptSave: '保存',
    extractPromptFailed: '指示を保存できませんでした。もう一度お試しください。',
    reviewNow: '棚卸し',
    reviewing: '棚卸し中…',
    reviewHint:
      'Claude がこのプロジェクトに適用されるプリセットを読み、統合、矛盾の解消、条件の絞り込み、無効化を提案します。採用するまでプリセットは変わりません。',
    reviewNever: 'まだ棚卸ししていません',
    reviewSummary: (when, reviewed, proposed) => `${reviewed} 件を見直し、${proposed} 件を提案 (${when})`,
    reviewError: (when, message) => `前回の棚卸しに失敗 (${when}): ${message}`,
    reviewFailed: '棚卸しできませんでした。もう一度お試しください。',
    reviewsGroup: '棚卸しの提案',
    reviewsHint: '採用すると、プリセットを書き換えるか無効にします。削除はしません。',
    reviewKind: { merge: 'まとめる', conflict: '矛盾を直す', narrow: '条件を絞る', disable: '無効にする' },
    reviewEffect: (kind, ids) =>
      kind === 'merge'
        ? `${ids.join('、')} を無効にして、まとめたプリセットを追加します。`
        : kind === 'disable'
          ? `${ids.join('、')} を無効にします。`
          : `${ids[0]} の文面と条件を書き換えます。`,
    reviewAfter: '変更後',
    reviewAdoptFailed: '採用できませんでした。プリセットが変更された可能性があるため、棚卸しをやり直してください。',
    auditNow: '今すぐ監査',
    auditing: '監査中…',
    auditHint:
      'このプロジェクトでエージェントが自分で下した判断を、Claude がプリセットに照らして確かめます。対象は仮説の判定、結論、ネクストアクションの完了と取り下げ、メモの処理です。1 日 1 回、新しい判断があるときだけ自動でも動きます。',
    auditNever: 'まだ監査していません',
    auditSummary: (when, judged, found) => `${judged} 件の判断を確かめ、${found} 件を指摘 (${when})`,
    auditError: (when, message) => `前回の監査に失敗 (${when}): ${message}`,
    auditFailed: '監査できませんでした。もう一度お試しください。',
    findingsGroup: '監査の指摘',
    findingsHint: 'エージェントの判断を毎日確かめた結果です。自動では何も元に戻しません。',
    findingKind: { violation: 'プリセットに反する', doubtful: '疑わしい', overturned: 'あなたが変更' },
    decisionKind: { status: '仮説の判定', conclusion: '結論', action: 'ネクストアクションの完了', memo: 'メモの処理' },
    findingWhere: (investigationId, nodeId) => (nodeId ? `${investigationId} / ${nodeId}` : investigationId),
    findingDecision: '判断',
    findingOverturned: 'エージェントが下した後に、あなたがこの判断を変更しました。',
    findingDismiss: '確認済みにする',
    findingDismissFailed: '指摘を更新できませんでした。もう一度お試しください。',
  },
  agentScreen: {
    title: 'エージェントのターミナル',
    textLabel: '担当エージェントのターミナル出力',
    readOnly: '閲覧専用',
    visibleOnly: '作業中は履歴を一時非表示',
    loading: 'ターミナルを読み込んでいます…',
    needPassword: 'ターミナルを表示するには、ログインしてください。',
    disabled: 'ターミナル表示は無効になっています。有効にするには、環境変数 VERIGRAPH_AGENT_VIEW_PASSWORD にパスワードを設定してサーバーを起動してください。',
    noAgent: '担当エージェントは herdr で動いていません。',
    locked: (seconds) => `パスワードの試行回数が上限に達しました。${seconds} 秒後にもう一度お試しください。`,
    failed: (message) => `ターミナルを読み込めませんでした: ${message}`,
  },
  agentLogin: {
    title: 'エージェントログイン',
    label: 'Verigraph サーバーのパスワード',
    placeholder: 'サーバー起動時に設定したパスワード',
    note: 'このブラウザでは 30 日間ログイン状態が保たれます。',
    wrong: 'パスワードが違います。',
    submit: 'ログイン',
    logOut: 'このブラウザからログアウト',
    loggedOut: 'ログアウトしました',
  },
  memo: {
    sectionTitle: 'メモ',
    quickOpen: 'メモを書く',
    quickOpenKey: 'メモを書く (M)',
    quickClose: 'メモを閉じる',
    aboutNode: (nodeId) => `${nodeId} についてのメモを書く`,
    mentionList: '言及するノード',
    pendingTitle: '処理待ちのメモ',
    label: 'エージェントへのメモ',
    placeholder: '思いつきや気づき、頼みたいことなど、何でも書けます。どこに反映するかはエージェントが決めます。@ を打つとノードを選べます。',
    submit: '送信',
    submitTitle: 'ほかの下書きとまとめて送信し、エージェントに通知します',
    addToDraft: '下書きに追加',
    addToDraftHint: 'エージェントに通知せず保存',
    submitHint: '⌘↵ 送信 · ⇧⌘↵ 下書きに追加',
    waitingTitle: 'すべての質問に回答すると、まとめて送信されます',
    waitingHint: '⌘↵ 下書きに追加 · 回答とまとめて送信',
    withdraw: '取り下げる',
    draftBadge: '未送信',
    hint: 'エージェントがメモをもとにノードを更新・追加すると、下の「反映済みメモ」に移ります。反映先のノードの詳細にも残ります。',
    archiveTitle: '反映済みメモ',
    archivedNote: (note) => `エージェント: ${note}`,
    archiveEmpty: 'まだ反映されたメモはありません。',
    appliedTo: '反映先',
  },
  agentRequest: {
    bannerTitle: 'エージェントへの依頼',
    open: 'エージェントに依頼',
    askLabel: 'エージェントにしてほしいこと',
    askPlaceholder: '例: 棄却が早い。本番のプールサイズを確かめてほしい',
    submit: '下書きに追加',
    cancel: '取り消し',
    withdraw: '依頼を取り下げる',
    handledHint: 'エージェントがグラフから読み取り、対応が済むと消えます。',
    draftTitle: '依頼の下書き',
    draftHint: '未送信 · ヘッダーの下書きトレイからエージェントへ送信できます。',
    draftBadge: '依頼未送信',
    discard: '破棄',
    requestedBy: (label) => `依頼: ${label}`,
    you: 'あなた',
    byHuman: 'あなたが書いたノード',
    objectiveAddedAsk: '目的を追加しました。読んで制約を守り、この目的に向けた仮説を立ててください。',
    objectiveFromTextAsk:
      'この目的で調査を始めました。内容を読み、完了条件や制約がはっきりしない点があれば案を出して確認してください。そのうえで、この目的に向けた仮説を立ててください。',
    objectiveChangedAsk: '目的を書き換えました。新しい目的と制約に照らして、下流のノードを見直してください。',
    answeredTitle: 'エージェントの回答',
    heldTitle: '決着まで保留中の依頼',
    heldOpenTitle: 'あわせてエージェントに頼んだこと',
    answeredBadge: '回答済み',
    answerEvidence: '根拠',
    evidenceWarnings: {
      none: '根拠のノードがありません。決着させる前に回答を確かめてください。',
      self: '根拠に挙がっているのはこのノードだけです。',
      stale: '根拠に、見直し待ちか撤回されたノードがあります。',
      old: '質問の後に追加や更新された根拠がありません。',
    },
    settleSectionTitle: '決着待ちの回答',
    settle: '決着',
    sendBack: '差し戻す',
    sendBackLabel: '回答に足りない点',
    sendBackPlaceholder: '例: 本番環境ではまだ確かめていない',
    sendBackSubmit: '差し戻す',
    answeredHint: '回答で足りれば決着、足りなければ差し戻してください。',
    questionHint: 'エージェントが結論と根拠を添えて答えます。読んで決着させるか、差し戻してください。',
  },
  drafts: {
    title: '下書き',
    sectionTitle: '下書きあり',
    button: (n) => (n > 0 ? `下書き (未送信 ${n} 件)` : '下書き'),
    hint: 'メモ・依頼・回答は、送信するまでここに一時保存されます。送信するとエージェントへまとめて届きます。',
    sendAll: (n) => `${n} 件をまとめて送信`,
    notifyAfterSend: 'エージェントに通知',
    discard: '破棄',
    discardedAnswer: (nodeId) => `${nodeId} の回答の下書きを破棄しました`,
    discardedRequest: (nodeId) => `${nodeId} の依頼の下書きを破棄しました`,
    discardedMemo: (excerpt) => `メモの下書き「${excerpt}」を破棄しました`,
    undoStale: '新しい回答や依頼があるため、元に戻せません',
    undo: '元に戻す',
    memo: 'メモ',
    pill: (n) => `${n} 件`,
  },
  crossRef: {
    open: (title, nodeId) => (nodeId ? `「${title}」の ${nodeId} を開く` : `「${title}」を開く`),
    archived: 'アーカイブ済みの調査',
    openHint: 'クリックで調査を開いて移動',
  },
  awaitingHuman: {
    badge: '要対応',
    sectionTitle: '要対応',
    bannerTitle: 'あなたの対応待ち',
    count: (n) => `未回答の質問: ${n} 件`,
    newAsks: (n) => `確認済みにした後に出た質問: ${n} 件`,
    replacedAsks: (n) => `確認済みにした後に入れ替わった質問: ${n} 件`,
    archivedAsksTitle: 'アーカイブ済みの要対応',
    asksCollapse: '畳む',
    asksExpand: '開く',
    requestedBy: (who) => `依頼元: ${who}`,
    answeredBadge: 'エージェント待ち',
    agentTurnFor: (elapsed) => `エージェント待ち (${elapsed})`,
    waitingOn: (target) => `${target} 待ち`,
    waiting: '他の調査待ち',
    stalledFor: (elapsed) => `停滞 (${elapsed})`,
    stalledSectionTitle: '停滞している調査',
    nextStepFor: (elapsed) => `次の指示が必要: エージェントは手を止めていますが、調査はまだ進行中です (${elapsed})`,
    nextStepSectionTitle: '次の指示が必要',
    answeredBannerTitle: 'エージェントの処理待ち',
    answeredSectionTitle: 'エージェント待ち',
    reviewSectionTitle: 'レビュー待ち',
    answerLabel: 'あなたの回答',
    recommended: '推奨',
    answerPlaceholder: '回答や理由を Markdown で入力',
    pickAny: '当てはまるものをすべて選べます',
    noOption: 'テキストで回答',
    respond: '回答する',
    decline: '見送る',
    outcome: { respond: '回答', decline: '見送り' },
    respondedBy: (who) => `対応者: ${who}`,
    answeredHint: 'エージェントがグラフから読み取り、処理が済むと消えます。',
    clear: '依頼を解除',
    draftTitle: '未送信の回答',
    draftHint: 'ここで送信、またはヘッダーの「下書き」から一括送信できます。',
    draftBadge: '回答下書き',
    discard: '下書きを破棄',
    dismiss: '通知せず閉じる',
    dismissHint: 'エージェントに知らせずに閉じる',
    saveDraft: '下書き保存',
    saveDraftHint: 'エージェントに通知せず下書きとして保存',
    submitHint: '⌘↵ 回答 · ⇧⌘↵ 下書き保存',
    editDraft: '編集',
    sendDraft: '送信',
    editingDraft: '下書きを編集中',
    cancelEdit: 'キャンセル',
    sentNotTold: '回答を送信しました。エージェントに通知するには、このページでログインしてください。',
    addToDraft: '下書きに追加',
    addToDraftHint: '最後の質問に回答すると、まとめて送信されます',
    remainingHint: (n) => `⌘↵ 下書きに追加 · あと ${n} 件でまとめて送信`,
  },
  requestHistory: {
    title: '過去の依頼',
    turn: { human: 'あなたへの依頼', agent: 'エージェントへの依頼' },
    replaced: '置き換え',
    unanswered: '回答なし',
    dismissed: '通知せず終了',
    dismissedHint: 'エージェントに知らせずに閉じた質問です',
    restore: '元に戻す',
    restoreHint: 'この質問を元の状態で開き直す',
    ended: (time) => `${time} に完了`,
    result: '結果',
    noResult: '結果の記録なしで完了',
  },
  prGate: {
    passed: 'PR の関門を通過',
    stopped: 'PR の関門でブロック',
    checks: '申告された検査',
    notApplicable: '対象外',
    notApplicableHint: '対象外',
    missing: '不足',
    miss: '関門が見落としたこと',
    flag: '見落としを記録',
    flagHint: '検査をすり抜けたことを記録します。エージェントに、修正と検査の提案を依頼します',
    flagPlaceholder: '検査が見落としたことは何ですか',
    cancel: 'キャンセル',
  },
  proxyAnswer: {
    label: (who) => `${who} が代わりに回答`,
    basis: '根拠',
    keep: 'そのままにする',
    keepHint: 'この回答を確認済みにして、そのまま残す',
    kept: '確認して残した回答です',
    overturn: '覆す',
    overturnHint: '自分の回答に置き換える。エージェントに伝わります',
    overturned: (answer) => `置き換えた代行の回答: ${answer}`,
  },
};

export const MESSAGES: Record<Locale, Messages> = { ja, en };
