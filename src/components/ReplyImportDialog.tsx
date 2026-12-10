import { AlertTriangle, Check, ClipboardPaste, Copy, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nContext.tsx";
import { postJson, recordUiUse } from "../sse/http.ts";
import { workspacePaths } from "../sse/protocol.ts";
import { copyTextToClipboard } from "./clipboard.ts";
import { showToast } from "./CopyIdsMenu.tsx";
import { IconButton } from "./IconButton.tsx";
import { advanceMarkdownCheckpoint } from "./markdownCheckpoint.ts";

const AGENT_KEY = "verigraph.mdReply.agent";

/** What `POST …/graph/reply` answers; see `server/replyImport.ts`. */
type ReplyResult =
  | {
      ok: true;
      applied: boolean;
      changes: {
        index: number;
        op: string;
        nodeId: string;
        kind: string;
        title: string;
        status?: string;
        duplicate?: boolean;
      }[];
      version: number;
      previousVersion?: number;
    }
  | {
      ok: false;
      problems: { index?: number; message: string }[];
      fixRequest: string;
    };

function readAgent(): string {
  try {
    return window.localStorage.getItem(AGENT_KEY) ?? "";
  } catch {
    return "";
  }
}

export interface ReplyImportDialogProps {
  projectId: string;
  investigationId: string;
  onClose: () => void;
}

/** Takes a chat-only agent's reply to an exported investigation, shows what it would change, and writes it on Apply. */
export function ReplyImportDialog({
  projectId,
  investigationId,
  onClose,
}: ReplyImportDialogProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [text, setText] = useState("");
  const [agent, setAgent] = useState(readAgent);
  const [result, setResult] = useState<ReplyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const send = async (apply: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      window.localStorage.setItem(AGENT_KEY, agent.trim());
    } catch {
      // Storage can be unavailable in private browsing; ignore.
    }
    try {
      const res = await postJson<ReplyResult>(
        workspacePaths.graphReply(projectId, investigationId),
        { text, apply, agent: agent.trim() || undefined },
      );
      if (!apply)
        recordUiUse({ projectId, investigationId }, "markdown-reply", "open");
      if (res.ok && res.applied) {
        recordUiUse({ projectId, investigationId }, "markdown-reply", "use");
        // The next diff should not echo the reply back, but must keep what others wrote since the last copy.
        if (res.previousVersion !== undefined)
          advanceMarkdownCheckpoint(
            projectId,
            investigationId,
            res.version,
            res.previousVersion,
          );
        showToast(t.workspace.replyApplied(res.changes.length));
        dialogRef.current?.close();
        return;
      }
      setResult(res);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : t.workspace.replyFailed,
      );
    } finally {
      setBusy(false);
    }
  };

  const copyFixRequest = async (fixRequest: string) => {
    if (await copyTextToClipboard(fixRequest))
      setNotice(t.workspace.fixRequestCopied);
  };

  return (
    <dialog
      ref={dialogRef}
      className="md-preview-dialog reply-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
    >
      <div className="md-preview-body">
        <div className="md-preview-head">
          <h2 id={titleId} className="md-preview-title">
            {t.workspace.pasteReply}
          </h2>
          <IconButton
            size="xs"
            className="header-icon-btn md-preview-close"
            label={t.workspace.closeMarkdownPreview}
            onClick={() => dialogRef.current?.close()}
          >
            <X className="icon-xs" aria-hidden />
          </IconButton>
        </div>
        <p className="md-export-hint reply-hint">
          {t.workspace.pasteReplyHint}
        </p>
        <label className="reply-agent">
          <span>{t.workspace.replyAgent}</span>
          <input
            type="text"
            value={agent}
            maxLength={60}
            placeholder={t.workspace.replyAgentPlaceholder}
            onChange={(e) => setAgent(e.target.value)}
          />
        </label>
        <textarea
          className="md-preview-textarea"
          spellCheck={false}
          aria-label={t.workspace.replyText}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
          }}
        />
        {result && !result.ok && (
          <div className="reply-problems" role="alert">
            <p>
              <AlertTriangle className="icon-xs" aria-hidden />
              {t.workspace.replyProblems}
            </p>
            <ul>
              {result.problems.map((p, i) => (
                <li key={i}>
                  {p.index
                    ? t.workspace.replyOperation(p.index, p.message)
                    : p.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        {result?.ok && (
          <div className="reply-changes" role="status">
            <p>
              {result.changes.length
                ? t.workspace.replyChanges(result.changes.length)
                : t.workspace.replyNoChanges}
            </p>
            <ul>
              {result.changes.map((c) => (
                <li key={c.index}>
                  <span className="reply-change-op">
                    {c.op === "update_hypothesis_status"
                      ? t.workspace.replyStatusChange(c.status ?? "")
                      : t.workspace.replyAdd}
                  </span>{" "}
                  <span className="reply-change-id">{c.nodeId}</span> {c.title}
                  {c.duplicate && (
                    <span className="reply-change-dup">
                      <AlertTriangle className="icon-xs" aria-hidden />
                      {t.workspace.replyDuplicate}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {notice && (
          <p className="md-preview-notice" role="status" aria-live="polite">
            {notice}
          </p>
        )}
        <div className="md-preview-foot">
          {result && !result.ok && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void copyFixRequest(result.fixRequest)}
            >
              <Copy className="icon-xs" aria-hidden />
              {t.workspace.copyFixRequest}
            </button>
          )}
          <button
            type="button"
            className="btn btn-quiet"
            disabled={busy || !text.trim()}
            onClick={() => void send(false)}
          >
            <ClipboardPaste className="icon-xs" aria-hidden />
            {t.workspace.checkReply}
          </button>
          {!(result && !result.ok) && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !result?.ok || result.changes.length === 0}
              onClick={() => void send(true)}
            >
              <Check className="icon-xs" aria-hidden />
              {t.workspace.applyReply}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
