import { useState } from 'react';
import { ExternalLink, Globe } from 'lucide-react';
import type { NodeReference } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { GithubLinkStatus } from './GithubLinkStatus.tsx';
import { describeReferenceUrl, parseHttpUrl, resolveFaviconUrl } from './references.ts';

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
