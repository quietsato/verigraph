import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { ALERTS_API_PATH, type AgentAlerts, type AlertsInfo } from '../sse/protocol.ts';
import { requestJson, sendJson } from '../sse/http.ts';
import { SettingSwitch } from './SettingSwitch.tsx';
import { showToast } from './CopyIdsMenu.tsx';

/** Switches the scripts on this machine read with `verigraph-cli alerts --check` before they sound or speak. */
export function AlertsSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.alerts;
  const [info, setInfo] = useState<AlertsInfo | null>(null);
  // The switch flips at once; taps while it saves are ignored, and a failure puts it back.
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    requestJson<AlertsInfo>(ALERTS_API_PATH)
      .then((next) => live && setInfo(next))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!info) return null;

  const change = (input: Partial<AgentAlerts>) => {
    if (saving) return;
    const before = info;
    setSaving(true);
    setInfo({ ...info, ...input });
    sendJson<AlertsInfo>('PUT', ALERTS_API_PATH, input)
      .then(setInfo)
      .catch((error: unknown) => {
        setInfo(before);
        showToast(`${s.saveFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error');
      })
      .finally(() => setSaving(false));
  };

  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      <SettingSwitch label={s.notifications} checked={info.notifications} disabled={!info.canEdit} onChange={(notifications) => change({ notifications })} />
      <SettingSwitch label={s.speech} checked={info.speech} disabled={!info.canEdit} onChange={(speech) => change({ speech })} />
      {!info.canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
