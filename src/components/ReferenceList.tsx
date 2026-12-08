import { useId, useRef, useState } from 'react';
import { ArrowDownUp, Check, ChevronDown, ExternalLink, Globe } from 'lucide-react';
import type { NodeReference } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { GithubLinkStatus } from './GithubLinkStatus.tsx';
import { closeMenuThen } from './InvestigationRow.tsx';
import { describeReferenceUrl, parseHttpUrl, resolveFaviconUrl, type ReferenceSort } from './references.ts';

/**
 * Cited sources of a node as a stack of link cards. With no references it
 * renders a quiet placeholder so the slot stays visible and invites citing.
 */
export function ReferenceList({ references }: { references: readonly NodeReference[] | undefined }) {
  const { t } = useI18n();
  if (!references || references.length === 0) {
    return <p className="ref-empty">{t.inspector.referencesEmpty}</p>;
  }
  return (
    <ul className="ref-list">
      {references.map((ref, i) => (
        <li key={`${i}:${ref.url}`}>
          <ReferenceCard reference={ref} />
        </li>
      ))}
    </ul>
  );
}

export function ReferenceCard({ reference, favicon = true }: { reference: NodeReference; favicon?: boolean }) {
  const { t } = useI18n();
  // The domain validator only admits http(s); re-check so a malformed
  // payload can never become a live `javascript:` link.
  const safeUrl = parseHttpUrl(reference.url)?.href;
  const title = <span className="ref-card-title">{reference.title}</span>;
  // The link covers the whole card, so the reload button beside a GitHub state sits on top of it, not inside it.
  return (
    <span className={`ref-card${safeUrl ? '' : ' is-disabled'}`} title={reference.url}>
      <Favicon src={favicon ? resolveFaviconUrl(reference) : null} />
      <span className="ref-card-body">
        {safeUrl ? (
          <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="ref-card-link" aria-label={t.inspector.openReference(reference.title)}>
            {title}
          </a>
        ) : (
          title
        )}
        <span className="ref-card-meta">
          {safeUrl && <GithubLinkStatus url={reference.url} title={reference.title} />}
          <span className="ref-card-url">{describeReferenceUrl(reference.url)}</span>
        </span>
      </span>
      {safeUrl && <ExternalLink className="ref-card-external icon-xs" aria-hidden />}
    </span>
  );
}

/** Favicon badge that falls back to a globe when the image cannot load (offline, internal hosts). */
function Favicon({ src }: { src: string | null }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = !src || failedSrc === src;
  return (
    <span className="ref-favicon" aria-hidden>
      {failed ? (
        <Globe className="icon-xs" strokeWidth={1.75} />
      ) : (
        <img
          src={src}
          alt=""
          width={16}
          height={16}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src)}
        />
      )}
    </span>
  );
}

/** Button showing the current order of a link list; it opens a menu of `orders` to pick from. */
export function LinkSortMenu<T extends ReferenceSort>({
  orders,
  order,
  onChange,
}: {
  orders: readonly T[];
  order: T;
  onChange: (order: T) => void;
}) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const openMenu = (button: HTMLElement) => {
    const menu = menuRef.current;
    if (!menu) return;
    const r = button.getBoundingClientRect();
    menu.style.top = `${r.bottom + 4}px`;
    menu.showPopover();
    // Right-align with the button, which sits at the right end of its header.
    menu.style.left = `${Math.max(8, r.right - menu.getBoundingClientRect().width)}px`;
  };
  return (
    <>
      <button
        type="button"
        className="related-nodes-sort link-sort"
        title={t.inspector.linkSortLabel}
        aria-label={`${t.inspector.linkSortLabel}: ${t.inspector.linkSort[order]}`}
        aria-haspopup="menu"
        aria-controls={menuId}
        aria-expanded={menuOpen}
        onClick={(e) => (menuOpen ? menuRef.current?.hidePopover() : openMenu(e.currentTarget))}
      >
        <ArrowDownUp className="icon-xs" aria-hidden />
        {t.inspector.linkSort[order]}
        <ChevronDown className="icon-xs" aria-hidden />
      </button>
      <div
        ref={menuRef}
        id={menuId}
        className="ws-inv-menu"
        role="menu"
        aria-label={t.inspector.linkSortLabel}
        popover="auto"
        onToggle={(e) => setMenuOpen(e.newState === 'open')}
      >
        {orders.map((o) => (
          <button
            key={o}
            type="button"
            role="menuitemradio"
            aria-checked={o === order}
            className="ws-inv-menu-item"
            title={o === 'updated' ? t.inspector.linkSortUpdatedHint : undefined}
            onClick={closeMenuThen(menuRef, () => onChange(o))}
          >
            {o === order ? <Check className="icon-xs" aria-hidden /> : <span className="ws-menu-check-space" aria-hidden />}
            {t.inspector.linkSort[o]}
          </button>
        ))}
      </div>
    </>
  );
}
