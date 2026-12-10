import { Bot, Check, ClipboardPaste, Copy, Download, Eye, FileText, GitCompare, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { HypothesisGraph } from '../domain/types.ts';
import { exportGraphToMarkdown, type MarkdownDetailLevel } from '../domain/exportMarkdown.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { Messages } from '../i18n/messages.ts';
import { postJson } from '../sse/http.ts';
import { UI_USE_API_PATH, workspacePaths, type UiUseRequest } from '../sse/protocol.ts';
import { copyTextToClipboard } from './clipboard.ts';
import { openMenuAt, showToast } from './CopyIdsMenu.tsx';
import { IconButton } from './IconButton.tsx';
import { advanceMarkdownCheckpoint, readMarkdownCheckpoint } from './markdownCheckpoint.ts';
import { ReplyImportDialog } from './ReplyImportDialog.tsx';

const DETAIL_KEY = 'verigraph.mdExport.detail';
const MERMAID_KEY = 'verigraph.mdExport.mermaid';
const REPLY_KEY = 'verigraph.mdExport.reply';

export interface MarkdownExportPrefs {
  detailLevel: MarkdownDetailLevel;
  includeMermaid: boolean;
  replyGuide: boolean;
}

export function readMarkdownExportPrefs(): MarkdownExportPrefs {
  try {
    const rawDetail = window.localStorage.getItem(DETAIL_KEY);
    const rawMermaid = window.localStorage.getItem(MERMAID_KEY);
    return {
      detailLevel: rawDetail === 'full' ? 'full' : 'summary',
      includeMermaid: rawMermaid !== '0',
      replyGuide: window.localStorage.getItem(REPLY_KEY) === '1',
    };
  } catch {
    return { detailLevel: 'summary', includeMermaid: true, replyGuide: false };
  }
}

function saveMarkdownExportPrefs(prefs: MarkdownExportPrefs): void {
  try {
    window.localStorage.setItem(DETAIL_KEY, prefs.detailLevel);
    window.localStorage.setItem(MERMAID_KEY, prefs.includeMermaid ? '1' : '0');
    window.localStorage.setItem(REPLY_KEY, prefs.replyGuide ? '1' : '0');
  } catch {
    // Storage can be unavailable in private browsing; ignore.
  }
}

function recordMarkdownExportKpi(
  projectId: string,
  investigationId: string,
  action: UiUseRequest['action'],
  variant: UiUseRequest['variant'] = 'markdown-export',
  extra?: Pick<UiUseRequest, 'chars' | 'fullChars'>,
): void {
  const body: UiUseRequest = { projectId, investigationId, variant, action, ...extra };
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
  let version: number;
  try {
    const res = await fetch(
      workspacePaths.graphMarkdown(projectId, investigationId, {
        detail: prefs.detailLevel,
        mermaid: prefs.includeMermaid,
        reply: prefs.replyGuide,
      }),
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    markdown = await res.text();
    version = Number(res.headers.get('X-Verigraph-Version') ?? NaN);
  } catch {
    showToast(t.workspace.fetchMarkdownFailed, 'error');
    return;
  }
  const copied = await copyTextToClipboard(markdown);
  if (copied) {
    recordMarkdownExportKpi(projectId, investigationId, 'use');
    if (Number.isInteger(version)) advanceMarkdownCheckpoint(projectId, investigationId, version);
    showToast(t.workspace.copiedMarkdown(markdown.length));
  } else {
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
 * investigation DAG to structured Markdown (clipboard copy with non-HTTPS
 * fallback, raw-text preview dialog, or `.md` download).
 */
export function MarkdownExportControl({ graph, projectId, investigationId, title }: MarkdownExportControlProps) {
  const { t } = useI18n();
  const popoverRef = useRef<HTMLDivElement>(null);
  const previewDialogRef = useRef<HTMLDialogElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const selectOnOpenRef = useRef(false);
  const backdropPointerDownRef = useRef(false);
  const popoverId = useId();
  const previewTitleId = useId();
  const [open, setOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<{ message: string; copied?: boolean } | null>(null);
  const [prefs, setPrefs] = useState<MarkdownExportPrefs>(readMarkdownExportPrefs);
  const [replyOpen, setReplyOpen] = useState(false);
  const [checkpoint, setCheckpoint] = useState<number | null>(null);
  /** The diff since `checkpoint`; null while there is none to offer. */
  const [diff, setDiff] = useState<{ markdown: string; changes: number; fullChars: number; version: number } | null>(null);

  useEffect(() => {
    if (!open || checkpoint === null) {
      setDiff(null);
      return;
    }
    let live = true;
    const url = workspacePaths.graphMarkdown(projectId, investigationId, { detail: prefs.detailLevel, mermaid: prefs.includeMermaid, reply: prefs.replyGuide, since: checkpoint });
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const markdown = await res.text();
        if (!live) return;
        setDiff({
          markdown,
          changes: Number(res.headers.get('X-Verigraph-Delta-Changes') ?? 0),
          fullChars: Number(res.headers.get('X-Verigraph-Full-Chars') ?? 0),
          version: Number(res.headers.get('X-Verigraph-Version') ?? NaN),
        });
      })
      // 409 when the history no longer reaches the checkpoint: only the full copy is offered.
      .catch(() => live && setDiff(null));
    return () => {
      live = false;
    };
  }, [open, checkpoint, graph.version, projectId, investigationId, prefs.detailLevel, prefs.includeMermaid, prefs.replyGuide]);

  const exported = useMemo(() => {
    if (!open && !previewOpen) return null;
    return exportGraphToMarkdown(graph, {
      title,
      projectId,
      investigationId,
      detailLevel: prefs.detailLevel,
      includeMermaid: prefs.includeMermaid,
      replyGuide: prefs.replyGuide,
    });
  }, [open, previewOpen, graph, title, projectId, investigationId, prefs.detailLevel, prefs.includeMermaid, prefs.replyGuide]);

  const computeMarkdown = () =>
    exported ??
    exportGraphToMarkdown(graph, {
      title,
      projectId,
      investigationId,
      detailLevel: prefs.detailLevel,
      includeMermaid: prefs.includeMermaid,
      replyGuide: prefs.replyGuide,
    });

  useEffect(() => {
    if (!previewOpen) return;
    const dialog = previewDialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    if (selectOnOpenRef.current) {
      selectOnOpenRef.current = false;
      window.requestAnimationFrame(() => selectAllPreviewText());
    }
  }, [previewOpen]);

  useEffect(() => {
    if (!previewNotice) return;
    const timer = window.setTimeout(() => setPreviewNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [previewNotice]);

  const selectAllPreviewText = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.select();
    el.setSelectionRange(0, el.value.length);
  };

  const openPreview = (selectAll = false, initialNotice?: string) => {
    hidePopoverSafely(popoverRef.current);
    selectOnOpenRef.current = selectAll;
    setPreviewNotice(initialNotice ? { message: initialNotice } : null);
    setPreviewOpen(true);
  };

  const closePreview = () => {
    const dialog = previewDialogRef.current;
    if (dialog?.open) dialog.close();
    setPreviewNotice(null);
    setPreviewOpen(false);
  };

  const updatePrefs = (patch: Partial<MarkdownExportPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveMarkdownExportPrefs(next);
      return next;
    });
  };

  const handleCopy = async (fromPreview = false, asDiff = false) => {
    const result = asDiff && diff ? { markdown: diff.markdown, charCount: diff.markdown.length } : computeMarkdown();
    const copied = await copyTextToClipboard(result.markdown);
    if (copied) {
      recordMarkdownExportKpi(projectId, investigationId, 'use');
      if (diff && diff.changes > 0 && !fromPreview) {
        recordMarkdownExportKpi(projectId, investigationId, 'open', 'markdown-diff');
        if (asDiff) recordMarkdownExportKpi(projectId, investigationId, 'use', 'markdown-diff', { chars: diff.markdown.length, fullChars: diff.fullChars });
      }
      const version = asDiff && diff && Number.isInteger(diff.version) ? diff.version : graph.version;
      advanceMarkdownCheckpoint(projectId, investigationId, version);
      setCheckpoint(version);
      const msg = asDiff && diff ? t.workspace.copiedMarkdownDiff(diff.markdown.length, diff.fullChars) : t.workspace.copiedMarkdown(result.charCount);
      if (fromPreview) {
        setPreviewNotice({ message: msg, copied: true });
      } else {
        hidePopoverSafely(popoverRef.current);
        showToast(msg);
      }
    } else if (fromPreview) {
      selectAllPreviewText();
      setPreviewNotice({ message: t.workspace.copyFallbackOpened });
    } else {
      openPreview(true, t.workspace.copyFallbackOpened);
    }
  };

  const handleDownload = (fromPreview = false) => {
    const result = computeMarkdown();
    const filename = safeFilename(investigationId);
    downloadTextFile(filename, result.markdown);
    recordMarkdownExportKpi(projectId, investigationId, 'use');
    const msg = t.workspace.downloadedMarkdown(filename);
    if (fromPreview) {
      setPreviewNotice({ message: msg });
    } else {
      hidePopoverSafely(popoverRef.current);
      showToast(msg);
    }
  };

  const renderModeControls = () => (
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
  );

  const renderReplyCheck = (className: string) => (
    <label className={className}>
      <input type="checkbox" checked={prefs.replyGuide} onChange={(e) => updatePrefs({ replyGuide: e.target.checked })} />
      <Bot className="icon-xs" aria-hidden />
      <span>{t.workspace.exportMarkdownReply}</span>
    </label>
  );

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
            hidePopoverSafely(popoverRef.current);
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
            setCheckpoint(readMarkdownCheckpoint(projectId, investigationId));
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
        {renderModeControls()}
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
        {renderReplyCheck('md-export-check')}
        {prefs.replyGuide && <p className="md-export-hint md-export-reply-hint">{t.workspace.exportMarkdownReplyHint}</p>}
        <div className="md-export-actions">
          {diff ? (
            <div className="md-export-copies">
              <button type="button" className="btn btn-primary" disabled={diff.changes === 0} onClick={() => void handleCopy(false, true)}>
                <GitCompare className="icon-xs" aria-hidden />
                {diff.changes === 0 ? t.workspace.noMarkdownChanges : t.workspace.copyMarkdownDiff(diff.changes)}
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => void handleCopy(false)}>
                <Copy className="icon-xs" aria-hidden />
                {t.workspace.copyMarkdownFull}
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => void handleCopy(false)}>
              <Copy className="icon-xs" aria-hidden />
              {t.workspace.copyAsMarkdown}
            </button>
          )}
          <div className="md-export-secondary">
            <button type="button" className="btn btn-quiet" onClick={() => openPreview(false)}>
              <Eye className="icon-xs" aria-hidden />
              {t.workspace.viewAsMarkdown}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => handleDownload(false)}>
              <Download className="icon-xs" aria-hidden />
              {t.workspace.downloadMarkdown}
            </button>
          </div>
          {prefs.replyGuide && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                hidePopoverSafely(popoverRef.current);
                setReplyOpen(true);
              }}
            >
              <ClipboardPaste className="icon-xs" aria-hidden />
              {t.workspace.pasteReply}
            </button>
          )}
        </div>
      </div>
      <dialog
        ref={previewDialogRef}
        className="md-preview-dialog"
        aria-labelledby={previewTitleId}
        onClose={() => {
          setPreviewNotice(null);
          setPreviewOpen(false);
        }}
        onPointerDown={(e) => {
          backdropPointerDownRef.current = e.target === previewDialogRef.current;
        }}
        onClick={(e) => {
          if (backdropPointerDownRef.current && e.target === previewDialogRef.current) closePreview();
          backdropPointerDownRef.current = false;
        }}
      >
        <div className="md-preview-body">
          <div className="md-preview-head">
            <div className="md-preview-head-text">
              <h2 id={previewTitleId} className="md-preview-title">
                {t.workspace.exportMarkdown}
              </h2>
              {exported && (
                <span className="md-export-stats">{t.workspace.exportMarkdownStats(exported.nodeCount, exported.charCount)}</span>
              )}
            </div>
            <IconButton size="xs" className="header-icon-btn md-preview-close" label={t.workspace.closeMarkdownPreview} onClick={closePreview}>
              <X className="icon-xs" aria-hidden />
            </IconButton>
          </div>
          <div className="md-preview-controls">
            {renderModeControls()}
            <label className="md-export-check md-preview-check">
              <input
                type="checkbox"
                checked={prefs.includeMermaid}
                onChange={(e) => updatePrefs({ includeMermaid: e.target.checked })}
              />
              <span>{t.workspace.exportMarkdownMermaid}</span>
            </label>
            {renderReplyCheck('md-export-check md-preview-check')}
          </div>
          <textarea
            ref={textareaRef}
            className="md-preview-textarea"
            readOnly
            spellCheck={false}
            aria-label={t.workspace.exportMarkdown}
            value={exported?.markdown ?? ''}
          />
          {previewNotice && (
            <p className="md-preview-notice" role="status" aria-live="polite">
              {previewNotice.message}
            </p>
          )}
          <div className="md-preview-foot">
            <button type="button" className="btn btn-quiet" onClick={selectAllPreviewText}>
              {t.workspace.selectAllMarkdown}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => handleDownload(true)}>
              <Download className="icon-xs" aria-hidden />
              {t.workspace.downloadMarkdown}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void handleCopy(true)}>
              {previewNotice?.copied ? <Check className="icon-xs" aria-hidden /> : <Copy className="icon-xs" aria-hidden />}
              {t.workspace.copyAsMarkdown}
            </button>
          </div>
        </div>
      </dialog>
      {replyOpen && <ReplyImportDialog projectId={projectId} investigationId={investigationId} onClose={() => setReplyOpen(false)} />}
    </>
  );
}
