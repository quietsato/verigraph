import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Activity, Bot, ChartLine, ChevronRight, CircleCheck, CircleHelp, CircleMinus, Coins, MousePointerClick, TrendingDown, TrendingUp, TriangleAlert, UserCheck, X, type LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { FEEDBACK_FEATURES, KPI_API_PATH, UI_USE_API_PATH, type KpiDay, type KpiReport, type KpiSectionId, type LaunchFailureReason, type TokenHealth, type UiUseRequest, type UiVariant, type WriterUsage } from '../sse/protocol.ts';
import { postJson, requestJson } from '../sse/http.ts';
import { useCostFormat } from './CurrencyContext.tsx';
import { IconButton } from './IconButton.tsx';
import { Journeys } from './Journeys.tsx';

const PERIODS = [7, 30, 0] as const;
// The two node history layouts compared side by side; other UI uses get their own tile.
const LAYOUT_VARIANTS: UiVariant[] = ['node-history', 'events-split'];
type Period = (typeof PERIODS)[number];

/** A single-series trend; days without a value leave a gap. The tile's value and note say it in words, so it stays out of the reading order. */
function Sparkline({ values, top }: { values: readonly (number | null)[]; top?: number }) {
  const max = top ?? Math.max(1, ...values.map((v) => v ?? 0));
  const step = values.length > 1 ? 100 / (values.length - 1) : 0;
  let d = '';
  values.forEach((v, i) => {
    if (v === null) return;
    const start = i === 0 || values[i - 1] === null;
    // A zero-length segment with round caps draws a lone day as a dot.
    d += `${start ? 'M' : 'L'}${(i * step).toFixed(2)},${(28 - (v / max) * 26).toFixed(2)}${start ? 'h0' : ''}`;
  });
  return (
    <svg className="kpi-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
      <path d={d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A rate's change since the previous period, in percentage points; `onSee` and `onLeave` run when the reader starts and stops pointing at or focusing it. */
type Delta = { points: number; good: boolean; label: string; onSee: () => void; onLeave: () => void };

/** Pointing at or focusing a marker for this long counts as reading it, so passing over it does not. */
const READ_MS = 600;

type ReadOnce = { reset: () => void; shown: () => void; see: () => void; leave: () => void };

/** Records `open` at most once per opening of the panel when a marker is shown, and `use` at most once when the reader dwells on one. */
function useReadOnce(record: (action: UiUseRequest['action']) => void): ReadOnce {
  const seen = useRef({ shown: false, read: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    reset() {
      clearTimeout(timer.current);
      seen.current = { shown: false, read: false };
    },
    shown() {
      if (seen.current.shown) return;
      seen.current.shown = true;
      record('open');
    },
    see() {
      if (!seen.current.shown || seen.current.read) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        seen.current.read = true;
        record('use');
      }, READ_MS);
    },
    leave() {
      clearTimeout(timer.current);
    },
  };
}

/** How the panel counts reads of the tiles' full notes; `open` is whether the panel is open. */
const NoteReads = createContext<(ReadOnce & { open: boolean }) | undefined>(undefined);

/** Below this many cases in either period, a rate moves by chance more than by any change. */
const DELTA_MIN_CASES = 5;

/** `top` sets the sparkline's scale, so tiles compared side by side share it. */
export function Tile({ title, value, note, hint, series, top, days, delta }: { title: string; value: string; note: string; hint?: string; series?: (number | null)[]; top?: number; days: KpiDay[]; delta?: Delta }) {
  const Arrow = delta && delta.points > 0 ? TrendingUp : TrendingDown;
  const reads = useContext(NoteReads);
  const tipId = useId();
  const noteRef = useRef<HTMLParagraphElement>(null);
  // The note keeps to one line; the help icon shows only when that cut it short or a hint has nowhere else to go, and only once the tile is laid out, so tiles in a closed section do not count as shown.
  const [fit, setFit] = useState({ laidOut: false, cut: false });
  useEffect(() => {
    const el = noteRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      // The widths are rounded, so the text's own box also catches a cut of under a pixel that still shows an ellipsis.
      const range = document.createRange();
      range.selectNodeContents(el);
      const laidOut = el.clientWidth > 0;
      const cut = el.scrollWidth > el.clientWidth || range.getBoundingClientRect().width > el.getBoundingClientRect().width + 0.5;
      setFit((p) => (p.laidOut === laidOut && p.cut === cut ? p : { laidOut, cut }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // A web font that loads late widens the text without resizing the box.
    document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [note]);
  const help = fit.laidOut && (fit.cut || !!hint);
  useEffect(() => {
    if (help && reads?.open) reads.shown();
  }, [help, reads?.open]);
  return (
    <section className="kpi-tile">
      <div className="kpi-tile-head">
        <h4>{title}</h4>
        <span className="kpi-help" hidden={!help} role="img" aria-labelledby={tipId} tabIndex={0} onPointerEnter={reads?.see} onPointerLeave={(e) => e.currentTarget.matches(':focus') || reads?.leave()} onFocus={reads?.see} onBlur={(e) => e.currentTarget.matches(':hover') || reads?.leave()}>
          <CircleHelp aria-hidden />
          {/* The note shows in full below unless it was cut, so the tip repeats it only then. */}
          <span className="kpi-help-tip" id={tipId}>
            {fit.cut && note}
            {fit.cut && hint && ' '}
            {hint && <span className="kpi-help-hint">{hint}</span>}
          </span>
        </span>
      </div>
      <p className="kpi-value">
        <span>{value}</span>
        {delta && (
          <span className={`kpi-delta ${delta.good ? 'is-good' : 'is-bad'}`} role="img" aria-label={delta.label} tabIndex={0} onPointerEnter={delta.onSee} onPointerLeave={(e) => e.currentTarget.matches(':focus') || delta.onLeave()} onFocus={delta.onSee} onBlur={(e) => e.currentTarget.matches(':hover') || delta.onLeave()}>
            <Arrow aria-hidden />
            <span className="kpi-delta-tip" aria-hidden>{delta.label}</span>
          </span>
        )}
      </p>
      <p className="kpi-note" ref={noteRef}>{note}</p>
      {series && days.length > 1 && <Sparkline values={series} top={top} />}
    </section>
  );
}

/**
 * A collapsible group of tiles under one heading; `onExpand` runs only when the reader opens it.
 * Each opening of the panel starts from the defaults, so the expansions show which sections people reach for.
 */
export function KpiSection({ id, title, icon: Icon, defaultOpen, onExpand, children }: { id: KpiSectionId; title: string; icon: LucideIcon; defaultOpen: boolean; onExpand: (id: KpiSectionId) => void; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className="kpi-section"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        // The browser also fires toggle when a section first renders open; only a change counts.
        if (next === open) return;
        setOpen(next);
        if (next) onExpand(id);
      }}
    >
      <summary>
        <Icon aria-hidden />
        <h3>{title}</h3>
        <ChevronRight className="kpi-section-chevron" aria-hidden />
      </summary>
      {children}
    </details>
  );
}

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** Average context per request past which a session is flagged; the server counts its large requests with the same bound. */
const LARGE_CONTEXT = 200_000;

const SHORT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

/** Per model, how large Claude Code's requests were on the server's machine in the last day and week, and where the weekly limit is heading. */
function TokenHealthSection({ health }: { health: TokenHealth }) {
  const { t, locale } = useI18n();
  const k = t.kpis;
  const id = useId();
  const full = (n: number) => n.toLocaleString(locale);
  return (
    <section className="kpi-tokens-section" aria-labelledby={id}>
      <h4 className="kpi-sub" id={id}>
        {k.tokenHealth}
      </h4>
      <p className="kpi-note">{k.tokenHealthNote}</p>
      {health.pace && <p className="kpi-note">{k.weekPace(health.pace.used, health.pace.elapsed, health.pace.projected)}</p>}
      {health.week.length === 0 ? (
        <p className="kpi-empty">{k.noTokenHealth}</p>
      ) : (
        // A day without requests gets no table rather than an empty one. The caption names each table.
        (['day', 'week'] as const).filter((period) => health[period].length > 0).map((period) => (
          <table key={period} className="kpi-kinds kpi-tokens">
            <caption>{k.tokenPeriods[period]}</caption>
            <thead>
              <tr>
                <th scope="col">{k.tokenModel}</th>
                <th scope="col">{k.tokenCalls}</th>
                <th scope="col">{k.tokenContext}</th>
                <th scope="col">{k.tokenLarge}</th>
                <th scope="col">{k.tokenTotal}</th>
              </tr>
            </thead>
            <tbody>
              {health[period].map((row) => (
                <tr key={row.model}>
                  <th scope="row">{row.model}</th>
                  <td>{full(row.calls)}</td>
                  <td title={full(row.context)}>{SHORT.format(row.context)}</td>
                  <td title={`${full(row.large)} / ${full(row.calls)}`}>{percent(row.large, row.calls)}%</td>
                  <td title={full(row.tokens)}>{SHORT.format(row.tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))
      )}
      {health.sessions.length > 0 && (
        <table className="kpi-kinds kpi-tokens">
          <caption>{k.tokenSessions}</caption>
          <thead>
            <tr>
              <th scope="col">{k.tokenPlace}</th>
              <th scope="col">{k.tokenModel}</th>
              <th scope="col">{k.tokenCalls}</th>
              <th scope="col">{k.tokenContext}</th>
              <th scope="col">{k.tokenTotal}</th>
              <th scope="col">{k.tokenShare}</th>
              <th scope="col">{k.tokenLast}</th>
            </tr>
          </thead>
          <tbody>
            {health.sessions.map((s) => (
              <tr key={s.sessionId}>
                <th scope="row" title={s.sessionId}>{s.place}</th>
                <td>{s.model}</td>
                <td>{full(s.calls)}</td>
                <td title={full(s.context)} className={s.context > LARGE_CONTEXT ? 'kpi-token-large' : undefined}>
                  {s.context > LARGE_CONTEXT && <TriangleAlert className="icon-xs" aria-label={k.tokenLargeSession} />}
                  {SHORT.format(s.context)}
                </td>
                <td title={full(s.tokens)}>{SHORT.format(s.tokens)}</td>
                <td>{percent(s.tokens, health.heavy.total)}%</td>
                <td>{new Date(s.lastAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {health.heavy.total > 0 && <p className="kpi-note">{k.tokenHeavyShare(percent(health.heavy.tokens, health.heavy.total))}</p>}
    </section>
  );
}

const WRITER_TOP = 5;

/** The investigations whose writers cost the most, each opening its investigation, with the rest summed in one row. */
export function WriterCostList({ writers, uiUse, titles, onOpen }: { writers: WriterUsage; uiUse: { open: number; use: number }; titles: ReadonlyMap<string, string>; onOpen: (investigationId: string) => void }) {
  const k = useI18n().t.kpis;
  const { cost, rateNote } = useCostFormat();
  const id = useId();
  const rows = writers.byInvestigation;
  if (rows.length === 0) return null;
  const share = (usd: number) => (writers.costUsd ? `${percent(usd, writers.costUsd)}%` : '—');
  const rest = rows.slice(WRITER_TOP);
  const restUsd = rest.reduce((sum, row) => sum + row.costUsd, 0);
  const unpriced = (
    <span className="kpi-writer-unpriced" role="img" aria-label={k.writerCostUnpriced} title={k.writerCostUnpriced}>
      <CircleHelp aria-hidden />
    </span>
  );
  return (
    <>
      <table className="kpi-kinds kpi-writers" aria-labelledby={id} title={rateNote || undefined}>
        <caption id={id}>{k.writerCostByInvestigation}</caption>
        <thead>
          <tr>
            <th scope="col">{k.writerCostInvestigation}</th>
            <th scope="col">{k.writerCostAmount}</th>
            <th scope="col">{k.writerCostShare}</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, WRITER_TOP).map((row) => (
            <tr key={row.investigationId}>
              <th scope="row">
                <button type="button" className="kpi-writer-open" onClick={() => onOpen(row.investigationId)}>
                  {titles.get(row.investigationId) ?? row.investigationId}
                </button>
                {row.unpricedTokens > 0 && unpriced}
              </th>
              <td>{cost(row.costUsd)}</td>
              <td>{share(row.costUsd)}</td>
            </tr>
          ))}
          {rest.length > 0 && (
            <tr>
              <th scope="row">
                {k.writerCostOthers(rest.length)}
                {rest.some((row) => row.unpricedTokens > 0) && unpriced}
              </th>
              <td>{cost(restUsd)}</td>
              <td>{share(restUsd)}</td>
            </tr>
          )}
        </tbody>
      </table>
      {/* The panel records its own showing after the report is read, so a first look counts nothing yet. */}
      {uiUse.open > 0 && <p className="kpi-note">{k.writerCostListUse(uiUse.use, uiUse.open)}</p>}
    </>
  );
}

/** How often the new investigation form started an agent in the same click, and what got in the way. */
function LaunchTiles({ report: r }: { report: KpiReport }) {
  const k = useI18n().t.kpis;
  const l = r.launches;
  const tried = l.started + l.failed;
  const reasons = (Object.entries(l.reasons) as [LaunchFailureReason, number][]).map(([reason, n]) => `${k.launchReasons[reason]} ${n}`).join(', ');
  return (
    <>
      <h4 className="kpi-sub">{k.launches}</h4>
      <div className="kpi-tiles">
        <Tile
          title={k.oneClick}
          value={l.created ? `${percent(l.started, l.created)}%` : '—'}
          note={l.created ? k.oneClickNote(l.started, l.created, l.quickTasks, l.blocked) : k.noCreates}
          series={r.daily.map((d) => d.oneClickRate)}
          top={1}
          days={r.daily}
        />
        <Tile
          title={k.launchFailed}
          value={tried ? `${percent(l.failed, tried)}%` : '—'}
          note={!tried ? k.noLaunches : l.failed ? k.launchFailedNote(reasons, l.recovered) : k.noFailures}
          days={r.daily}
        />
        <Tile
          title={k.customOptions}
          value={l.started ? `${percent(l.custom, l.started)}%` : '—'}
          note={l.started ? k.customOptionsNote(l.custom, l.started) : k.noStarts}
          days={r.daily}
        />
      </div>
    </>
  );
}

/** The steward's KPIs for the project on screen, in a panel the header opens. */
export function HeaderKpis({
  projectId,
  investigations = [],
  onOpenInvestigation,
}: {
  projectId: string;
  investigations?: readonly { id: string; title: string }[];
  onOpenInvestigation?: (investigationId: string) => void;
}) {
  const { t, locale } = useI18n();
  const k = t.kpis;
  const { cost, rateNote } = useCostFormat();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<Period>(7);
  const [report, setReport] = useState<KpiReport | 'error' | undefined>();
  const [loading, setLoading] = useState(false);
  const titleId = useId();
  const kindsId = useId();
  const rulesId = useId();
  const inspectionsId = useId();
  const feedbackId = useId();

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    const query = new URLSearchParams({ project: projectId, ...(period ? { days: String(period) } : {}) });
    requestJson<KpiReport>(`${KPI_API_PATH}?${query}`).then(
      (r) => live && setReport(r),
      () => live && setReport('error'),
    ).finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [open, period, projectId]);

  const writerTop = typeof report === 'object' ? report.writers?.byInvestigation[0]?.investigationId : undefined;
  const recordWriterCost = (investigationId: string, action: UiUseRequest['action']) => {
    const body: UiUseRequest = { projectId, investigationId, variant: 'writer-cost', action };
    postJson(UI_USE_API_PATH, body).catch(() => {});
  };
  // Counted once each time the panel is opened, not again when the period changes.
  const writerShown = useRef(false);
  useEffect(() => {
    if (!open) writerShown.current = false;
    else if (writerTop && !writerShown.current) {
      writerShown.current = true;
      recordWriterCost(writerTop, 'open');
    }
  }, [open, writerTop]);
  const titles = new Map(investigations.map((inv) => [inv.id, inv.title]));

  const recordSections = (action: UiUseRequest['action'], section?: KpiSectionId) => {
    const body: UiUseRequest = { projectId, variant: 'kpi-section', action, section };
    postJson(UI_USE_API_PATH, body).catch(() => {});
  };
  const recordSection = (section: KpiSectionId) => recordSections('use', section);

  const recordUse = (variant: UiVariant) => (action: UiUseRequest['action']) => {
    const body: UiUseRequest = { projectId, variant, action };
    postJson(UI_USE_API_PATH, body).catch(() => {});
  };
  const deltaReads = useReadOnce(recordUse('kpi-delta'));
  const noteReads = useReadOnce(recordUse('kpi-note'));

  const rp = typeof report === 'object' ? report : undefined;
  const rateDelta = (part: number, whole: number, before: number, beforeWhole: number, higherIsBetter: boolean): Delta | undefined => {
    if (!rp || whole < DELTA_MIN_CASES || beforeWhole < DELTA_MIN_CASES) return undefined;
    const points = Math.round((part / whole - before / beforeWhole) * 100);
    if (!points) return undefined;
    const good = points > 0 === higherIsBetter;
    return { points, good, label: k.delta(points, rp.days, good), onSee: deltaReads.see, onLeave: deltaReads.leave };
  };
  const p = rp?.previous;
  const deltas = rp && p ? {
    settled: rateDelta(rp.questions.settled, rp.questions.settled + rp.questions.sentBack, p.questions.settled, p.questions.settled + p.questions.sentBack, true),
    sinceChecked: rateDelta(rp.sinceReview.viewed, rp.sinceReview.updated, p.sinceReview.viewed, p.sinceReview.updated, true),
    requestResults: rateDelta(rp.requestResults.recorded, rp.requestResults.closed, p.requestResults.recorded, p.requestResults.closed, true),
    releasedEmpty: rateDelta(rp.requestResults.releasedEmpty, rp.requestResults.released, p.requestResults.releasedEmpty, p.requestResults.released, false),
    freshEvidence: rateDelta(rp.questions.freshEvidence, rp.questions.answered, p.questions.freshEvidence, p.questions.answered, true),
  } : undefined;
  const anyDelta = Object.values(deltas ?? {}).some(Boolean);
  useEffect(() => {
    if (open && anyDelta) deltaReads.shown();
  }, [open, anyDelta]);

  const show = () => {
    recordSections('open');
    // Reset here rather than on close, since the tiles report being shown before the panel's own effects run.
    deltaReads.reset();
    noteReads.reset();
    setOpen(true);
    dialog.current?.showModal();
  };

  const r = typeof report === 'object' ? report : undefined;
  const kilobytes = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
  const size = (bytes: number) => (bytes < 1024 * 1024 ? kilobytes(bytes) : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
  const minutes = (m: number) => (m < 60 ? k.minutes(Math.round(m * 10) / 10) : k.hours(Math.round(m / 6) / 10));
  return (
    <>
      <IconButton className="header-icon-btn" label={k.open} aria-haspopup="dialog" onClick={show}>
        <ChartLine />
      </IconButton>
      <dialog ref={dialog} className="kpi-panel" aria-labelledby={titleId} onClose={() => {
        // Closing with Escape fires no pointerleave, so a dwell that started cannot count after the panel is gone.
        deltaReads.leave();
        noteReads.leave();
        setOpen(false);
      }} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
        <NoteReads.Provider value={{ ...noteReads, open }}>
        <div className="kpi-body" aria-busy={loading}>
          <header className="kpi-head">
            <ChartLine aria-hidden />
            <h2 id={titleId}>{k.title}</h2>
            <IconButton className="header-icon-btn" label={k.close} onClick={() => dialog.current?.close()}>
              <X />
            </IconButton>
          </header>
          <div className="settings-segmented kpi-periods" role="group" aria-label={k.period}>
            {PERIODS.map((p) => (
              <button key={p} type="button" className={period === p ? 'is-on' : ''} aria-pressed={period === p} onClick={() => setPeriod(p)}>
                {p ? k.days(p) : k.all}
              </button>
            ))}
          </div>
          {open && <Journeys projectId={projectId} use={r?.journeys} metrics={r?.metrics} />}
          {report === 'error' && (
            <p className="kpi-empty" role="alert">
              {k.error}
            </p>
          )}
          {r && (
            <>
              <KpiSection id="people" title={k.sections.people} icon={UserCheck} defaultOpen={true} onExpand={recordSection}>
                <div className="kpi-tiles">
                  <Tile
                    title={k.answerTime}
                    value={r.answerMinutes ? minutes(r.answerMinutes.median) : '—'}
                    note={r.answerMinutes ? k.answerTimeNote(minutes(r.answerMinutes.p90)) : k.noAnswers}
                    series={r.daily.map((d) => d.medianMinutes)}
                    days={r.daily}
                  />
                  <Tile
                    title={k.answered}
                    value={k.perDay(Math.round((r.answered / r.days) * 10) / 10)}
                    note={k.answeredNote(r.answered, r.days)}
                    series={r.daily.map((d) => d.answered)}
                    days={r.daily}
                  />
                  <Tile
                    title={k.asksEndedUnseen}
                    value={r.askMarks.marks ? r.askMarks.endedUnseen.toLocaleString() : '—'}
                    note={r.askMarks.marks ? k.asksEndedUnseenNote(r.askMarks.endedUnseen, r.askMarks.ended, r.askMarks.marks) : k.noAskMarks}
                    days={r.daily}
                  />
                  <Tile
                    title={k.questionsOldestWaiting}
                    value={r.questions.oldestWaitingMinutes !== null ? minutes(r.questions.oldestWaitingMinutes) : '—'}
                    note={r.questions.waiting ? k.questionsOldestWaitingNote(r.questions.waiting) : k.noQuestionsWaiting}
                    days={r.daily}
                  />
                  <Tile
                    title={k.questionsSettled}
                    delta={deltas?.settled}
                    value={r.questions.settled + r.questions.sentBack ? `${Math.round((r.questions.settled / (r.questions.settled + r.questions.sentBack)) * 100)}%` : '—'}
                    note={r.questions.settled + r.questions.sentBack || r.questions.waiting ? k.questionsSettledNote(r.questions.settled, r.questions.sentBack, r.questions.waiting, r.questions.settleMinutes !== null ? minutes(r.questions.settleMinutes) : null) : k.noQuestions}
                    days={r.daily}
                  />
                  <Tile
                    title={k.questionsReasked}
                    value={r.questions.settled ? `${Math.round((r.questions.reasked / r.questions.settled) * 100)}%` : '—'}
                    note={r.questions.settled ? k.questionsReaskedNote(r.questions.reasked, r.questions.settled) : k.noQuestionsSettled}
                    days={r.daily}
                  />
                  <Tile
                    title={k.multiPick}
                    value={r.multiPick.answered ? `${Math.round((r.multiPick.several / r.multiPick.answered) * 100)}%` : '—'}
                    note={r.multiPick.answered ? k.multiPickNote(r.multiPick.several, r.multiPick.answered) : k.noMultiPick}
                    days={r.daily}
                  />
                  <Tile
                    title={k.singlePickTextOnly}
                    value={r.singlePick.answered ? `${Math.round((r.singlePick.textOnly / r.singlePick.answered) * 100)}%` : '—'}
                    note={r.singlePick.answered ? k.singlePickTextOnlyNote(r.singlePick.textOnly, r.singlePick.answered) : k.noSinglePick}
                    days={r.daily}
                  />
                  <Tile
                    title={k.sinceChecked}
                    delta={deltas?.sinceChecked}
                    value={r.sinceReview.updated ? `${Math.round((r.sinceReview.viewed / r.sinceReview.updated) * 100)}%` : '—'}
                    note={r.sinceReview.updated ? k.sinceCheckedNote(r.sinceReview.viewed, r.sinceReview.updated, r.sinceReview.lists, r.sinceReview.reviews) : k.noSinceReviews}
                    series={r.daily.map((d) => d.sinceViewedRate)}
                    days={r.daily}
                  />
                  <Tile title={k.adoption} value="—" note={k.adoptionPending} days={r.daily} />
                </div>
              </KpiSection>
              <KpiSection id="agents" title={k.sections.agents} icon={Bot} defaultOpen={true} onExpand={recordSection}>
                <div className="kpi-tiles">
                  <Tile
                    title={k.requestResults}
                    delta={deltas?.requestResults}
                    value={r.requestResults.closed ? `${Math.round((r.requestResults.recorded / r.requestResults.closed) * 100)}%` : '—'}
                    note={r.requestResults.closed ? k.requestResultsNote(r.requestResults.recorded, r.requestResults.closed) : k.noRequestResults}
                    days={r.daily}
                  />
                  <Tile
                    title={k.releasedEmpty}
                    delta={deltas?.releasedEmpty}
                    value={r.requestResults.released ? `${Math.round((r.requestResults.releasedEmpty / r.requestResults.released) * 100)}%` : '—'}
                    note={r.requestResults.released ? k.releasedEmptyNote(r.requestResults.releasedEmpty, r.requestResults.released) : k.noReleased}
                    days={r.daily}
                  />
                  <Tile
                    title={k.questionsFreshEvidence}
                    delta={deltas?.freshEvidence}
                    value={r.questions.answered ? `${Math.round((r.questions.freshEvidence / r.questions.answered) * 100)}%` : '—'}
                    note={r.questions.answered ? k.questionsFreshEvidenceNote(r.questions.freshEvidence, r.questions.answered) : k.noQuestions}
                    days={r.daily}
                  />
                  <Tile
                    title={k.questionsWithWrite}
                    value={r.questions.answered ? `${Math.round((r.questions.withWrite / r.questions.answered) * 100)}%` : '—'}
                    note={r.questions.answered ? k.questionsWithWriteNote(r.questions.withWrite, r.questions.answered) : k.noQuestions}
                    days={r.daily}
                  />
                  <Tile title={k.questionsOverwritten} value={r.questions.overwritten.toLocaleString()} note={k.questionsOverwrittenNote} days={r.daily} />
                  <Tile
                    title={k.nextStepAsks}
                    value={r.nextStepAsks.asked ? r.nextStepAsks.asked.toLocaleString() : '—'}
                    note={r.nextStepAsks.asked ? k.nextStepAsksNote(r.nextStepAsks.repeated) : k.noNextStepAsks}
                    days={r.daily}
                  />
                  <Tile
                    title={k.prGate}
                    value={r.prGate.passed + r.prGate.blocked ? r.prGate.passed.toLocaleString() : '—'}
                    note={r.prGate.passed + r.prGate.blocked ? k.prGateNote(r.prGate.blocked, r.prGate.missed) : k.noPrGate}
                    days={r.daily}
                  />
                  <Tile
                    title={k.invariants}
                    value={r.invariants.checked ? r.invariants.checked.toLocaleString() : '—'}
                    note={
                      r.invariants.checked
                        ? `${k.invariantsNote(r.invariants.warned, r.invariants.blocked, r.invariants.overridden, r.invariants.medianMs)}${r.invariants.retracted ? ` · ${k.invariantsRetracted(r.invariants.retracted)}` : ''}`
                        : k.noInvariants
                    }
                    days={r.daily}
                  />
                  <Tile
                    title={k.invariantSelfCorrection}
                    value={
                      r.invariants.selfCorrection.triggered
                        ? `${Math.round((r.invariants.selfCorrection.resolved / r.invariants.selfCorrection.triggered) * 100)}%`
                        : '—'
                    }
                    note={
                      r.invariants.selfCorrection.triggered
                        ? k.invariantSelfCorrectionNote(
                            r.invariants.selfCorrection.resolved,
                            r.invariants.selfCorrection.triggered,
                            r.invariants.selfCorrection.oneTurn,
                            r.invariants.selfCorrection.medianWrites,
                          )
                        : k.noInvariantSelfCorrection
                    }
                    days={r.daily}
                  />
                  <Tile
                    title={k.proxyAnswers}
                    value={r.proxyAnswers.answered ? r.proxyAnswers.answered.toLocaleString() : '—'}
                    note={r.proxyAnswers.answered ? k.proxyAnswersNote(r.proxyAnswers.overturned, r.proxyAnswers.unreviewed) : k.noProxyAnswers}
                    days={r.daily}
                  />
                  <Tile
                    title={k.decisionAudit}
                    value={r.audit.runs || r.audit.tokens ? r.audit.tokens.toLocaleString() : '—'}
                    hint={rateNote}
                    note={
                      r.audit.runs || r.audit.tokens
                        ? k.decisionAuditNote(cost(r.audit.costUsd), r.audit.judged, r.audit.doubtful, r.audit.violation)
                        : k.noDecisionAudit
                    }
                    days={r.daily}
                  />
                </div>
                <LaunchTiles report={r} />
                {Object.keys(r.invariants.byCode).length > 0 && (
                  <>
                    <h4 className="kpi-sub" id={rulesId}>
                      {k.invariantByCode}
                    </h4>
                    <table className="kpi-kinds" aria-labelledby={rulesId}>
                      <thead>
                        <tr>
                          <th scope="col">{k.invariantRule}</th>
                          <th scope="col">{k.invariantTriggers}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(r.invariants.byCode)
                          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                          .map(([code, count]) => (
                            <tr key={code}>
                              <th scope="row">
                                <code>{code}</code>
                              </th>
                              <td>{count.toLocaleString()}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </>
                )}
                <h4 className="kpi-sub" id={kindsId}>
                  {k.byKind}
                </h4>
                {Object.keys(r.byKind).length === 0 ? (
                  <p className="kpi-empty">{k.noKinds}</p>
                ) : (
                  <>
                    <p className="kpi-note">{k.byKindLegend}</p>
                    <table className="kpi-kinds" aria-labelledby={kindsId}>
                      <thead>
                        <tr>
                          <th scope="col">{k.kind}</th>
                          <th scope="col">{k.compared}</th>
                          <th scope="col">{k.draftMatched}</th>
                          <th scope="col">{k.firstMatched}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(r.byKind).map(([kind, c]) => {
                          const ahead = c.draft > c.first;
                          return (
                            <tr key={kind}>
                              <th scope="row">{k.kinds[kind as keyof typeof k.kinds] ?? kind}</th>
                              <td>{c.compared}</td>
                              <td>
                                <span className={`kpi-mark ${ahead ? 'is-ahead' : ''}`} role="img" title={ahead ? k.ahead : k.notAhead} aria-label={ahead ? k.ahead : k.notAhead}>
                                  {ahead ? <CircleCheck aria-hidden /> : <CircleMinus aria-hidden />}
                                </span>
                                {c.draft}
                              </td>
                              <td>{c.first}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </>
                )}
              </KpiSection>
              <KpiSection id="features" title={k.sections.features} icon={MousePointerClick} defaultOpen={false} onExpand={recordSection}>
                <div className="kpi-tiles">
                  <Tile
                    title={k.uiVariants['new-investigation']}
                    value={r.uiUse['new-investigation'].open ? r.uiUse['new-investigation'].use.toLocaleString() : '—'}
                    note={r.uiUse['new-investigation'].open ? k.newInvestigationNote(r.uiUse['new-investigation'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['new-investigation'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['answer-focus']}
                    value={r.uiUse['answer-focus'].use.toLocaleString()}
                    note={k.answerFocusNote(r.uiUse['answer-focus'].open)}
                    series={r.daily.map((d) => d.uiUse['answer-focus'])}
                    days={r.daily}
                  />
                  {(['canvas-memo', 'node-memo'] as const).map((v) => (
                    <Tile
                      key={v}
                      title={k.uiVariants[v]}
                      value={r.uiUse[v].open ? r.uiUse[v].use.toLocaleString() : '—'}
                      note={r.uiUse[v].open ? k.memoFormNote(r.uiUse[v].open) : k.uiNotShown}
                      series={r.daily.map((d) => d.uiUse[v])}
                      days={r.daily}
                    />
                  ))}
                  <Tile
                    title={k.uiVariants['draft-bar']}
                    value={r.uiUse['draft-bar'].open ? r.uiUse['draft-bar'].use.toLocaleString() : '—'}
                    note={r.uiUse['draft-bar'].open ? k.draftBarNote(r.uiUse['draft-bar'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['draft-bar'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['memo-mention']}
                    value={r.uiUse['memo-mention'].open ? r.uiUse['memo-mention'].use.toLocaleString() : '—'}
                    note={r.uiUse['memo-mention'].open ? k.mentionNote(r.uiUse['memo-mention'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['memo-mention'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['event-cause']}
                    value={r.uiUse['event-cause'].use.toLocaleString()}
                    note={k.eventCauseNote}
                    series={r.daily.map((d) => d.uiUse['event-cause'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['event-diff']}
                    value={r.uiUse['event-diff'].use.toLocaleString()}
                    note={k.eventDiffNote}
                    series={r.daily.map((d) => d.uiUse['event-diff'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['event-milestones']}
                    value={r.uiUse['event-milestones'].open || r.uiUse['event-milestones'].use ? r.uiUse['event-milestones'].use.toLocaleString() : '—'}
                    note={r.uiUse['event-milestones'].open || r.uiUse['event-milestones'].use ? k.eventViewNote(r.uiUse['event-milestones'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['event-milestones'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['event-oldest']}
                    value={r.uiUse['event-oldest'].open || r.uiUse['event-oldest'].use ? r.uiUse['event-oldest'].use.toLocaleString() : '—'}
                    note={r.uiUse['event-oldest'].open || r.uiUse['event-oldest'].use ? k.eventViewNote(r.uiUse['event-oldest'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['event-oldest'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['row-moved']}
                    value={r.uiUse['row-moved'].open || r.uiUse['row-moved'].use ? r.uiUse['row-moved'].use.toLocaleString() : '—'}
                    note={r.uiUse['row-moved'].open || r.uiUse['row-moved'].use ? k.rowMovedNote(r.uiUse['row-moved'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['row-moved'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['markdown-export']}
                    value={r.uiUse['markdown-export'].open || r.uiUse['markdown-export'].use ? r.uiUse['markdown-export'].use.toLocaleString() : '—'}
                    note={r.uiUse['markdown-export'].open || r.uiUse['markdown-export'].use ? k.markdownExportNote(r.uiUse['markdown-export'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['markdown-export'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['markdown-reply']}
                    value={r.uiUse['markdown-reply'].open ? r.uiUse['markdown-reply'].use.toLocaleString() : '—'}
                    note={r.uiUse['markdown-reply'].open ? k.markdownReplyNote(r.uiUse['markdown-reply'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['markdown-reply'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['markdown-diff']}
                    value={r.uiUse['markdown-diff'].open ? r.uiUse['markdown-diff'].use.toLocaleString() : '—'}
                    note={
                      r.uiUse['markdown-diff'].open
                        ? k.markdownDiffNote(r.uiUse['markdown-diff'].open, r.markdownDiff.fullChars ? Math.round((r.markdownDiff.chars / r.markdownDiff.fullChars) * 100) : null)
                        : k.uiNotShown
                    }
                    series={r.daily.map((d) => d.uiUse['markdown-diff'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['inbox-row']}
                    value={r.uiUse['inbox-row'].open ? `${Math.round((r.uiUse['inbox-row'].use / r.uiUse['inbox-row'].open) * 100)}%` : '—'}
                    note={r.uiUse['inbox-row'].open ? k.inboxRowNote(r.uiUse['inbox-row'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['inbox-row'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.structureDiff}
                    value={r.structureDiff.runs ? r.structureDiff.runs.toLocaleString() : '—'}
                    note={
                      r.structureDiff.runs
                        ? k.structureDiffNote(r.structureDiff.outcomes.drawn ?? 0, r.structureDiff.pasted, r.structureDiff.outcomes.off ?? 0, r.structureDiff.medianMs)
                        : k.noStructureDiff
                    }
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['kpi-section']}
                    value={r.uiUse['kpi-section'].open ? r.uiUse['kpi-section'].use.toLocaleString() : '—'}
                    note={r.uiUse['kpi-section'].open ? k.kpiSectionNote(
                            r.uiUse['kpi-section'].open,
                            (Object.entries(r.kpiSections) as [KpiSectionId, number][]).map(([id, n]) => `${k.sections[id]} ${n.toLocaleString()}`).join(', '),
                          ) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['kpi-section'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['kpi-delta']}
                    value={r.uiUse['kpi-delta'].open ? `${percent(r.uiUse['kpi-delta'].use, r.uiUse['kpi-delta'].open)}%` : '—'}
                    note={r.uiUse['kpi-delta'].open ? k.kpiDeltaNote(r.uiUse['kpi-delta'].use, r.uiUse['kpi-delta'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['kpi-delta'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['kpi-note']}
                    value={r.uiUse['kpi-note'].open ? `${percent(r.uiUse['kpi-note'].use, r.uiUse['kpi-note'].open)}%` : '—'}
                    note={r.uiUse['kpi-note'].open ? k.kpiNoteNote(r.uiUse['kpi-note'].use, r.uiUse['kpi-note'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['kpi-note'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['row-pin']}
                    value={r.uiUse['row-pin'].open ? `${Math.round((r.uiUse['row-pin'].use / r.uiUse['row-pin'].open) * 100)}%` : '—'}
                    note={r.uiUse['row-pin'].open ? k.rowPinNote(r.uiUse['row-pin'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['row-pin'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['sidebar-filter']}
                    // Counted per project, so a filter started in one project can open an investigation in another.
                    value={r.uiUse['sidebar-filter'].open || r.uiUse['sidebar-filter'].use ? r.uiUse['sidebar-filter'].use.toLocaleString() : '—'}
                    note={r.uiUse['sidebar-filter'].open || r.uiUse['sidebar-filter'].use ? k.sidebarFilterNote(r.uiUse['sidebar-filter'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['sidebar-filter'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['label-filter']}
                    value={r.uiUse['label-filter'].open || r.uiUse['label-filter'].use ? r.uiUse['label-filter'].use.toLocaleString() : '—'}
                    note={r.uiUse['label-filter'].open || r.uiUse['label-filter'].use ? k.labelFilterNote(r.uiUse['label-filter'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['label-filter'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['status-filter']}
                    value={r.uiUse['status-filter'].open || r.uiUse['status-filter'].use ? r.uiUse['status-filter'].use.toLocaleString() : '—'}
                    note={r.uiUse['status-filter'].open || r.uiUse['status-filter'].use ? k.statusFilterNote(r.uiUse['status-filter'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['status-filter'])}
                    days={r.daily}
                  />
                  <Tile
                    title={k.uiVariants['header-new-investigation']}
                    value={r.uiUse['header-new-investigation'].open ? r.uiUse['header-new-investigation'].use.toLocaleString() : '—'}
                    note={r.uiUse['header-new-investigation'].open ? k.newInvestigationNote(r.uiUse['header-new-investigation'].open) : k.uiNotShown}
                    series={r.daily.map((d) => d.uiUse['header-new-investigation'])}
                    days={r.daily}
                  />
                </div>
                <h4 className="kpi-sub">{k.uiCompare}</h4>
                <div className="kpi-tiles">
                  {LAYOUT_VARIANTS.map((variant) => {
                    const { open: shown, use } = r.uiUse[variant];
                    return (
                      <Tile
                        key={variant}
                        title={k.uiVariants[variant]}
                        value={shown ? use.toLocaleString() : '—'}
                        note={shown ? k.uiUseNote(use, shown) : k.uiNotShown}
                        series={shown ? r.daily.map((d) => d.uiUse[variant]) : undefined}
                        top={Math.max(1, ...r.daily.flatMap((d) => LAYOUT_VARIANTS.map((v) => d.uiUse[v])))}
                        days={r.daily}
                      />
                    );
                  })}
                </div>
                <h4 className="kpi-sub" id={feedbackId}>
                  {k.featureFeedback}
                </h4>
                <p className="kpi-note">{k.featureFeedbackNote}</p>
                {FEEDBACK_FEATURES.every((f) => r.feedback.votes[f].good + r.feedback.votes[f].bad === 0) && r.feedback.notes.length === 0 ? (
                  <p className="kpi-empty">{k.noFeatureFeedback}</p>
                ) : (
                  <>
                    <table className="kpi-kinds" aria-labelledby={feedbackId}>
                      <thead>
                        <tr>
                          <th scope="col">{k.feedbackFeature}</th>
                          <th scope="col">{k.feedbackGood}</th>
                          <th scope="col">{k.feedbackBad}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {FEEDBACK_FEATURES.map((f) => (
                          <tr key={f}>
                            <th scope="row">{t.feedback.feature[f]}</th>
                            <td>{r.feedback.votes[f].good.toLocaleString(locale)}</td>
                            <td>{r.feedback.votes[f].bad.toLocaleString(locale)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {r.sinceReview.lists > 0 && <p className="kpi-note">{k.feedbackSinceRate(r.feedback.votes['since-list'].good + r.feedback.votes['since-list'].bad, r.sinceReview.lists)}</p>}
                    {r.feedback.notes.length > 0 && (
                      <>
                        <p className="kpi-note">{k.feedbackNotes}</p>
                        <ul className="kpi-feedback-notes">
                          {r.feedback.notes.map((note) => (
                            <li key={`${note.at}:${note.text}`}>
                              <time dateTime={note.at}>
                                {t.feedback.feature[note.feature]} · {new Date(note.at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
                              </time>
                              {note.text}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </>
                )}
              </KpiSection>
              <KpiSection id="cost" title={k.sections.cost} icon={Coins} defaultOpen={false} onExpand={recordSection}>
                <div className="kpi-tiles">
                  <Tile
                    title={k.tokens}
                    value={r.tokens.toLocaleString()}
                    hint={rateNote}
                    note={k.tokensNote(
                      cost(r.costUsd),
                      percent(r.draftTokens, r.tokens),
                      percent(r.modelTokens, r.tokens),
                      percent(r.audit.tokens, r.tokens),
                      r.draftMaxTokens.toLocaleString(),
                    )}
                    series={r.daily.map((d) => d.tokens)}
                    days={r.daily}
                  />
                  <Tile
                    title={k.writerCost}
                    value={r.writers ? cost(r.writers.costUsd) : '—'}
                    hint={rateNote}
                    note={
                      r.writers
                        ? k.writerCostNote(
                            r.writers.tokens.toLocaleString(),
                            r.writers.sessions,
                            percent(r.writers.measuredWrites, r.writers.agentWrites),
                            r.writers.unpricedTokens ? r.writers.unpricedTokens.toLocaleString() : '',
                          )
                        : k.noWriterCost
                    }
                    {...(r.writers ? { series: r.daily.map((d) => d.writerCostUsd ?? 0) } : {})}
                    days={r.daily}
                  />
                  <Tile
                    title={k.graphReplySize}
                    value={r.toolCalls.graphMedianBytes !== null ? kilobytes(r.toolCalls.graphMedianBytes) : '—'}
                    note={r.toolCalls.graphMaxBytes !== null ? k.graphReplySizeNote(r.toolCalls.graphReads, kilobytes(r.toolCalls.graphMaxBytes)) : k.noGraphReads}
                    days={r.daily}
                  />
                  <Tile
                    title={k.presetsInGraphReads}
                    value={r.toolCalls.presetsSent.toLocaleString()}
                    note={k.presetsInGraphReadsNote(r.toolCalls.presetsFromHook)}
                    days={r.daily}
                  />
                  <Tile
                    title={k.workspaceTraffic}
                    // Under an hour the first whole snapshot dominates, so the rate would mislead.
                    value={r.workspaceStream.hours >= 1 ? `${size(r.workspaceStream.bytes / r.workspaceStream.hours)}/h` : '—'}
                    note={r.workspaceStream.hours > 0 ? k.workspaceTrafficNote(minutes(r.workspaceStream.hours * 60), size(r.workspaceStream.bytes), Math.round((r.workspaceStream.patchHours / r.workspaceStream.hours) * 100)) : k.noWorkspaceTraffic}
                    days={r.daily}
                  />
                  <Tile
                    title={k.httpCompression}
                    value={r.http.raw > 0 ? `${Math.round((r.http.sent / r.http.raw) * 100)}%` : '—'}
                    note={r.http.raw > 0 || r.http.notModified > 0 ? k.httpCompressionNote(size(r.http.sent), size(r.http.raw), r.http.notModified) : k.noHttpTraffic}
                    days={r.daily}
                  />
                  <Tile
                    title={k.graphChangeReads}
                    value={r.toolCalls.changeReads.toLocaleString()}
                    note={k.graphChangeReadsNote(
                      r.toolCalls.changeMedianBytes !== null ? kilobytes(r.toolCalls.changeMedianBytes) : '—',
                      r.toolCalls.fullMedianBytes !== null ? kilobytes(r.toolCalls.fullMedianBytes) : '—',
                      r.toolCalls.fullAfterSince,
                    )}
                    days={r.daily}
                  />
                  <Tile
                    title={k.graphTraffic}
                    value={r.graphStream.hours >= 1 ? `${size(r.graphStream.bytes / r.graphStream.hours)}/h` : '—'}
                    note={r.graphStream.hours > 0 ? k.graphTrafficNote(minutes(r.graphStream.hours * 60), size(r.graphStream.bytes)) : k.noGraphTraffic}
                    // Per connected hour each day, the figure the KPI watch compares with the week before.
                    series={r.daily.map((d) => (d.streamHours >= 1 ? d.streamBytes / d.streamHours : null))}
                    days={r.daily}
                  />
                  <Tile
                    title={k.callsPerRequest}
                    value={r.toolCalls.callsPerRequest !== null ? r.toolCalls.callsPerRequest.toLocaleString() : '—'}
                    note={r.toolCalls.requests ? k.callsPerRequestNote(r.toolCalls.requests) : k.noRequestCalls}
                    days={r.daily}
                  />
                </div>
                {r.writers && (
                  <WriterCostList
                    writers={r.writers}
                    uiUse={r.uiUse['writer-cost']}
                    titles={titles}
                    onOpen={(investigationId) => {
                      recordWriterCost(investigationId, 'use');
                      dialog.current?.close();
                      onOpenInvestigation?.(investigationId);
                    }}
                  />
                )}
                {r.tokenHealth && <TokenHealthSection health={r.tokenHealth} />}
              </KpiSection>
              <KpiSection id="watch" title={k.sections.watch} icon={Activity} defaultOpen={false} onExpand={recordSection}>
                <div className="kpi-tiles">
                  {/* Only the project the settings pick records these, so the others leave the tile out. */}
                  {r.leftovers.appeared + r.leftovers.seen > 0 && (
                    <Tile
                      title={k.leftovers}
                      value={r.leftovers.goneMinutes === null ? '—' : Math.round(r.leftovers.goneMinutes).toLocaleString()}
                      note={k.leftoversNote(r.leftovers.appeared, r.leftovers.gone, r.leftovers.seen)}
                      days={r.daily}
                    />
                  )}
                  {r.processes.totalKb > 0 && (
                    <Tile
                      title={k.processesLinked}
                      value={`${Math.round((r.processes.linkedKb / r.processes.totalKb) * 100)}%`}
                      note={k.processesLinkedNote(r.processes.reads)}
                      days={r.daily}
                    />
                  )}
                  <Tile
                    title={k.kpiWatch}
                    value={r.kpiWatch.runs ? `${r.kpiWatch.flagged}/${r.kpiWatch.runs}` : '—'}
                    note={r.kpiWatch.runs ? k.kpiWatchNote(r.kpiWatch.changes.slice(0, 3).map((c) => c.metric).join(', ')) + (r.kpiWatch.memos ? k.kpiWatchMemos(r.kpiWatch.acted, r.kpiWatch.memos) : '') + (r.kpiWatch.opened.length ? k.kpiWatchOpened(r.kpiWatch.opened.length, r.kpiWatch.launched, r.kpiWatch.settled, r.kpiWatch.tokens === null ? null : SHORT.format(r.kpiWatch.tokens)) : '') : k.noKpiWatch}
                    days={r.daily}
                  />
                </div>
                <h4 className="kpi-sub" id={inspectionsId}>
                  {k.inspections}
                </h4>
                <p className="kpi-note">{k.inspectionsNote(r.inspections.runs)}</p>
                {r.inspections.inspected > 0 && (
                  <p className="kpi-note">{k.inspectionsSummary(r.inspections.inspected, r.inspections.opened, r.inspections.acted, r.inspections.tokens.toLocaleString())}</p>
                )}
                {r.inspections.triggers.length === 0 ? (
                  <p className="kpi-empty">{k.noInspections}</p>
                ) : (
                  <table className="kpi-kinds kpi-due" aria-labelledby={inspectionsId}>
                    <thead>
                      <tr>
                        <th scope="col">{k.inspectionMetric}</th>
                        <th scope="col">{k.inspectionReason}</th>
                        <th scope="col">{k.inspectionCounts}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.inspections.triggers.map((trigger) => (
                        <tr key={`${trigger.at}:${trigger.key}`}>
                          <th scope="row">
                            {k.inspectMetrics[trigger.metric]}
                            <time className="kpi-due-sub" dateTime={trigger.at}>
                              {new Date(trigger.at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
                            </time>
                          </th>
                          <td>
                            {k.inspectReasons[trigger.reason]}
                            {trigger.target && <span className="kpi-due-sub kpi-due-target">{trigger.target.split('/').slice(1).join('/')}</span>}
                          </td>
                          <td>
                            {trigger.uses} / {trigger.opportunities}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </KpiSection>
            </>
          )}
        </div>
        </NoteReads.Provider>
      </dialog>
    </>
  );
}
