import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CircleCheck, CircleDot, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, RotateCw } from 'lucide-react';
import type { GraphNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { requestJson } from '../sse/http.ts';
import {
  GITHUB_LINK_STATUS_PATH,
  MAX_GITHUB_LINKS_PER_REQUEST,
  githubLinkKey,
  type GithubLinkState,
  type GithubLinkStatusResponse,
} from '../sse/protocol.ts';
import { IconButton } from './IconButton.tsx';
import { collectCitedLinks } from './references.ts';

interface GithubStates {
  states: Record<string, GithubLinkState>;
  refreshing: ReadonlySet<string>;
  refresh: (url: string) => void;
}

const GithubStatesContext = createContext<GithubStates>({ states: {}, refreshing: new Set(), refresh: () => {} });

/** States keyed by `githubLinkKey`, so a reference and a body link to the same item share one. */
const fetchStates = async (urls: string[], refresh: boolean): Promise<Record<string, GithubLinkState>> => {
  const res = await requestJson<GithubLinkStatusResponse>(GITHUB_LINK_STATUS_PATH, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ urls, refresh }),
  });
  return Object.fromEntries(Object.entries(res.states).map(([url, state]) => [githubLinkKey(url), state]));
};

/**
 * Asks the server once for the states of every GitHub pull request and issue
 * link the nodes cite, again only when that set of links changes. Without a
 * server, a token or GitHub, cards simply show no state.
 */
export function GithubLinkStatusProvider({ nodes, children }: { nodes: readonly GraphNode[]; children: ReactNode }) {
  const [states, setStates] = useState<Record<string, GithubLinkState>>({});
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set());
  const urls = useMemo(
    () => collectCitedLinks(nodes).map((link) => link.url).filter((url) => githubLinkKey(url)).slice(0, MAX_GITHUB_LINKS_PER_REQUEST),
    [nodes],
  );
  const urlsKey = urls.join('\n');

  useEffect(() => {
    if (urls.length === 0) return;
    let live = true;
    fetchStates(urls, false)
      .then((found) => live && setStates((prev) => ({ ...prev, ...found })))
      .catch(() => {});
    return () => {
      live = false;
    };
    // `urls` changes identity on every graph update; only a different set of links asks again.
  }, [urlsKey]);

  const refresh = useCallback((url: string) => {
    const key = githubLinkKey(url);
    if (!key) return;
    setRefreshing((prev) => new Set(prev).add(key));
    fetchStates([url], true)
      .then((found) => setStates((prev) => ({ ...prev, ...found })))
      .catch(() => {})
      .finally(() =>
        setRefreshing((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        }),
      );
  }, []);

  const value = useMemo(() => ({ states, refreshing, refresh }), [states, refreshing, refresh]);
  return <GithubStatesContext.Provider value={value}>{children}</GithubStatesContext.Provider>;
}

const ICONS = {
  pull: { open: GitPullRequest, draft: GitPullRequestDraft, merged: GitMerge, closed: GitPullRequestClosed },
  issue: { open: CircleDot, draft: CircleDot, merged: CircleCheck, closed: CircleCheck },
} as const;

/** State icon, coloured like GitHub and named for screen readers, and reload button for a GitHub link; nothing for other links or before the state is known. */
export function GithubLinkStatus({ url, title }: { url: string; title: string }) {
  const { t } = useI18n();
  const { states, refreshing, refresh } = useContext(GithubStatesContext);
  const key = githubLinkKey(url);
  const state = key ? states[key] : undefined;
  if (!key || !state) return null;
  const Icon = ICONS[state.kind][state.state];
  const busy = refreshing.has(key);
  const label = `${t.inspector.githubKind[state.kind]}: ${t.inspector.githubState[state.state]}`;
  return (
    <span className="gh-status">
      <span className={`gh-status-icon kind-${state.kind} state-${state.state}`} role="img" aria-label={label} title={label}>
        <Icon aria-hidden />
      </span>
      <IconButton
        label={t.inspector.refreshGithubStateOf(title)}
        title={t.inspector.refreshGithubState}
        size="xs"
        className="gh-status-refresh"
        disabled={busy}
        aria-busy={busy}
        onClick={() => refresh(url)}
      >
        <RotateCw className="icon-xs" aria-hidden />
      </IconButton>
    </span>
  );
}
