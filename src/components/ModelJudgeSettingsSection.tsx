import { useEffect, useState } from 'react';
import { CloudUpload } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { MODEL_JUDGE_API_PATH, type ModelJudge, type ModelJudgeInfo } from '../sse/protocol.ts';
import { requestJson, sendJson } from '../sse/http.ts';
import { showToast } from './CopyIdsMenu.tsx';

const JUDGES: readonly ModelJudge[] = ['haiku', 'jev'];
const KEY_NAME = 'TYPESAFE_API_KEY';

/** Sets the variable's name in monospace, so it reads as something to type. */
const withKeyName = (text: string) => {
  const [before, after] = text.split(KEY_NAME);
  return after === undefined ? text : (
    <>
      {before}
      <code>{KEY_NAME}</code>
      {after}
    </>
  );
};

/** Haiku or TypeSafe's Jev for the launch form's auto model; Jev only while the server has the key. */
export function ModelJudgeSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.modelJudge;
  const [info, setInfo] = useState<ModelJudgeInfo | null>(null);
  const [saving, setSaving] = useState<ModelJudge | null>(null);

  useEffect(() => {
    let live = true;
    requestJson<ModelJudgeInfo>(MODEL_JUDGE_API_PATH)
      .then((next) => live && setInfo(next))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // A server without a judge, such as the scenario server in tests.
  if (!info) return null;

  const change = (judge: ModelJudge) => {
    setSaving(judge);
    sendJson<ModelJudgeInfo>('PUT', MODEL_JUDGE_API_PATH, { judge })
      .then(setInfo)
      .catch((error: unknown) => showToast(`${s.saveFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error'))
      .finally(() => setSaving(null));
  };

  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      <div className="settings-row">
        <span className="settings-row-label">{s.label}</span>
        <div className="settings-segmented" role="group" aria-label={s.label}>
          {JUDGES.map((judge) => (
            <button
              key={judge}
              type="button"
              className={info.judge === judge ? 'is-on' : ''}
              aria-pressed={info.judge === judge}
              disabled={!info.canEdit || (judge === 'jev' && !info.jevAvailable) || saving === judge}
              aria-busy={saving === judge}
              onClick={() => saving === null && info.judge !== judge && change(judge)}
            >
              {judge === 'jev' && <CloudUpload className="icon-xs" aria-hidden />}
              {s.judges[judge]}
            </button>
          ))}
        </div>
      </div>
      {!info.jevAvailable && (
        <p className={info.judge === 'jev' ? 'settings-note is-warning' : 'settings-note'}>{withKeyName(info.judge === 'jev' ? s.fallback : s.noKey)}</p>
      )}
      <p className="settings-note">{s.external}</p>
      {!info.canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
