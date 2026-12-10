import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { INVARIANTS_API_PATH, type InvariantsInfo } from '../sse/protocol.ts';
import { requestJson, sendJson } from '../sse/http.ts';
import { SettingSwitch } from './SettingSwitch.tsx';
import { showToast } from './CopyIdsMenu.tsx';

/** The "Graph invariants (Beta)" switch: whether a few basic rules reject an agent's write instead of only warning. */
export function InvariantsSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.invariants;
  const [info, setInfo] = useState<InvariantsInfo | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    requestJson<InvariantsInfo>(INVARIANTS_API_PATH)
      .then((next) => live && setInfo(next))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!info) return null;

  const change = (beta: boolean) => {
    if (saving) return;
    const before = info;
    setSaving(true);
    setInfo({ ...info, beta });
    sendJson<InvariantsInfo>('PUT', INVARIANTS_API_PATH, { beta })
      .then(setInfo)
      .catch((error: unknown) => {
        setInfo(before);
        showToast(`${s.saveFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error');
      })
      .finally(() => setSaving(false));
  };

  const note = info.mode === 'off' ? s.modeOff : info.mode === 'enforce' ? s.modeEnforce : info.fixedByEnv ? s.fixedByEnv : undefined;

  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      <SettingSwitch label={s.enabled} checked={info.beta} disabled={!info.canEdit || info.fixedByEnv || info.mode !== 'warn'} onChange={change} />
      {note ? (
        <p className="settings-note is-warning">{note}</p>
      ) : (
        info.enforced.length > 0 && (
          <p className="settings-note">
            {s.rules}{' '}
            {info.enforced.map((code, i) => (
              <span key={code}>
                {i > 0 && ', '}
                <code>{code}</code>
              </span>
            ))}
          </p>
        )
      )}
      {!info.canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
