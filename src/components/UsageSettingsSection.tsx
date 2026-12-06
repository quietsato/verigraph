import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { USAGE_API_PATH, type UsageInfo } from '../sse/protocol.ts';
import { requestJson, sendJson } from '../sse/http.ts';
import { showToast } from './CopyIdsMenu.tsx';
import { USAGE_CHANGED_EVENT } from './HeaderUsage.tsx';

/** Turns the header's usage limits on or off; off by default, since the status line writes into ~/.claude only while it is on. */
export function UsageSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.usage;
  const [info, setInfo] = useState<UsageInfo | null>(null);

  useEffect(() => {
    let live = true;
    requestJson<UsageInfo>(USAGE_API_PATH)
      .then((next) => live && setInfo(next))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // A server without `/api/usage`, such as the scenario server in tests.
  if (!info) return null;

  const change = (enabled: boolean) => {
    sendJson<UsageInfo>('PUT', USAGE_API_PATH, { enabled })
      .then((next) => {
        setInfo(next);
        window.dispatchEvent(new CustomEvent(USAGE_CHANGED_EVENT, { detail: next }));
      })
      .catch((error: unknown) => showToast(`${s.saveFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error'));
  };

  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      <div className="settings-row">
        <span className="settings-row-label">{s.label}</span>
        <div className="settings-segmented" role="group" aria-label={s.label}>
          {[false, true].map((on) => (
            <button
              key={String(on)}
              type="button"
              className={info.enabled === on ? 'is-on' : ''}
              aria-pressed={info.enabled === on}
              disabled={!info.canEdit}
              onClick={() => info.enabled !== on && change(on)}
            >
              {on ? t.settings.toggle.on : t.settings.toggle.off}
            </button>
          ))}
        </div>
      </div>
      {info.enabled && info.at === undefined && <p className="settings-note">{s.waiting}</p>}
      {!info.canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
