import { X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useBackdropDismiss } from './useBackdropDismiss.ts';
import { createPortal } from 'react-dom';
import { isHttpUrl } from '../domain/dagValidator.ts';
import { isOptionImage } from '../domain/optionImages.ts';
import type { DecisionOption, NodeReference } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

function DetailImage({ source, ja }: { source: NodeReference; ja: boolean }) {
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  const hint = full ? (ja ? '全体に戻す' : 'Fit image') : (ja ? '画像を原寸で見る' : 'Actual size');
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

export function OptionSummary({ option }: { option: DecisionOption }) {
  const ja = useI18n().locale === 'ja';
  const heading = useId();
  const supplement = useRef<HTMLDialogElement>(null);
  const [viewing, setViewing] = useState(false);
  const detailDismiss = useBackdropDismiss();
  const sources = [...(option.references ?? [])];
  if (option.previewUrl && !sources.some(r => r.url === option.previewUrl)) {
    sources.push({ title: ja ? '画面例' : 'Preview', url: option.previewUrl });
  }
  const images = sources.filter(r => isOptionImage(r.url));
  const links = sources.filter(r => isHttpUrl(r.url) && !isOptionImage(r.url));
  const hasSupplement = images.length > 0 || links.length > 0 || !!option.revisit;
  const original = option.summary ?? '';
  if (!original && !hasSupplement) return null;
  return <div className="option-overview">
    {original && <div>{original}</div>}
    {hasSupplement && <div className="option-overview-tools">
      <button type="button" aria-haspopup="dialog"
        aria-label={option.title + (ja ? 'の詳細を見る' : ' · View details')}
        onClick={() => { setViewing(true); supplement.current?.showModal(); }}>{ja ? '案の詳細' : 'Option details'}</button>
    </div>}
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
  </div>;
}
