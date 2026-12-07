import { SquareArrowOutUpRight } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { postJson } from '../sse/http.ts';
import { workspacePaths, type AgentFocusResponse } from '../sse/protocol.ts';
import { showToast } from './CopyIdsMenu.tsx';
import { IconButton } from './IconButton.tsx';

/** Moves herdr to the terminal of the open investigation's assignee, to talk to it there. */
export function HeaderFocusAgent({ projectId, investigationId }: { projectId: string; investigationId: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const focus = () => {
    setBusy(true);
    postJson<AgentFocusResponse>(workspacePaths.agentFocus(projectId, investigationId))
      .then((r) => showToast(t.herdr.focused(r.raised), 'sent'))
      .catch((error: unknown) => showToast(t.herdr.focusFailed(error instanceof Error ? error.message : String(error)), 'error'))
      .finally(() => setBusy(false));
  };
  return (
    <IconButton className="header-icon-btn" label={t.herdr.focus} disabled={busy} onClick={focus}>
      {/* Leaves the page for another app; the terminal icon already opens the in-page agent screen. */}
      <SquareArrowOutUpRight />
    </IconButton>
  );
}
