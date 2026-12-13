import { Pencil, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { optionStatus, selectedFirst } from '../domain/decision.ts';
import type { DecisionNode, DecisionOption } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { FieldDiff } from './FieldDiff.tsx';
import { useBackdropDismiss } from './useBackdropDismiss.ts';

type Notes = Record<string, string>;
type Scope = { projectId: string; investigationId: string };

function read(key: string, legacy: string, options: readonly DecisionOption[]): Notes {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'string')) as Notes;
    }
    const values: Notes = {};
    for (const o of options) {
      const text = localStorage.getItem(legacy + o.id);
      if (text) values['summary:' + o.id] = text;
    }
    return values;
  } catch { return {}; }
}

// Only the inspector uses these display values. Exports, history and prompts use the recorded node.
export function useDecisionNotes(node: DecisionNode, scope: Scope | null) {
  const { locale } = useI18n();
  const ja = locale === 'ja';
  const id = useId();
  const key = JSON.stringify([scope?.projectId, scope?.investigationId, node.id, node.createdAt]);
  const storage = 'verigraph:decision-notes:' + key;
  const legacy = 'verigraph:option-note:' + key + ':';
  const options = selectedFirst(node.comparison?.options ?? []);
  const [saved, setSaved] = useState<Notes>(() => scope ? read(storage, legacy, options) : {});
  const [draft, setDraft] = useState<Notes | null>(null);
  const [changes, setChanges] = useState(false);
  const [error, setError] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const dismiss = useBackdropDismiss();
  const panel = useRef<HTMLDivElement>(null);
  const editScroll = useRef(0);
  function switchTab(showDiff: boolean) {
    if (changes === showDiff) return;
    if (showDiff) editScroll.current = panel.current?.scrollTop ?? 0;
    setChanges(showDiff);
  }
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = changes ? 0 : editScroll.current;
  }, [changes]);
  const review = node.comparison?.phase === 'review';
  const fields = [
    { key: 'title', label: ja ? '表示名' : 'Display name', value: node.title },
    { key: 'summary', label: review ? (ja ? '検討の要約' : 'Review summary') : (ja ? '判断の要約' : 'Decision summary'), value: node.summary },
    ...options.flatMap((o, i) => {
      const heading = (ja ? '選択肢 ' : 'Option ') + (i + 1) + ' · ' + optionStatus(o.status, locale);
      return [
        { key: 'title:' + o.id, label: ja ? '案名' : 'Option name', value: o.title, group: o.title, heading },
        { key: 'summary:' + o.id, label: ja ? '案の概要' : 'Option summary', value: o.summary ?? '', group: o.title, heading },
      ];
    }),
  ];
  const values = draft ?? saved;
  const changed = fields.filter(f => (values[f.key] ?? f.value) !== f.value);
  const dirty = fields.some(f => (values[f.key] ?? f.value) !== (saved[f.key] ?? f.value));
  const invalid = fields.some(f => f.value && !(values[f.key] ?? f.value).trim());
  const action = dirty ? (ja ? '下書きを再開' : 'Resume draft') : (ja ? '自分用に表示を編集' : 'Edit personal view');

  useEffect(() => {
    if (!scope) return;
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === storage || e.key.startsWith(legacy)) {
        setSaved(read(storage, legacy, node.comparison?.options ?? []));
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [storage, legacy, node.comparison, scope]);

  function save() {
    if (!dirty || invalid) return;
    const next: Notes = {};
    for (const f of changed) {
      const text = values[f.key]!.trim();
      if (text && text !== f.value) next[f.key] = text;
    }
    try {
      // An empty object also supersedes any per-option notes from the earlier UI.
      localStorage.setItem(storage, JSON.stringify(next));
      setSaved(next);
      setDraft(null);
      modal.current?.close();
    } catch { setError(true); }
  }

  const editor = scope && <>
    <button type="button" className="option-note-pen" data-unsaved={dirty || undefined}
      title={action} aria-label={action} aria-haspopup="dialog" onClick={() => {
        switchTab(false);
        setError(false);
        modal.current?.showModal();
      }}><Pencil size={16} aria-hidden="true" /></button>
    {typeof document !== 'undefined' && createPortal(
      <dialog className="option-note-editor decision-editor" ref={modal} aria-labelledby={id} {...dismiss}>
        <header>
          <h2 id={id}>{node.id}　{ja ? '自分用に表示を編集' : 'Edit personal view'}</h2>
          <button type="button" aria-label={ja ? '閉じる' : 'Close'} onClick={() => modal.current?.close()}><X size={18}/></button>
        </header>
        <p>{ja ? '変更はこのブラウザにのみ保存され、元の記録や共有データは変わりません。'
          : 'Only visible in this browser. The record and shared content stay unchanged.'}</p>
        <div role="tablist" aria-label={ja ? '表示切り替え' : 'View'}>
          {[ja ? '編集' : 'Edit', (ja ? '差分' : 'Diff') + (changed.length ? ' (' + changed.length + ')' : '')].map((label, i) =>
            <button key={i} type="button" role="tab" id={id + i} aria-selected={changes === !!i}
              tabIndex={changes === !!i ? 0 : -1} aria-controls={id + '-panel'}
              onClick={() => switchTab(!!i)} onKeyDown={e => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                switchTab(!changes);
                document.getElementById(id + (1 - i))?.focus();
              }}>{label}</button>)}
        </div>
        <div ref={panel} role="tabpanel" id={id + '-panel'} aria-labelledby={id + Number(changes)}>
          <div hidden={changes}>
            {fields.map(f => {
              const group = 'group' in f ? f.group : '';
              const title = f.key.startsWith('title');
              const input = { value: values[f.key] ?? f.value, 'aria-label': group ? group + ' · ' + f.label : f.label,
                onChange: (e: { target: { value: string } }) => setDraft({ ...values, [f.key]: e.target.value }) };
              return <div key={f.key}>
                {title && 'heading' in f && <h3>{f.heading}</h3>}
                <label>{f.label}{title ? <input {...input}/> : <textarea rows={f.key === 'summary' ? 4 : 3} {...input}/>}</label>
              </div>;
            })}
          </div>
          {changes && <div>
            <p>{changed.length ? (ja ? '元の記録との差分' : 'Changes from the original record') :
              (ja ? '元の記録と同じです。' : 'No differences from the original.')}</p>
            {changed.map(f => <section key={f.key}>
              <div><strong>{'heading' in f ? f.heading + ' · ' : ''}{f.label}</strong>
                <button type="button" onClick={() => setDraft({ ...values, [f.key]: f.value })}>
                  {ja ? '元の記録に戻す' : 'Restore original'}
                </button>
              </div>
              <FieldDiff field="summary" before={f.value} after={values[f.key]!} keep={80}/>
            </section>)}
          </div>}
        </div>
        {invalid && <small role="alert">{ja ? '元の記録にある項目は空欄にできません。' : 'Recorded fields cannot be blank.'}</small>}
        {error && <small role="alert">{ja ? '保存できませんでした。ストレージ設定をご確認ください。' : 'Could not save. Check browser storage settings.'}</small>}
        <footer>
          <button type="button" onClick={() => { setDraft(null); modal.current?.close(); }}>{ja ? 'キャンセル' : 'Cancel'}</button>
          <button type="button" className="save-notes" disabled={!dirty || invalid} onClick={save}>{ja ? 'このブラウザに保存' : 'Save in this browser'}</button>
        </footer>
      </dialog>, document.body)}
  </>;
  return { editor, changed: Object.keys(saved).length > 0, title: saved.title ?? node.title, summary: saved.summary ?? node.summary,
    option: (o: DecisionOption) => ({ ...o, title: saved['title:' + o.id] ?? o.title, summary: saved['summary:' + o.id] ?? o.summary }) };
}
