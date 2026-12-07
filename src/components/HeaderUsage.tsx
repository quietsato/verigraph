import { useEffect, useId, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, Gauge, RotateCcw, TrendingUp } from 'lucide-react';
import { FIVE_HOURS_MS, SEVEN_DAYS_MS, STALE_AFTER_MS, projectFullAt } from '../domain/usage.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { Locale } from '../i18n/locale.ts';
import { formatRelativeTime } from '../i18n/relativeTime.ts';
import { USAGE_API_PATH, type UsageInfo, type UsageWindow } from '../sse/protocol.ts';
import { requestJson } from '../sse/http.ts';

const POLL_MS = 15_000;
/** Fired by the settings with the new `UsageInfo`, so the header follows a switch at once instead of at its next poll. */
export const USAGE_CHANGED_EVENT = 'verigraph:usage-changed';

/** Hours and minutes until `time`, in the locale's words. */
function untilText(time: number, now: number, duration: (hours: number, minutes: number) => string): string {
  const minutes = Math.max(0, Math.ceil((time - now) / 60_000));
  return duration(Math.floor(minutes / 60), minutes % 60);
}

function clockText(time: number, locale: Locale, withDate: boolean): string {
  return new Intl.DateTimeFormat(locale, {
    ...(withDate ? { month: 'numeric', day: 'numeric', weekday: 'short' } : {}),
    hour: '2-digit',
    minute: '2-digit',
  }).format(time);
}

type Tone = 'ok' | 'warn' | 'full' | 'stale';
/** How much a window needs attention, to pick the one the header shows. */
const URGENCY: Record<Tone, number> = { stale: 0, ok: 1, warn: 2, full: 3 };

function Bar({ percent, tone }: { percent: number; tone: Tone }) {
  return (
    <span className={`usage-bar is-${tone}`} aria-hidden>
      <i style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </span>
  );
}

/**
 * Claude Code's 5-hour usage limit as a small gauge in the header, with the
 * 7-day limit, the resets and the pace behind it. Shown only while the user
 * has turned it on in the settings and the status line has written values.
 */
export function HeaderUsage() {
  const { t, locale } = useI18n();
  const u = t.usage;
  const [info, setInfo] = useState<UsageInfo | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  useEffect(() => {
    let live = true;
    const poll = () =>
      requestJson<UsageInfo>(USAGE_API_PATH)
        .then((next) => live && setInfo(next))
        .catch(() => live && setInfo(null));
    void poll();
    const timer = setInterval(poll, POLL_MS);
    const onChanged = (e: Event) => setInfo((e as CustomEvent<UsageInfo>).detail);
    window.addEventListener(USAGE_CHANGED_EVENT, onChanged);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener(USAGE_CHANGED_EVENT, onChanged);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) setOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open]);

  if (!info?.enabled || info.at === undefined || (!info.fiveHour && !info.sevenDay)) return null;
  const at = info.at;
  // Re-rendered by each poll, which is often enough for minutes.
  const now = Date.now();
  const stale = now - at > STALE_AFTER_MS;
  const ago = formatRelativeTime(new Date(at).toISOString(), locale, now);

  const describe = (window: UsageWindow, lengthMs: number) => {
    const reset = now >= window.resetsAt;
    const fullAt = reset ? null : projectFullAt(window, lengthMs, at);
    const tone: Tone = stale || reset ? 'stale' : window.usedPercentage >= 100 ? 'full' : fullAt !== null ? 'warn' : 'ok';
    return { reset, fullAt, tone };
  };

  // The 5-hour window, unless the 7-day one needs more attention: a 7-day limit about to run out would otherwise hide in the popover.
  const five = info.fiveHour ? { label: u.fiveHour, window: info.fiveHour, ...describe(info.fiveHour, FIVE_HOURS_MS) } : null;
  const seven = info.sevenDay ? { label: u.sevenDay, window: info.sevenDay, ...describe(info.sevenDay, SEVEN_DAYS_MS) } : null;
  const pill = seven && (!five || URGENCY[seven.tone] > URGENCY[five.tone]) ? seven : five;

  const row = (label: string, window: UsageWindow | undefined, lengthMs: number, withDate: boolean) => {
    if (!window) return null;
    const { reset, fullAt, tone } = describe(window, lengthMs);
    return (
      <div className="usage-window">
        <div className="usage-window-head">
          <span className="usage-window-label">{label}</span>
          {reset ? <span className="usage-muted">{u.reset}</span> : <Bar percent={window.usedPercentage} tone={tone} />}
          {!reset && <span className="usage-percent">{Math.round(window.usedPercentage)}%</span>}
        </div>
        {!reset && (
          <>
            <p className="usage-line">
              <RotateCcw className="icon-xs" aria-hidden />
              {withDate ? u.resetsAt(clockText(window.resetsAt, locale, true)) : u.resetsAt(clockText(window.resetsAt, locale, false), untilText(window.resetsAt, now, u.duration))}
            </p>
            <p className={`usage-line${tone === 'warn' || tone === 'full' ? ` is-${tone}` : ''}`}>
              {window.usedPercentage >= 100 ? <CircleAlert className="icon-xs" aria-hidden /> : fullAt === null ? <CircleCheck className="icon-xs" aria-hidden /> : <TrendingUp className="icon-xs" aria-hidden />}
              {window.usedPercentage >= 100 ? u.reached : fullAt !== null ? u.fullAt(clockText(fullAt, locale, withDate)) : u.lasts}
            </p>
          </>
        )}
      </div>
    );
  };

  const pillText = pill
    ? pill.reset
      ? `${pill.label} ${u.reset}`
      : `${pill.label} ${Math.round(pill.window.usedPercentage)}% · ${u.remaining(untilText(pill.window.resetsAt, now, u.duration))}`
    : u.title;

  return (
    <div ref={ref} className="header-usage">
      <button
        type="button"
        className={`usage-pill${stale ? ' is-stale' : ''}`}
        title={`${u.title} · ${u.measured(ago)}`}
        aria-label={`${u.title}: ${pillText} · ${u.measured(ago)}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Gauge className="icon-xs" aria-hidden />
        {pill && !pill.reset ? (
          <>
            <span className="usage-pill-label">{pill.label}</span>
            <Bar percent={pill.window.usedPercentage} tone={pill.tone} />
            <span>{Math.round(pill.window.usedPercentage)}%</span>
            <span className="usage-muted usage-pill-remaining">· {u.remaining(untilText(pill.window.resetsAt, now, u.duration))}</span>
          </>
        ) : (
          <span className="usage-muted">{pillText}</span>
        )}
        {stale && <span className="usage-ago">{ago}</span>}
      </button>
      {open && (
        <div id={popoverId} className="header-usage-popover" role="dialog" aria-modal="false" aria-label={u.title}>
          <div className="usage-head">
            <Gauge className="icon-xs" aria-hidden />
            <span className="usage-heading">{u.title}</span>
            <span className="usage-muted">· {u.measured(ago)}</span>
          </div>
          {row(u.fiveHour, info.fiveHour, FIVE_HOURS_MS, false)}
          {row(u.sevenDay, info.sevenDay, SEVEN_DAYS_MS, true)}
        </div>
      )}
    </div>
  );
}
