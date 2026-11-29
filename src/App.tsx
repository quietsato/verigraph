import { useCallback, useEffect, useMemo, useState } from 'react';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { GitFork } from 'lucide-react';
import { SCENARIO_INCIDENT } from './agent/scenarioRunner';
import { SAMPLE_INCIDENT } from './data/sampleGraph';
import type { LayoutDirection } from './graph/direction';
import { applyFilter, computeStats, createDefaultFilter, type GraphFilter } from './graph/filter';
import { DagCanvas, FIT_VIEW_OPTIONS, type FocusRequest } from './components/DagCanvas';
import { EventLog } from './components/EventLog';
import { FilterBar } from './components/FilterBar';
import { InspectorPanel } from './components/InspectorPanel';
import { NodeRefProvider } from './components/NodeRefContext';
import { StreamControls } from './components/StreamBar';
import { StreamEmptyState } from './components/StreamEmptyState';
import { localizeEdge, localizeGraph, localizeNode, localizedSearchText } from './i18n/demoContent';
import { LanguageToggle, useI18n } from './i18n/I18nContext';
import { readModeFromUrl, writeModeToUrl, type StreamMode } from './sse/streamMode';
import { useGraphStream } from './sse/useGraphStream';

export function App() {
  return (
    <ReactFlowProvider>
      <Workbench />
    </ReactFlowProvider>
  );
}

function Workbench() {
  const { fitView } = useReactFlow();
  const { locale, t, content } = useI18n();
  const [mode, setMode] = useState<StreamMode>(() => readModeFromUrl());
  const { graph, stream, received, ignored, connection, status, error, busy, controls } = useGraphStream(mode);

  const [filter, setFilter] = useState<GraphFilter>(createDefaultFilter);
  const [direction, setDirection] = useState<LayoutDirection>('RIGHT');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [logOpen, setLogOpen] = useState(false);

  const stats = useMemo(() => computeStats(graph), [graph]);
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
  const nodeCount = Object.keys(graph.nodes).length;

  // Keep the selection across incremental updates; drop it only if the node is gone (e.g. after Reset).
  useEffect(() => {
    if (selectedId && !Object.hasOwn(graph.nodes, selectedId)) setSelectedId(null);
  }, [graph, selectedId]);

  const handleModeChange = useCallback((next: StreamMode) => {
    setMode(next);
    writeModeToUrl(next);
  }, []);

  const handleFitView = useCallback(() => void fitView(FIT_VIEW_OPTIONS), [fitView]);

  /**
   * Selecting from a node reference (inspector, event log) also asks the canvas
   * to center on the node. The nonce re-triggers the jump for an already selected node.
   */
  const jumpToNode = useCallback((id: string) => {
    setSelectedId(id);
    setFocusRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const incident = mode === 'static' ? SAMPLE_INCIDENT : SCENARIO_INCIDENT;
  const streaming = mode !== 'static';
  const ready = status !== null && !busy && (mode === 'mock' || connection === 'connected');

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
          <span className="header-sep" aria-hidden />
          <div className="incident">
            <span className="incident-id">{incident.id}</span>
            <span className="incident-title" title={content(incident.title)}>
              {content(incident.title)}
            </span>
          </div>
        </div>

        <StreamControls
          mode={mode}
          connection={connection}
          status={status}
          controls={controls}
          busy={busy}
          error={error}
          received={received}
          ignored={ignored}
          version={graph.version}
          lastSeq={stream.lastSeq}
          logOpen={logOpen}
          onModeChange={handleModeChange}
          onToggleLog={() => setLogOpen((open) => !open)}
        />
        <span className="header-sep" aria-hidden />
        <LanguageToggle />
      </header>

      <FilterBar
        filter={filter}
        stats={stats}
        visibleCount={visible.nodes.length}
        direction={direction}
        onFilterChange={setFilter}
        onDirectionChange={setDirection}
        onFitView={handleFitView}
        onReset={() => setFilter(createDefaultFilter())}
      />

      <NodeRefProvider graph={displayGraph} visibleIds={visibleIds} jumpTo={jumpToNode}>
        <main className="app-main">
          <div className="canvas-column">
            <DagCanvas
              nodes={visible.nodes}
              edges={visible.edges}
              direction={direction}
              selectedId={selectedId}
              focusRequest={focusRequest}
              onSelect={setSelectedId}
              hideEmptyHint={streaming && nodeCount === 0}
            />
            {streaming && nodeCount === 0 && (
              <StreamEmptyState
                mode={mode}
                ready={ready}
                total={status?.progress.total ?? 0}
                incidentId={incident.id}
                controls={controls}
                onSwitchToStatic={() => handleModeChange('static')}
              />
            )}
            {streaming && logOpen && (
              <EventLog
                events={stream.recentEvents}
                received={received}
                ignored={ignored}
                version={graph.version}
                lastSeq={stream.lastSeq}
                selectedId={selectedId}
                onSelectNode={jumpToNode}
                onClose={() => setLogOpen(false)}
              />
            )}
          </div>
          <InspectorPanel
            graph={displayGraph}
            stats={stats}
            selectedId={selectedId}
            visibleIds={visibleIds}
            onSelect={setSelectedId}
          />
        </main>
      </NodeRefProvider>
    </div>
  );
}
