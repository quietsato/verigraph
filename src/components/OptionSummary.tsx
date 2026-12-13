import { Pencil } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isHttpUrl } from '../domain/dagValidator.ts';
import type { DecisionOption } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

// Personal wording never enters a decision snapshot, export, or agent request.
export function OptionSummary({ option, scope }: { option: DecisionOption; scope?: string }) {
  const ja = useI18n().locale === 'ja';
  const storageKey = 'verigraph:option-note:' + scope + ':' + option.id;
  const [note, setNote] = useState(() => {
    try { return scope ? localStorage.getItem(storageKey) : null; } catch { return null; }
  });
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const supplement = useRef<HTMLDialogElement>(null);
  const sources = (option.references ?? []).filter(r => isHttpUrl(r.url));
  const hasSupplement = sources.length > 0 || isHttpUrl(option.previewUrl) || !!option.revisit;
  const original = option.summary ?? '';
  const text = note ?? original;
  const action = original
    ? (ja ? '自分用の概要を編集' : 'Edit personal summary')
    : note ? (ja ? '自分用メモを編集' : 'Edit personal note')
      : (ja ? '自分用メモを追加' : 'Add personal note');
  const label = original ? (ja ? '自分用の概要' : 'Personal summary') : (ja ? '自分用メモ' : 'Personal note');

  useEffect(() => {
    if (!scope) return;
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setNote(event.newValue);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [scope, storageKey]);

  function save(value: string) {
    const next = value.trim() === original.trim() ? '' : value.trim();
    try {
      if (next) localStorage.setItem(storageKey, next);
      else localStorage.removeItem(storageKey);
      setNote(next || null);
      dialog.current?.close();
    } catch {
      setError(true);
    }
  }

  return <div className="option-overview">
    {note && <small>{label}</small>}
    {text && <div>{text}</div>}
    <div className="option-overview-tools">
      {hasSupplement && <button type="button" aria-haspopup="dialog"
        aria-label={option.title + (ja ? 'の補足を見る' : ' · View details')}
        onClick={() => supplement.current?.showModal()}>{ja ? '補足を見る' : 'View details'}</button>}
      {scope && <button type="button" className="option-note-pen" aria-haspopup="dialog"
        title={action + (ja ? '（このブラウザのみ）' : ' (this browser only)')}
        aria-label={option.title + ' · ' + action} onClick={() => {
          setDraft(text);
          setError(false);
          dialog.current?.showModal();
          dialog.current?.querySelector('textarea')?.focus();
        }}><Pencil size={15} aria-hidden="true" /></button>}
    </div>
    {hasSupplement && typeof document !== 'undefined' && createPortal(
      <dialog className="option-note-editor option-supplement" ref={supplement} aria-labelledby={heading + '-more'}>
        <h2 id={heading + '-more'}>{ja ? '「' + option.title + '」の補足' : option.title + ' · Details'}</h2>
        {original && <p>{original}</p>}
        {option.revisit && <><h3>{ja ? '見直す条件' : 'Revisit when'}</h3><p>{option.revisit}</p></>}
        {(sources.length > 0 || isHttpUrl(option.previewUrl)) && <h3>{ja ? '関連資料' : 'Related material'}</h3>}
        {sources.map((r, i) => <a key={i} href={r.url} target="_blank" rel="noreferrer">{r.title} ↗</a>)}
        {isHttpUrl(option.previewUrl) && <a href={option.previewUrl} target="_blank" rel="noreferrer">
          {ja ? '画面例を見る ↗' : 'View preview ↗'}
        </a>}
        <button type="button" onClick={() => supplement.current?.close()}>{ja ? '閉じる' : 'Close'}</button>
      </dialog>, document.body)}
    {scope && typeof document !== 'undefined' && createPortal(
      <dialog className="option-note-editor" ref={dialog} aria-labelledby={heading}>
        <form onSubmit={event => { event.preventDefault(); save(draft); }}>
          <h2 id={heading}>{ja ? '「' + option.title + '」の' + label : label + ' · ' + option.title}</h2>
          <p>{ja ? 'このブラウザだけに保存されます。共有やエージェントへの依頼には反映されません。'
            : 'Saved in this browser only. Excluded from sharing and agent requests.'}</p>
          <textarea aria-label={label} rows={5}
            value={draft} onChange={e => setDraft(e.target.value)} />
          {original && <details><summary>{ja ? '元の概要を見る' : 'View original summary'}</summary>
            <p>{original}</p></details>}
          {error && <p role="alert">{ja ? '保存できませんでした。ブラウザのストレージ設定をご確認ください。'
            : 'Could not save. Check browser storage settings.'}</p>}
          <div>
            {note && <button type="button" onClick={() => save('')}>
              {original ? (ja ? '元の概要に戻す' : 'Restore original') : (ja ? 'メモを削除' : 'Delete note')}
            </button>}
            <button type="button" onClick={() => dialog.current?.close()}>{ja ? 'キャンセル' : 'Cancel'}</button>
            <button type="submit" disabled={!draft.trim() || draft.trim() === text.trim()}>
              {ja ? 'このブラウザに保存' : 'Save in this browser'}
            </button>
          </div>
        </form>
      </dialog>, document.body)}
  </div>;
}
