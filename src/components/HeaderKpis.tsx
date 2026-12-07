import { useEffect, useRef, useState } from 'react';
import { ChartLine, CircleCheck, CircleMinus, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import { KPI_API_PATH, type KpiDay, type KpiReport } from '../sse/protocol.ts';
import { requestJson } from '../sse/http.ts';
import { IconButton } from './IconButton.tsx';

const PERIODS = [7, 30, 0] as const;
type Period = (typeof PERIODS)[number];

/** A single-series trend; days without a value leave a gap. */
function Sparkline({ values, label }: { values: readonly (number | null)[]; label: string }) {
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  const step = values.length > 1 ? 100 / (values.length - 1) : 0;
  let d = '';
  values.forEach((v, i) => {
    if (v !== null) d += `${i === 0 || values[i - 1] === null ? 'M' : 'L'}${(i * step).toFixed(2)},${(28 - (v / max) * 26).toFixed(2)}`;
  });
  return (
    <svg className="kpi-spark" viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label={label}>
      <path d={d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Tile({ title, value, note, series, days }: { title: string; value: string; note: string; series?: (number | null)[]; days: KpiDay[] }) {
  return (
    <section className="kpi-tile">
      <h3>{title}</h3>
      <p className="kpi-value">{value}</p>
      <p className="kpi-note">{note}</p>
      {series && days.length > 1 && <Sparkline values={series} label={`${title}: ${days.map((d, i) => `${d.day} ${series[i] ?? '-'}`).join(', ')}`} />}
    </section>
  );
}

/** The steward's KPIs for the project on screen, in a panel the header opens. */
export function HeaderKpis({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const k = t.kpis;
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<Period>(7);
  const [report, setReport] = useState<KpiReport | 'error' | undefined>();

  useEffect(() => {
    if (!open) return;
    let live = true;
    setReport(undefined);
    const query = new URLSearchParams({ project: projectId, ...(period ? { days: String(period) } : {}) });
    requestJson<KpiReport>(`${KPI_API_PATH}?${query}`).then(
      (r) => live && setReport(r),
      () => live && setReport('error'),
    );
    return () => {
      live = false;
    };
  }, [open, period, projectId]);

  const show = () => {
    setOpen(true);
    dialog.current?.showModal();
  };

  const r = typeof report === 'object' ? report : undefined;
  const minutes = (m: number) => (m < 60 ? k.minutes(Math.round(m * 10) / 10) : k.hours(Math.round(m / 6) / 10));
  return (
    <>
      <IconButton className="header-icon-btn" label={k.open} aria-haspopup="dialog" aria-expanded={open} onClick={show}>
        <ChartLine />
      </IconButton>
      <dialog ref={dialog} className="kpi-panel" aria-labelledby="kpi-title" onClose={() => setOpen(false)} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
        <header className="kpi-head">
          <ChartLine aria-hidden />
          <h2 id="kpi-title">{k.title}</h2>
          <IconButton className="header-icon-btn" label={k.close} onClick={() => dialog.current?.close()}>
            <X />
          </IconButton>
        </header>
        <div className="kpi-periods" role="group" aria-label={k.period}>
          {PERIODS.map((p) => (
            <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {p ? k.days(p) : k.all}
            </button>
          ))}
        </div>
        {report === 'error' && <p className="kpi-empty">{k.error}</p>}
        {r && (
          <>
            <div className="kpi-tiles">
              <Tile title={k.adoption} value="—" note={k.adoptionPending} days={r.daily} />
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
                title={k.tokens}
                value={r.tokens.toLocaleString()}
                note={k.tokensNote(r.costUsd.toFixed(2), r.tokens ? Math.round((r.draftTokens / r.tokens) * 100) : 0)}
                series={r.daily.map((d) => d.tokens)}
                days={r.daily}
              />
            </div>
            <h3 className="kpi-sub">{k.byKind}</h3>
            {Object.keys(r.byKind).length === 0 ? (
              <p className="kpi-empty">{k.noKinds}</p>
            ) : (
              <table className="kpi-kinds">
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
                          <span className={`kpi-mark ${ahead ? 'is-ahead' : ''}`} title={ahead ? k.ahead : k.notAhead} aria-label={ahead ? k.ahead : k.notAhead}>
                            {ahead ? <CircleCheck /> : <CircleMinus />}
                          </span>
                          {c.draft}
                        </td>
                        <td>{c.first}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}
      </dialog>
    </>
  );
}
