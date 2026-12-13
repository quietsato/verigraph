import { Pencil, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { isHttpUrl } from '../domain/dagValidator.ts';
import { isOptionImage } from '../domain/optionImages.ts';
import type { DecisionOption, NodeReference } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

function outside(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const r = event.currentTarget.getBoundingClientRect();
  return event.clientX < r.left || event.clientX >= r.right || event.clientY < r.top || event.clientY >= r.bottom;
}

// A selection or drag that starts inside the dialog must not dismiss it.
function useBackdropDismiss() {
  const startedOutside = useRef(false);
  return {
    onPointerDown(event: MouseEvent<HTMLDialogElement>) { startedOutside.current = outside(event); },
    onPointerCancel() { startedOutside.current = false; },
    onClick(event: MouseEvent<HTMLDialogElement>) {
      if (event.detail && startedOutside.current && outside(event)) event.currentTarget.close();
      startedOutside.current = false;
    },
  };
}

function DetailImage({ source, ja }: { source: NodeReference; ja: boolean }) {
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  const hint = full ? (ja ? '全体に戻す' : 'Fit image') : (ja ? '原寸で見る' : 'Actual size');
  if (failed) return <p>{ja ? '画像を読み込めませんでした。' : 'Could not load image.'}
    <a href={source.url} target="_blank" rel="noreferrer">{source.title} ↗</a></p>;
  return <figure className="option-image">
    <figcaption>{source.title}</figcaption>
    <div className="option-image-frame">
      <button type="button" aria-label={source.title + ' · ' + hint} title={hint}
        aria-pressed={full} onClick={() => setFull(!full)}>
        <img src={source.url} alt={source.title} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </button>
    </div>
    <button type="button" className="option-image-scale" onClick={() => setFull(!full)}>{hint}</button>
  </figure>;
}

// Personal wording never enters a decision snapshot, export, or agent request.
export function OptionSummary({ option, scope }: { option: DecisionOption; scope?: string }) {
  const ja = useI18n().locale === 'ja';
  const storageKey = 'verigraph:option-note:' + scope + ':' + option.id;
  const [note, setNote] = useState(() => {
    try { return scope ? localStorage.getItem(storageKey) : null; } catch { return null; }
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const supplement = useRef<HTMLDialogElement>(null);
  const [viewing, setViewing] = useState(false);
  const detailDismiss = useBackdropDismiss();
  const editDismiss = useBackdropDismiss();
  const sources = [...(option.references ?? [])];
  if (option.previewUrl && !sources.some(r => r.url === option.previewUrl)) {
    sources.push({ title: ja ? '画面例' : 'Preview', url: option.previewUrl });
  }
  const images = sources.filter(r => isOptionImage(r.url));
  const links = sources.filter(r => isHttpUrl(r.url) && !isOptionImage(r.url));
  const hasSupplement = images.length > 0 || links.length > 0 || !!option.revisit;
  const original = option.summary ?? '';
  const text = note ?? original;
  const unsaved = draft !== null && draft !== text;
  const action = unsaved ? (ja ? '下書きを再開' : 'Resume draft') : original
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
      setDraft(null);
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
        aria-label={option.title + (ja ? 'の詳細を見る' : ' · View details')}
        onClick={() => { setViewing(true); supplement.current?.showModal(); }}>{ja ? '詳細を見る' : 'View details'}</button>}
      {scope && <button type="button" className="option-note-pen" data-unsaved={unsaved || undefined} aria-haspopup="dialog"
        title={action + (ja ? '（このブラウザのみ）' : ' (this browser only)')}
        aria-label={option.title + ' · ' + action} onClick={() => {
          if (!unsaved) setDraft(text);
          setError(false);
          dialog.current?.showModal();
          dialog.current?.querySelector('textarea')?.focus();
        }}><Pencil size={15} aria-hidden="true" /></button>}
    </div>
    {hasSupplement && typeof document !== 'undefined' && createPortal(
      <dialog className="option-note-editor option-supplement" ref={supplement} aria-labelledby={heading + '-more'}
        {...detailDismiss} onClose={() => setViewing(false)} data-images={images.length > 0 || undefined}>
        <header>
          <h2 id={heading + '-more'}>{ja ? '「' + option.title + '」の詳細' : option.title + ' · Details'}</h2>
          <button type="button" aria-label={ja ? '閉じる' : 'Close'} onClick={() => supplement.current?.close()}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        {viewing && <div className="option-detail-body">
          {original && <p>{original}</p>}
          {images.map((source, i) => <DetailImage key={i} source={source} ja={ja} />)}
          {option.revisit && <><h3>{ja ? '見直す条件' : 'Revisit when'}</h3><p>{option.revisit}</p></>}
          {links.length > 0 && <h3>{ja ? '関連資料' : 'Related material'}</h3>}
          {links.map((r, i) => <a key={i} href={r.url} target="_blank" rel="noreferrer">{r.title} ↗</a>)}
        </div>}
      </dialog>, document.body)}
    {scope && typeof document !== 'undefined' && createPortal(
      <dialog className="option-note-editor" ref={dialog} aria-labelledby={heading} {...editDismiss}>
        <form onSubmit={event => { event.preventDefault(); save(draft ?? text); }}>
          <h2 id={heading}>{ja ? '「' + option.title + '」の' + label : label + ' · ' + option.title}</h2>
          <p>{ja ? 'このブラウザだけに保存されます。共有やエージェントへの依頼には反映されません。'
            : 'Saved in this browser only. Excluded from sharing and agent requests.'}</p>
          <textarea aria-label={label} rows={5}
            value={draft ?? text} onChange={e => setDraft(e.target.value)} />
          {unsaved && <small>{ja ? '外側を押して閉じても、この案を表示中はペンから下書きに戻れます。'
            : 'Dismiss and use the pen to resume while this option is open.'}</small>}
          {original && <details><summary>{ja ? '元の概要を見る' : 'View original summary'}</summary>
            <p>{original}</p></details>}
          {error && <p role="alert">{ja ? '保存できませんでした。ブラウザのストレージ設定をご確認ください。'
            : 'Could not save. Check browser storage settings.'}</p>}
          <div>
            {note && <button type="button" onClick={() => save('')}>
              {original ? (ja ? '元の概要に戻す' : 'Restore original') : (ja ? 'メモを削除' : 'Delete note')}
            </button>}
            <button type="button" onClick={() => { setDraft(null); dialog.current?.close(); }}>{ja ? 'キャンセル' : 'Cancel'}</button>
            <button type="submit" disabled={!draft?.trim() || draft.trim() === text.trim()}>
              {ja ? 'このブラウザに保存' : 'Save in this browser'}
            </button>
          </div>
        </form>
      </dialog>, document.body)}
  </div>;
}
