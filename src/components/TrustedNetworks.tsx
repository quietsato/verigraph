import { useEffect, useState, type ReactNode } from 'react';
import { ShieldAlert, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { NETWORK_API_PATH, type NetworkInfo, type TrustedNetwork } from '../sse/protocol.ts';
import { requestJson, sendJson } from '../sse/http.ts';
import { IconButton } from './IconButton.tsx';
import { showToast } from './CopyIdsMenu.tsx';

const NETWORK_CHANGED_EVENT = 'verigraph:network-changed';
/** As often as the server reads the network again. */
const POLL_MS = 30_000;

/** The server's trusted networks; undefined on a server that listens on loopback only (404). */
function useNetworkInfo(): [NetworkInfo | undefined, (next: NetworkInfo) => void] {
  const [info, setInfo] = useState<NetworkInfo>();
  useEffect(() => {
    let live = true;
    const load = () =>
      requestJson<NetworkInfo>(NETWORK_API_PATH)
        .then((next) => live && setInfo(next))
        .catch(() => live && setInfo(undefined));
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    const onChanged = (e: Event) => setInfo((e as CustomEvent<NetworkInfo>).detail);
    window.addEventListener(NETWORK_CHANGED_EVENT, onChanged);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener(NETWORK_CHANGED_EVENT, onChanged);
    };
  }, []);
  const publish = (next: NetworkInfo) => window.dispatchEvent(new CustomEvent(NETWORK_CHANGED_EVENT, { detail: next }));
  return [info, publish];
}

/** On this machine's page, while the server refuses other machines: says so and offers to trust the network. */
export function NetworkBanner() {
  const { t } = useI18n();
  const [info, publish] = useNetworkInfo();
  const [name, setName] = useState('');
  const [trusting, setTrusting] = useState(false);
  if (!info?.canEdit || info.trusted) return null;

  const trust = () => {
    if (trusting) return;
    setTrusting(true);
    sendJson<NetworkInfo>('POST', NETWORK_API_PATH, { name: name.trim() })
      .then((next) => {
        setName('');
        publish(next);
      })
      .catch((error: unknown) => showToast(`${t.network.trustFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error'))
      .finally(() => setTrusting(false));
  };

  return (
    <div className="network-banner" role="status">
      <ShieldAlert aria-hidden />
      <span className="network-banner-text">{info.identified ? t.network.untrusted : t.network.unidentified}</span>
      {info.identified && (
        <form
          className="network-banner-form"
          onSubmit={(e) => {
            e.preventDefault();
            trust();
          }}
        >
          <input
            className="objective-input"
            aria-label={t.network.nameLabel}
            placeholder={t.network.namePlaceholder}
            maxLength={100}
            value={name}
            readOnly={trusting}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || trusting} aria-busy={trusting}>
            <ShieldCheck className="icon-xs" aria-hidden />
            {t.network.trust}
          </button>
        </form>
      )}
    </div>
  );
}

/** The server popover's rows: whether other machines may connect now, the trusted networks, and the ones no longer trusted. */
export function TrustedNetworkRows() {
  const { t } = useI18n();
  const [info, publish] = useNetworkInfo();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  if (!info) return null;
  const trusted = info.networks.filter((n) => !n.archivedAt);
  const archived = info.networks.filter((n) => n.archivedAt);

  const send = (id: string, method: 'PATCH' | 'DELETE', body?: object) => {
    if (busy !== null) return;
    setBusy(id);
    sendJson<NetworkInfo>(method, `${NETWORK_API_PATH}?id=${encodeURIComponent(id)}`, body)
      .then((next) => {
        setConfirming(null);
        publish(next);
      })
      .catch((error: unknown) => showToast(error instanceof Error ? error.message : String(error), 'error'))
      .finally(() => setBusy(null));
  };

  const row = (network: TrustedNetwork, actions: ReactNode) => (
    <li key={network.id} className="server-popover-network">
      <span className="server-popover-network-name" title={network.name}>
        {network.name}
      </span>
      {network.id === info.current && <span className="server-popover-network-current">{t.network.current}</span>}
      {info.canEdit && actions}
    </li>
  );
  const iconButton = (network: TrustedNetwork, label: string, onClick: () => void, icon: ReactNode, className = '') => (
    <IconButton className={`header-icon-btn server-popover-network-action ${className}`} size="xs" label={label} disabled={busy !== null} aria-busy={busy === network.id} onClick={onClick}>
      {icon}
    </IconButton>
  );

  return (
    <>
      <dt>{t.network.title}</dt>
      <dd className="server-popover-value server-popover-networks">
        <ul className="server-popover-hosts">
          <li className={`server-popover-hosts-note server-popover-state tone-${info.trusted ? 'ok' : 'warn'}`}>
            {info.trusted ? t.network.stateTrusted : t.network.stateUntrusted}
          </li>
          {trusted.length === 0 && <li className="server-popover-hosts-note server-popover-network-empty">{t.network.none}</li>}
          {trusted.map((network) => row(network, iconButton(network, t.network.remove(network.name), () => send(network.id, 'PATCH', { archived: true }), <ShieldOff className="icon-xs" />)))}
        </ul>
        {archived.length > 0 && (
          <details className="server-popover-archived" onToggle={() => setConfirming(null)}>
            <summary>
              {t.network.archivedTitle} <span className="server-popover-archived-count">{archived.length}</span>
            </summary>
            <ul className="server-popover-hosts">
              {archived.map((network) =>
                confirming === network.id ? (
                  <li key={network.id} className="server-popover-network-confirm" role="group" aria-label={t.network.deletePermanently(network.name)}>
                    <span>{t.network.confirmDelete(network.name)}</span>
                    <button type="button" className="btn" autoFocus disabled={busy !== null} onClick={() => setConfirming(null)}>
                      {t.network.cancel}
                    </button>
                    <button type="button" className="btn presets-danger" disabled={busy !== null} aria-busy={busy === network.id} onClick={() => send(network.id, 'DELETE')}>
                      {t.network.confirm}
                    </button>
                  </li>
                ) : (
                  row(
                    network,
                    <>
                      {iconButton(network, t.network.restore(network.name), () => send(network.id, 'PATCH', { archived: false }), <ShieldCheck className="icon-xs" />)}
                      {/* Kept apart from trusting again, so a slip does not reach the one that cannot be undone. */}
                      {iconButton(network, t.network.deletePermanently(network.name), () => setConfirming(network.id), <Trash2 className="icon-xs" />, 'server-popover-network-delete')}
                    </>,
                  )
                ),
              )}
            </ul>
          </details>
        )}
      </dd>
    </>
  );
}
