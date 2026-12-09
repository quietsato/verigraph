import { Copy, Download, FileText } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import type { HypothesisGraph } from '../domain/types.ts';
import { exportGraphToMarkdown, type MarkdownDetailLevel } from '../domain/exportMarkdown.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { Messages } from '../i18n/messages.ts';
import { postJson } from '../sse/http.ts';
import { UI_USE_API_PATH, workspacePaths, type UiUseRequest } from '../sse/protocol.ts';
import { openMenuAt, showToast } from './CopyIdsMenu.tsx';
import { IconButton } from './IconButton.tsx';

const DETAIL_KEY = 'verigraph.mdExport.detail';
const MERMAID_KEY = 'verigraph.mdExport.mermaid';

export interface MarkdownExportPrefs {
  detailLevel: MarkdownDetailLevel;
  includeMermaid: boolean;
}

export function readMarkdownExportPrefs(): MarkdownExportPrefs {
  try {
    const rawDetail = window.localStorage.getItem(DETAIL_KEY);
    const rawMermaid = window.localStorage.getItem(MERMAID_KEY);
    return {
      detailLevel: rawDetail === 'full' ? 'full' : 'summary',
      includeMermaid: rawMermaid !== '0',
    };
  } catch {
    return { detailLevel: 'summary', includeMermaid: true };
  }
}

function saveMarkdownExportPrefs(prefs: MarkdownExportPrefs): void {
  try {
    window.localStorage.setItem(DETAIL_KEY, prefs.detailLevel);
    window.localStorage.setItem(MERMAID_KEY, prefs.includeMermaid ? '1' : '0');
  } catch {
    // Storage can be unavailable in private browsing; ignore.
  }
}

function recordMarkdownExportKpi(projectId: string, investigationId: string, action: UiUseRequest['action']): void {
  const body: UiUseRequest = { projectId, investigationId, variant: 'markdown-export', action };
  void postJson(UI_USE_API_PATH, body).catch(() => {
    // 404 when KPI records are disabled on the server; ignore.
  });
}

function safeFilename(investigationId: string): string {
  const clean = investigationId.replace(/[^A-Za-z0-9._-]/g, '_');
  return `${clean || 'investigation'}.md`;
}

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function hidePopoverSafely(el: HTMLElement | null): void {
  if (el?.matches(':popover-open')) el.hidePopover();
}

/** Fetches and copies Markdown for any investigation from the sidebar menu, honoring saved export options. */
export async function copyInvestigationMarkdownFromServer(
  projectId: string,
  investigationId: string,
  t: Messages,
): Promise<void> {
  const prefs = readMarkdownExportPrefs();
  recordMarkdownExportKpi(projectId, investigationId, 'open');
  let markdown: string;
  try {
    const res = await fetch(
      workspacePaths.graphMarkdown(projectId, investigationId, {
        detail: prefs.detailLevel,
        mermaid: prefs.includeMermaid,
      }),
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    markdown = await res.text();
  } catch {
    showToast(t.workspace.fetchMarkdownFailed, 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(markdown);
    recordMarkdownExportKpi(projectId, investigationId, 'use');
    showToast(t.workspace.copiedMarkdown(markdown.length));
  } catch {
    showToast(t.workspace.copyMarkdownFromMenuFailed, 'error');
  }
}

export interface MarkdownExportControlProps {
  graph: HypothesisGraph;
  projectId: string;
  investigationId: string;
  title: string;
}

/**
 * Header button + popover beside the breadcrumb that exports the current
 * investigation DAG to structured Markdown (clipboard copy or `.md` download).
 */
export function MarkdownExportControl({ graph, projectId, investigationId, title }: MarkdownExportControlProps) {
  const { t } = useI18n();
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<MarkdownExportPrefs>(readMarkdownExportPrefs);

  const exported = useMemo(() => {
    if (!open) return null;
    return exportGraphToMarkdown(graph, {
      title,
      projectId,
      investigationId,
      detailLevel: prefs.detailLevel,
      includeMermaid: prefs.includeMermaid,
    });
  }, [open, graph, title, projectId, investigationId, prefs.detailLevel, prefs.includeMermaid]);

  const updatePrefs = (patch: Partial<MarkdownExportPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveMarkdownExportPrefs(next);
      return next;
    });
  };

  const handleCopy = async () => {
    const result =
      exported ??
      exportGraphToMarkdown(graph, {
        title,
        projectId,
        investigationId,
        detailLevel: prefs.detailLevel,
        includeMermaid: prefs.includeMermaid,
      });
    try {
      await navigator.clipboard.writeText(result.markdown);
      hidePopoverSafely(popoverRef.current);
      recordMarkdownExportKpi(projectId, investigationId, 'use');
      showToast(t.workspace.copiedMarkdown(result.charCount));
    } catch {
      showToast(t.workspace.copyMarkdownFailed, 'error');
    }
  };

  const handleDownload = () => {
    const result =
      exported ??
      exportGraphToMarkdown(graph, {
        title,
        projectId,
        investigationId,
        detailLevel: prefs.detailLevel,
        includeMermaid: prefs.includeMermaid,
      });
    const filename = safeFilename(investigationId);
    downloadTextFile(filename, result.markdown);
    hidePopoverSafely(popoverRef.current);
    recordMarkdownExportKpi(projectId, investigationId, 'use');
    showToast(t.workspace.downloadedMarkdown(filename));
  };

  return (
    <>
      <IconButton
        size="xs"
        className="ws-copy-ids ws-export-md"
        label={t.workspace.exportMarkdown}
        aria-haspopup="dialog"
        aria-controls={popoverId}
        aria-expanded={open}
        onClick={(e) => {
          if (open) {
            popoverRef.current?.hidePopover();
          } else if (popoverRef.current) {
            setOpen(true);
            const rect = e.currentTarget.getBoundingClientRect();
            openMenuAt(popoverRef.current, rect.left, rect.bottom + 6);
          }
        }}
      >
        <FileText className="icon-xs" aria-hidden />
      </IconButton>
      <div
        ref={popoverRef}
        id={popoverId}
        className="md-export-popover"
        role="dialog"
        aria-label={t.workspace.exportMarkdown}
        popover="auto"
        onToggle={(e) => {
          const isOpen = e.newState === 'open';
          setOpen(isOpen);
          if (isOpen) {
            setPrefs(readMarkdownExportPrefs());
            recordMarkdownExportKpi(projectId, investigationId, 'open');
          }
        }}
      >
        <div className="md-export-head">
          <span className="md-export-title">{t.workspace.exportMarkdown}</span>
          {exported && (
            <span className="md-export-stats">{t.workspace.exportMarkdownStats(exported.nodeCount, exported.charCount)}</span>
          )}
        </div>
        <div className="md-export-modes" role="radiogroup" aria-label={t.workspace.exportMarkdownDetail}>
          {(['summary', 'full'] as const).map((level) => {
            const active = prefs.detailLevel === level;
            return (
              <button
                key={level}
                type="button"
                role="radio"
                aria-checked={active}
                className={`md-export-mode${active ? ' is-active' : ''}`}
                onClick={() => updatePrefs({ detailLevel: level })}
              >
                {level === 'summary' ? t.workspace.exportMarkdownSummary : t.workspace.exportMarkdownFull}
              </button>
            );
          })}
        </div>
        <p className="md-export-hint">
          {prefs.detailLevel === 'summary' ? t.workspace.exportMarkdownSummaryHint : t.workspace.exportMarkdownFullHint}
        </p>
        <label className="md-export-check">
          <input
            type="checkbox"
            checked={prefs.includeMermaid}
            onChange={(e) => updatePrefs({ includeMermaid: e.target.checked })}
          />
          <span>{t.workspace.exportMarkdownMermaid}</span>
        </label>
        <div className="md-export-actions">
          <button type="button" className="btn btn-primary" onClick={() => void handleCopy()}>
            <Copy className="icon-xs" aria-hidden />
            {t.workspace.copyAsMarkdown}
          </button>
          <button type="button" className="btn btn-quiet" onClick={handleDownload}>
            <Download className="icon-xs" aria-hidden />
            {t.workspace.downloadMarkdown}
          </button>
        </div>
      </div>
    </>
  );
}
