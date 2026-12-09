import { useEffect, useState } from 'react';
import { Eye, Monitor, PowerOff, Send, Server } from 'lucide-react';
import type { HerdrSettings, HerdrTarget } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { HERDR_API_PATH, type HerdrSettingsInfo } from '../sse/protocol.ts';
import { requestJson, sendJson } from '../sse/http.ts';
import { showToast } from './CopyIdsMenu.tsx';

type Mode = 'off' | 'watch' | 'send';
const MODES: readonly Mode[] = ['off', 'watch', 'send'];
const MODE_ICONS = { off: PowerOff, watch: Eye, send: Send } as const;
const KIND_ICONS = { session: Monitor, machine: Server } as const;

const modeOf = (settings: HerdrSettings, id: string): Mode =>
  settings.send.includes(id) ? 'send' : settings.watch.includes(id) ? 'watch' : 'off';

function withMode(settings: HerdrSettings, id: string, mode: Mode): HerdrSettings {
  const others = (ids: string[]) => ids.filter((other) => other !== id);
  return {
    watch: mode === 'off' ? others(settings.watch) : [...others(settings.watch), id],
    send: mode === 'send' ? [...others(settings.send), id] : others(settings.send),
  };
}

/** Per herdr session: off, watch its agents, or also send to them. Hidden when the server finds no herdr. */
export function HerdrSettingsSection() {
  const { t } = useI18n();
  const s = t.settings.herdr;
  const [info, setInfo] = useState<HerdrSettingsInfo | null>(null);
  // The target and mode being saved: that button spins, and the others ignore presses without dimming.
  const [saving, setSaving] = useState<string | null>(null);

  // herdr's sessions are listed when the settings open, not polled.
  useEffect(() => {
    let live = true;
    requestJson<HerdrSettingsInfo>(HERDR_API_PATH)
      .then((next) => live && setInfo(next))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!info || info.targets.length === 0) return null;

  const change = (target: HerdrTarget, mode: Mode) => {
    setSaving(`${target.id}/${mode}`);
    sendJson<HerdrSettingsInfo>('PUT', HERDR_API_PATH, withMode(info, target.id, mode))
      .then(setInfo)
      .catch((error: unknown) => showToast(`${s.saveFailed}: ${error instanceof Error ? error.message : String(error)}`, 'error'))
      .finally(() => setSaving(null));
  };

  return (
    <section className="settings-section" aria-label={s.section}>
      <h3 className="settings-section-title is-cased">{s.section}</h3>
      <p className="settings-note">{s.description}</p>
      {info.targets.map((target) => {
        const KindIcon = KIND_ICONS[target.kind];
        const current = modeOf(info, target.id);
        return (
          <div key={target.id} className="settings-herdr-target">
            <span className="settings-herdr-name" title={s.kind[target.kind]}>
              <KindIcon className="icon-xs" aria-label={s.kind[target.kind]} />
              <span>{target.label}</span>
              {!target.available && <span className="settings-herdr-unavailable">{s.unavailable[target.kind]}</span>}
            </span>
            <div className="settings-segmented" role="group" aria-label={target.label}>
              {MODES.map((mode) => {
                const Icon = MODE_ICONS[mode];
                return (
                  <button
                    key={mode}
                    type="button"
                    className={current === mode ? 'is-on' : ''}
                    aria-pressed={current === mode}
                    disabled={!info.canEdit || saving === `${target.id}/${mode}`}
                    aria-busy={saving === `${target.id}/${mode}`}
                    onClick={() => saving === null && current !== mode && change(target, mode)}
                  >
                    <Icon className="icon-xs" aria-hidden />
                    {s.mode[mode]}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      {!info.canEdit && <p className="settings-note">{s.readOnly}</p>}
    </section>
  );
}
