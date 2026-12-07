import { execFile } from 'node:child_process';
import { githubLinkKey, type GithubLinkState } from '../src/sse/protocol.ts';
import { errorMessage } from './errorMessage.ts';

/**
 * States of github.com pull request and issue links, for the pills beside
 * reference cards. Every link the browser asks about goes out in one GraphQL
 * request (aliases per repository and number), never one per link, and the
 * answers are kept for a few minutes so reopening an investigation does not
 * ask again. The token stays on the server.
 */

export interface GithubLinkStatusOptions {
  /** Defaults to `GITHUB_TOKEN`, `GH_TOKEN`, then `gh auth token`. Undefined: no token, so no states. */
  token?: () => Promise<string | undefined>;
  fetch?: typeof fetch;
  endpoint?: string;
  ttlMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

export interface GithubLinkStatus {
  /** States keyed by the URLs as sent; links that are not github.com PRs or issues, or that failed, are left out. */
  lookup: (urls: readonly string[], options?: { refresh?: boolean }) => Promise<Record<string, GithubLinkState>>;
}

export const DEFAULT_TTL_MS = 5 * 60_000;
/** Links per GraphQL request; GitHub limits a query's nodes, and 50 stays far below. */
export const LINKS_PER_QUERY = 50;
const TIMEOUT_MS = 10_000;

interface LinkRef {
  owner: string;
  name: string;
  number: number;
}

const parseKey = (key: string): LinkRef => {
  const [repo, number] = key.split('#') as [string, string];
  const [owner, name] = repo.split('/') as [string, string];
  return { owner, name, number: Number(number) };
};

const ghAuthToken = (): Promise<string | undefined> =>
  new Promise((resolve) => {
    execFile('gh', ['auth', 'token'], { timeout: 5000 }, (error, stdout) => resolve(error ? undefined : stdout.trim() || undefined));
  });

const defaultToken = async (): Promise<string | undefined> =>
  process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim() || (await ghAuthToken());

/** One query for up to `LINKS_PER_QUERY` links; owner and name go in as variables, never into the query text. */
export function buildQuery(keys: readonly string[]): { query: string; variables: Record<string, string>; aliases: Map<string, string> } {
  const repos = new Map<string, LinkRef[]>();
  for (const key of keys) {
    const ref = parseKey(key);
    const repo = `${ref.owner}/${ref.name}`;
    repos.set(repo, [...(repos.get(repo) ?? []), ref]);
  }
  const params: string[] = [];
  const fields: string[] = [];
  const variables: Record<string, string> = {};
  const aliases = new Map<string, string>();
  [...repos.values()].forEach((refs, r) => {
    params.push(`$o${r}: String!, $n${r}: String!`);
    variables[`o${r}`] = refs[0]!.owner;
    variables[`n${r}`] = refs[0]!.name;
    const items = refs.map((ref, i) => {
      aliases.set(`r${r}.i${i}`, `${ref.owner}/${ref.name}#${ref.number}`);
      return `i${i}: issueOrPullRequest(number: ${ref.number}) { __typename ... on PullRequest { state isDraft title } ... on Issue { state title } }`;
    });
    fields.push(`r${r}: repository(owner: $o${r}, name: $n${r}) { ${items.join(' ')} }`);
  });
  return { query: `query(${params.join(', ')}) { ${fields.join(' ')} }`, variables, aliases };
}

type Item = { __typename?: string; state?: string; isDraft?: boolean; title?: string } | null;

const toState = (item: Item): GithubLinkState | null => {
  if (!item?.state) return null;
  const kind = item.__typename === 'PullRequest' ? 'pull' : 'issue';
  const state =
    item.state === 'MERGED' ? 'merged' : item.state === 'CLOSED' ? 'closed' : item.isDraft ? 'draft' : 'open';
  return { kind, state, ...(item.title ? { title: item.title } : {}) };
};

export function createGithubLinkStatus(options: GithubLinkStatusOptions = {}): GithubLinkStatus {
  const token = options.token ?? defaultToken;
  const doFetch = options.fetch ?? fetch;
  const endpoint = options.endpoint ?? 'https://api.github.com/graphql';
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => {});
  // ponytail: grows with every distinct link seen; entries are tiny, prune on read if that ever matters.
  const cache = new Map<string, { state: GithubLinkState | null; at: number }>();

  const query = async (keys: readonly string[], auth: string): Promise<void> => {
    const { query, variables, aliases } = buildQuery(keys);
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `bearer ${auth}`, 'Content-Type': 'application/json', 'User-Agent': 'verigraph' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GitHub GraphQL answered ${res.status}`);
    // A missing repository or number comes back as null with an error beside the other answers.
    const body = (await res.json()) as { data?: Record<string, Record<string, Item> | null> | null };
    const at = now();
    for (const [alias, key] of aliases) {
      const [r, i] = alias.split('.') as [string, string];
      cache.set(key, { state: toState(body.data?.[r]?.[i] ?? null), at });
    }
  };

  return {
    lookup: async (urls, { refresh = false } = {}) => {
      const keyOf = new Map<string, string>();
      for (const url of urls) {
        const key = githubLinkKey(url);
        if (key) keyOf.set(url, key);
      }
      const fresh = (key: string) => {
        const hit = cache.get(key);
        return !refresh && hit !== undefined && now() - hit.at < ttlMs;
      };
      const missing = [...new Set(keyOf.values())].filter((key) => !fresh(key));
      if (missing.length > 0) {
        const auth = await token();
        if (auth) {
          for (let i = 0; i < missing.length; i += LINKS_PER_QUERY) {
            try {
              await query(missing.slice(i, i + LINKS_PER_QUERY), auth);
            } catch (error) {
              log(`GitHub link status failed: ${errorMessage(error)}`);
            }
          }
        }
      }
      const out: Record<string, GithubLinkState> = {};
      for (const [url, key] of keyOf) {
        const state = cache.get(key)?.state;
        if (state) out[url] = state;
      }
      return out;
    },
  };
}
