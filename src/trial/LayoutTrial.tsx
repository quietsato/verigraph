import { useUsage } from './useUsage.ts';
import { playback, stages, views, type Stage } from './usage.ts';
import { useRef, useState } from 'react';
import { Network, BookOpen, CornerUpLeft, ChartColumn } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext.tsx';
import './layoutTrial.css';

export type Layout = 'A' | 'B' | 'C';
export function trialFrom(search: string): Layout | null {
  const choice = new URLSearchParams(search).get('trial');
  return choice === 'A' || choice === 'B' || choice === 'C' ? choice : null;
}

export function LayoutTrial({ layout, change, graph, toggle, back, stage, scope, demo }: {
  stage: Stage | null; scope: string; demo: boolean;
  layout: Layout; change: (layout: Layout) => void;
  graph: boolean; toggle: () => void; back?: () => void;
}) {
  const { locale, t } = useI18n();
  const ja = locale === 'ja';
  const dialog = useRef<HTMLDialogElement>(null);
  const [inspecting, setInspecting] = useState(false);
  const usage = useUsage(scope, stage, graph ? 'graph' : layout, inspecting);
  const labels = { ...t.phase, ...(ja
    ? { start: '開始時', hypothesis: '仮説あり', checks: '証拠あり', conclusion: '結論あり', waiting: '回答待ち' }
    : { start: 'Start', hypothesis: 'Hypotheses', checks: 'Evidence', conclusion: 'Conclusion', waiting: 'Awaiting reply' }) };
  const modes = ja ? { A: 'グラフ中心', B: '論拠とグラフ', C: '論拠中心' }
                   : { A: 'Graph first', B: 'Reasoning + graph', C: 'Reasoning first' };
  const options = ja
    ? { A: 'グラフ中心（左にグラフ／右に結論）', B: '論拠とグラフ（左に論拠／右にグラフ）', C: '論拠中心（グラフはボタンで切替）' }
    : { A: 'Graph first (graph left, conclusion right)', B: 'Reasoning + graph (graph right)', C: 'Reasoning first (toggle graph)' };
  const title = ja ? '閲覧時間の計測（試用）' : 'View time (trial)';
  return <div className="layout-trial">
    <select aria-label={ja ? '表示形式' : 'Layout'} value={layout} onChange={e => {
      const next = e.target.value as Layout;
      usage.pick(next);
      change(next);
    }}>
      {(['A', 'B', 'C'] as const).map(m => <option value={m} key={m}>{options[m]}</option>)}
    </select>
    {layout === 'C' && <button type="button" onClick={() => { usage.pick(graph ? 'C' : 'graph'); toggle(); }}>
      {graph ? <BookOpen size={15} /> : <Network size={15} />}
      {graph ? (ja ? '論拠に戻る' : 'Back to reasoning') : (ja ? 'グラフを見る' : 'View graph')}
    </button>}
    {back && <button type="button" onClick={back}><CornerUpLeft size={15} />{ja ? '結論 C1 に戻る' : 'Back to C1'}</button>}
    <button type="button" aria-haspopup="dialog" onClick={() => {
      usage.read();
      setInspecting(true);
      dialog.current?.showModal();
    }}><ChartColumn size={16} />{title}{usage.enabled && <><span className="trial-dot" aria-hidden />{ja ? '計測中' : 'On'}</>}</button>
    <dialog ref={dialog} aria-label={title} onClose={() => setInspecting(false)}>
      <header><strong>{title}</strong>
        <button type="button" onClick={() => dialog.current?.close()}>{ja ? '閉じる' : 'Close'}</button>
      </header>
      <label><input type="checkbox" checked={usage.enabled} onChange={usage.toggle} />{ja ? 'このタブの閲覧時間を計測する' : 'Measure viewing time in this tab'}</label>
      <p>{ja ? 'オンにした時点から調査ごとに集計します。データはこのタブ内にのみ保存され、タブを閉じると消えます。サーバーには送信しません。' : 'Counts start when enabled, per investigation in this tab. Nothing is sent to the server.'}</p>
      {usage.volatile && <p role="alert">{ja ? '保存できません。調査の切り替えや再読み込みで記録が消えます。' : 'Storage unavailable. Switching investigations or reloading clears these counts.'}</p>}
      <table>
        <caption>{ja ? '閲覧時間 ／ 手動切替' : 'Foreground time / manual switches into each view'}</caption>
        <thead><tr><th>{demo ? (ja ? 'デモの進行' : 'Demo phase') : (ja ? '調査の状態' : 'Investigation state')}</th>
          <th>{modes.A}</th><th>{modes.B}</th><th>{modes.C}</th><th>{ja ? '論拠（グラフ表示）' : 'Graph while reading'}</th>
        </tr></thead>
        <tbody>{(demo ? playback : stages).map(s => <tr key={s} aria-current={stage === s ? 'true' : undefined}>
          <th scope="row">{labels[s]}{stage === s && (ja ? '（現在）' : ' (now)')}</th>
          {views.map(v => {
            const cell = usage.snapshot[s]?.[v];
            const sec = cell ? Math.round(cell.ms / 1000) : 0;
            return <td key={v}>{cell ? Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') + ' / ' + cell.picks + (ja ? '回' : '') : '—'}</td>;
          })}
        </tr>)}</tbody>
      </table>
      <p>{ja ? '時間は「分:秒」。別タブ・別アプリの閲覧中、この画面の表示中、最後の操作から90秒を超えた時間は除きます。初期表示や自動遷移は回数に含みません。' : 'Minutes and seconds exclude background time, this dialog and idle time beyond 90 seconds. Initial views and automatic transitions are not selections.'}</p>
      {!demo && <p>{ja ? '状態が重なる場合は下の行を優先します。結論があっても調査完了とは限りません。' : 'Later rows take priority. A conclusion does not imply completion.'}</p>}
      <button type="button" onClick={() => {
        if (window.confirm(ja ? 'この調査の計測データを消去しますか？' : 'Clear view usage for this investigation?')) usage.clear();
      }}>{ja ? 'この調査の計測データを消去' : 'Clear view usage'}</button>
    </dialog>
  </div>;
}
