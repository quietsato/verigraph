import { BookOpen, CornerUpLeft, Network } from 'lucide-react';
import { SettingSwitch } from '../components/SettingSwitch.tsx';
import { useI18n } from '../i18n/I18nContext.tsx';
import type { useUsage } from './useUsage.ts';
import { playback, stages, views, type Stage } from './usage.ts';
import './layoutTrial.css';

export type Layout = 'A' | 'B' | 'C';
export function trialFrom(search: string): Layout | null {
  const choice = new URLSearchParams(search).get('trial');
  return choice === 'A' || choice === 'B' || choice === 'C' ? choice : null;
}

function viewNames(ja: boolean) {
  return ja
    ? { A: 'グラフ', B: '分割', C: '文書' }
    : { A: 'Graph', B: 'Split', C: 'Document' };
}

function LayoutIcon({ mode }: { mode: Layout }) {
  return (
    <svg width="24" height="18" viewBox="0 0 24 18" fill="none" stroke="currentColor"
      strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="1" y="1" width="22" height="16" rx="2.5" />
      {mode === 'A' && <>
        <path d="M16 1v16M5 9l6-4m-6 4 6 4" />
        <g fill="currentColor" stroke="none"><circle cx="5" cy="9" r="1.8" /><circle cx="11" cy="5" r="1.8" /><circle cx="11" cy="13" r="1.8" /></g>
      </>}
      {mode === 'B' && <path d="M13 1v16M4.5 6h5M4.5 9h5M4.5 12h3M16 9l4-3m-4 3 4 3" />}
      {mode === 'C' && <path d="M6 5.5h12M6 9h12M6 12.5h8" />}
    </svg>
  );
}

const layouts = ['A', 'B', 'C'] as const;

export function LayoutTrial({ layout, change, graph, toggle, back }: {
  layout: Layout;
  change: (layout: Layout) => void;
  graph: boolean;
  toggle: () => void;
  back?: () => void;
}) {
  const ja = useI18n().locale === 'ja';
  const modes = viewNames(ja);
  const options = ja
    ? { A: 'グラフを大きく表示し、右に詳細を表示', B: '左に詳細、右にグラフを並べて表示', C: '本文だけを表示' }
    : { A: 'Large graph with details on the right', B: 'Details on the left, graph on the right', C: 'Show only the document' };
  return <div className="layout-trial">
    <div role="tablist" aria-label={ja ? '表示形式' : 'Layout'}>
      {layouts.map((m, index) => (
        <button key={m} type="button" role="tab" id={'trial-' + m} aria-controls="trial-view"
          aria-selected={layout === m} tabIndex={layout === m ? 0 : -1} title={options[m]}
          onClick={() => change(m)}
          onKeyDown={event => {
            if (event.altKey || event.metaKey || event.ctrlKey) return;
            const size = layouts.length;
            const next = {
              ArrowLeft: (index + size - 1) % size,
              ArrowRight: (index + 1) % size,
              Home: 0,
              End: size - 1,
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            event.stopPropagation();
            const choice = layouts[next]!;
            document.getElementById('trial-' + choice)?.focus();
            change(choice);
          }}>
          <LayoutIcon mode={m} />
          <span>{modes[m]}</span>
        </button>
      ))}
    </div>
    {layout === 'C' && <button type="button" onClick={toggle}>
      {graph ? <BookOpen size={15} /> : <Network size={15} />}
      {graph ? (ja ? '文書に戻る' : 'Back to document') : (ja ? 'グラフを見る' : 'View graph')}
    </button>}
    {back && <button type="button" onClick={back}><CornerUpLeft size={15} />{ja ? '結論 C1 に戻る' : 'Back to C1'}</button>}
  </div>;
}

export function TrialSettings({ usage, stage, demo }: {
  usage: ReturnType<typeof useUsage>;
  stage: Stage | null;
  demo: boolean;
}) {
  const { locale, t } = useI18n();
  const ja = locale === 'ja';
  const modes = viewNames(ja);
  const labels = { ...t.phase, ...(ja
    ? { start: '開始時', hypothesis: '仮説あり', checks: '証拠あり', conclusion: '結論あり', waiting: '回答待ち' }
    : { start: 'Start', hypothesis: 'Hypotheses', checks: 'Evidence', conclusion: 'Conclusion', waiting: 'Awaiting reply' }) };
  return <div className="trial-settings">
    <SettingSwitch label={ja ? 'このブラウザタブの閲覧時間を計測する（試用）' : 'Measure viewing time in this browser tab (trial)'}
      checked={usage.enabled} onChange={usage.toggle} />
    <p className="settings-note">{ja ? 'オンにした時点から調査ごとに集計します。データはこのタブ内にのみ保存され、タブを閉じると消えます。サーバーには送信しません。' : 'Counts start when enabled, per investigation in this browser tab. Nothing is sent to the server.'}</p>
    <details>
      <summary>{ja ? 'この調査の計測結果' : 'View usage for this investigation'}</summary>
      {usage.volatile && <p role="alert">{ja ? '保存できません。調査の切り替えや再読み込みで記録が消えます。' : 'Storage unavailable. Switching investigations or reloading clears these counts.'}</p>}
      <table>
        <caption>{ja ? '閲覧時間 ／ 手動切替' : 'Foreground time / manual switches into each view'}</caption>
        <thead><tr><th>{demo ? (ja ? 'デモの進行' : 'Demo phase') : (ja ? '調査の状態' : 'Investigation state')}</th>
          <th>{modes.A}</th><th>{modes.B}</th><th>{modes.C}</th><th>{ja ? '文書からグラフを表示' : 'Graph from document'}</th>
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
      <p>{ja ? '時間は「分:秒」。別タブ・別アプリの閲覧中、設定画面の表示中、最後の操作から90秒を超えた時間は除きます。初期表示や自動遷移は回数に含みません。' : 'Minutes and seconds exclude background time, settings and idle time beyond 90 seconds. Initial views and automatic transitions are not selections.'}</p>
      {!demo && <p>{ja ? '状態が重なる場合は下の行を優先します。結論があっても調査完了とは限りません。' : 'Later rows take priority. A conclusion does not imply completion.'}</p>}
      <button type="button" onClick={() => {
        if (window.confirm(ja ? 'この調査の計測データを消去しますか？' : 'Clear view usage for this investigation?')) usage.clear();
      }}>{ja ? 'この調査の計測データを消去' : 'Clear view usage'}</button>
    </details>
  </div>;
}
