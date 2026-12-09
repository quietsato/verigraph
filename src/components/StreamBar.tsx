import { useEffect, useId, useRef, useState } from 'react';
import { Copy, Download, LogOut, RotateCw, Server, ServerOff } from 'lucide-react';
import { SERVER_INFO_PATH, SERVER_UPDATE_PATH, type ScenarioStatus, type ServerInfo, type ServerUpdateResult } from '../sse/protocol.ts';
import { postJson, requestJson } from '../sse/http.ts';
import { logOut } from '../sse/agentAuth.ts';
import type { StreamConnection } from '../sse/useGraphStream.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { IconButton } from './IconButton.tsx';
import { openMenuAt, showToast } from './CopyIdsMenu.tsx';
import { TrustedNetworkRows } from './TrustedNetworks.tsx';

/** The `tone-*` class that colors a connection state, in the header and the picture-in-picture window alike. */
export const CONNECTION_TONE: Record<StreamConnection, 'ok' | 'warn' | 'error'> = {
  connected: 'ok',
  connecting: 'warn',
  reconnecting: 'warn',
  disconnected: 'error',
};

/** The `git describe` of the code this page was built from; empty in the dev server. */
const PAGE_VERSION: string = import.meta.env.VITE_APP_VERSION ?? '';

interface SourceControlProps {
  connection: StreamConnection;
  status: ScenarioStatus | null;
  error: string | null;
  version: number;
  lastSeq: number;
}

/**
 * The app-level part of the header: a server icon whose color and shape show the connection
 * state, opening a popover with the server's details. Playback lives in the canvas dock,
 * the follow and slow toggles in the canvas controls, events in the side panel.
 */
export function SourceControl({ connection, status, error, version, lastSeq }: SourceControlProps) {
  const { t, locale } = useI18n();
  const tone = CONNECTION_TONE[connection];
  const state = t.stream.connection[connection];
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<ServerInfo>();
  const [updating, setUpdating] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  // The UI is served by the same server that takes MCP requests, so the page origin is the server URL.
  const serverUrl = typeof window === 'undefined' ? '' : window.location.origin;
  const mcpUrl = `${serverUrl}/mcp`;
  const fetchInfo = () =>
    requestJson<ServerInfo>(SERVER_INFO_PATH)
      .then(setInfo)
      .catch(() => setInfo(undefined));
  // A restarted server, e.g. after `npm start` pulled an update, reconnects the stream, so this catches a new version.
  useEffect(() => {
    if (connection === 'connected') void fetchInfo();
  }, [connection]);
  const stale = Boolean(PAGE_VERSION && info?.version && PAGE_VERSION !== info.version);

  const update = () => {
    setUpdating(true);
    postJson<ServerUpdateResult>(SERVER_UPDATE_PATH)
      .then((result) => showToast(t.stream.server.updateResult(result), result.status === 'error' ? 'error' : undefined))
      .catch((failure: unknown) => showToast(failure instanceof Error ? failure.message : String(failure), 'error'))
      .finally(() => setUpdating(false));
  };

  const copyMcpUrl = async () => {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      showToast(t.stream.server.copiedMcpUrl);
    } catch {
      // Clipboard can be unavailable (insecure context); fail quietly.
    }
  };

  return (
    <div className="header-controls">
      <IconButton
        className={`header-icon-btn server-status tone-${tone}${stale ? ' is-stale' : ''}`}
        label={stale ? t.stream.server.staleButton(state) : t.stream.server.button(state)}
        aria-haspopup="dialog"
        aria-controls={popoverId}
        aria-expanded={open}
        onClick={(e) => {
          if (open) popoverRef.current?.hidePopover();
          else if (popoverRef.current) {
            const r = e.currentTarget.getBoundingClientRect();
            openMenuAt(popoverRef.current, r.left, r.bottom + 4);
          }
        }}
      >
        {tone === 'error' ? <ServerOff /> : <Server />}
      </IconButton>
      <div
        ref={popoverRef}
        id={popoverId}
        className="server-popover"
        role="dialog"
        aria-label={t.stream.server.title}
        popover="auto"
        onToggle={(e) => {
          setOpen(e.newState === 'open');
          if (e.newState === 'open') void fetchInfo();
        }}
      >
        <p className="server-popover-title">{t.stream.server.title}</p>
        <dl className="server-popover-list">
          <dt>{t.stream.server.status}</dt>
          <dd className={`server-popover-state tone-${tone}`} role="status">
            <span className={`conn-dot tone-${tone} ${status?.playing ? 'is-pulsing' : ''}`} aria-hidden />
            {state}
          </dd>
          {info?.version && (
            <>
              <dt>{t.stream.server.version}</dt>
              <dd className="server-popover-value">{info.version}</dd>
            </>
          )}
          {stale && (
            <>
              <dt>{t.stream.server.pageVersion}</dt>
              <dd className="server-popover-value server-popover-stale">
                {PAGE_VERSION}
                <IconButton className="header-icon-btn" size="xs" label={t.stream.server.reload} onClick={() => window.location.reload()}>
                  <RotateCw className="icon-xs" />
                </IconButton>
              </dd>
            </>
          )}
          {info && (
            <>
              <dt>{t.stream.server.startedAt}</dt>
              <dd className="server-popover-value">
                <time dateTime={info.startedAt}>{new Date(info.startedAt).toLocaleString(locale)}</time>
              </dd>
            </>
          )}
          <dt>{t.stream.server.serverUrl}</dt>
          <dd className="server-popover-value">{serverUrl}</dd>
          <dt>{t.stream.server.mcpUrl}</dt>
          <dd className="server-popover-value">
            {mcpUrl}
            <IconButton className="header-icon-btn" size="xs" label={t.stream.server.copyMcpUrl} onClick={() => void copyMcpUrl()}>
              <Copy className="icon-xs" />
            </IconButton>
          </dd>
          <dt>{t.stream.server.graphVersion}</dt>
          <dd className="server-popover-value">v{version}</dd>
          <dt>{t.stream.server.lastEvent}</dt>
          <dd className="server-popover-value">seq {lastSeq}</dd>
          {status && (
            <>
              <dt>{t.stream.server.sseConnections}</dt>
              <dd className="server-popover-value">{status.clients}</dd>
            </>
          )}
          {info?.allowedHosts && (
            <>
              <dt>{t.stream.server.allowedHosts}</dt>
              <dd className="server-popover-value">
                <ul className="server-popover-hosts">
                  <li className="server-popover-hosts-note">{t.stream.server.anyIpAddress}</li>
                  {info.allowedHosts.map((name) => (
                    <li key={name}>{name.startsWith('.') ? `*${name}` : name}</li>
                  ))}
                </ul>
              </dd>
            </>
          )}
          {open && <TrustedNetworkRows />}
          {info?.canUpdate && (
            <>
              <dt>{t.stream.server.updateRow}</dt>
              <dd className="server-popover-value">
                <button type="button" className="btn btn-quiet" disabled={updating} aria-busy={updating} onClick={update}>
                  <Download className="icon-xs" aria-hidden />
                  {updating ? t.stream.server.updating : t.stream.server.update}
                </button>
              </dd>
            </>
          )}
          {info?.agentLogin?.loggedIn && (
            <>
              <dt>{t.agentLogin.title}</dt>
              <dd className="server-popover-value">
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={loggingOut}
                  aria-busy={loggingOut}
                  onClick={() => {
                    setLoggingOut(true);
                    void logOut()
                      .then(() => showToast(t.agentLogin.loggedOut))
                      .catch((failure: unknown) => showToast(failure instanceof Error ? failure.message : String(failure), 'error'))
                      .finally(() => fetchInfo())
                      .finally(() => setLoggingOut(false));
                  }}
                >
                  <LogOut className="icon-xs" aria-hidden />
                  {t.agentLogin.logOut}
                </button>
              </dd>
            </>
          )}
          {error && (
            <>
              <dt>{t.stream.server.error}</dt>
              <dd className="server-popover-error">{error}</dd>
            </>
          )}
        </dl>
      </div>

      {error && (
        <span className="stream-error" role="alert" title={error}>
          {error}
        </span>
      )}
    </div>
  );
}
