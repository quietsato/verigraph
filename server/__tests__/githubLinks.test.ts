import { describe, expect, it, vi } from 'vitest';
import { WorkspaceRegistry } from '../workspaceRegistry.ts';
import { GITHUB_LINK_STATUS_PATH, githubLinkKey } from '../../src/sse/protocol.ts';
import { DEFAULT_TTL_MS, LINKS_PER_QUERY } from '../githubLinks.ts';
import { createScenarioServer, type ScenarioServerOptions } from '../scenarioServer.ts';
import { listen } from './sseTestClient.ts';

/** Stands in for api.github.com: answers each alias from the numbers asked, PRs even and issues odd, 404 for 9999; only 8 has a title. */
function fakeGithub() {
  const calls: { query: string; variables: Record<string, string>; auth: string | null }[] = [];
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, string> };
    calls.push({ query, variables, auth: new Headers(init?.headers).get('authorization') });
    const data: Record<string, Record<string, unknown>> = {};
    let repo = '';
    for (const [, r, item, n] of query.matchAll(/(r\d+): repository|(i\d+): issueOrPullRequest\(number: (\d+)\)/g)) {
      if (r) {
        repo = r;
        data[repo] = {};
        continue;
      }
      const num = Number(n);
      data[repo]![item!] =
        num === 9999
          ? null
          : num % 2 === 0
            ? { __typename: 'PullRequest', state: num % 4 === 0 ? 'MERGED' : 'OPEN', isDraft: num === 2, ...(num === 8 ? { title: 'Cap retries' } : {}) }
            : { __typename: 'Issue', state: num % 3 === 0 ? 'CLOSED' : 'OPEN' };
    }
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

async function setup(options: ScenarioServerOptions) {
  const runtime = createScenarioServer({ registry: new WorkspaceRegistry(), ...options });
  const http = await listen((req, res) => runtime.middleware(req, res, () => res.writeHead(404).end()));
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${http.baseUrl}${GITHUB_LINK_STATUS_PATH}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { post, close: async () => (await runtime.dispose(), await http.close()) };
}

const links = (count: number) =>
  Array.from({ length: count }, (_, i) => `https://github.com/example-org/repo-${i % 3}/${i % 2 === 0 ? 'pull' : 'issues'}/${i + 1}`);

describe('githubLinkKey', () => {
  it('takes only github.com pull request and issue links', () => {
    expect(githubLinkKey('https://github.com/Example-Org/Repo/pull/12/files')).toBe('example-org/repo#12');
    expect(githubLinkKey('https://github.com/example-org/repo/issues/3#issuecomment-1')).toBe('example-org/repo#3');
    expect(githubLinkKey('https://github.com/example-org/repo/commit/abc')).toBeNull();
    expect(githubLinkKey('https://git.example.local/example-org/repo/pull/1')).toBeNull();
    expect(githubLinkKey('http://github.com/example-org/repo/pull/1')).toBeNull();
  });
});

describe('GitHub link status route', () => {
  it('asks GitHub once for 30 links, then answers from the cache until refresh or expiry', async () => {
    let now = 0;
    const github = fakeGithub();
    const { post, close } = await setup({ githubLinks: { token: async () => 'test-token', fetch: github.fetch, now: () => now } });
    const urls = [...links(30), 'https://example.local/wiki/page', 'https://github.com/example-org/repo-0/pull/9999'];

    const first = (await (await post({ urls })).json()) as { states: Record<string, unknown> };
    expect(github.calls).toHaveLength(1);
    expect(github.calls[0]!.auth).toBe('bearer test-token');
    // Owner and name travel as variables, not inside the query text.
    expect(github.calls[0]!.query).not.toContain('example-org');
    expect(Object.keys(first.states)).toHaveLength(30);
    expect(first.states[urls[1]!]).toEqual({ kind: 'pull', state: 'draft' });
    expect(first.states[urls[3]!]).toEqual({ kind: 'pull', state: 'merged' });
    expect(first.states[urls[2]!]).toEqual({ kind: 'issue', state: 'closed' });
    expect(first.states[urls[0]!]).toEqual({ kind: 'issue', state: 'open' });

    await post({ urls });
    expect(github.calls).toHaveLength(1);

    await post({ urls: [urls[0]], refresh: true });
    expect(github.calls).toHaveLength(2);
    expect(github.calls[1]!.query.match(/issueOrPullRequest/g)).toHaveLength(1);

    now = DEFAULT_TTL_MS;
    await post({ urls });
    expect(github.calls).toHaveLength(3);
    await close();
  });

  it('gives the title only to this machine, since the token may read repositories the caller cannot', async () => {
    const github = fakeGithub();
    const { post, close } = await setup({ githubLinks: { token: async () => 't', fetch: github.fetch } });
    const url = 'https://github.com/example-org/repo-0/pull/8';
    expect(await (await post({ urls: [url] })).json()).toEqual({ states: { [url]: { kind: 'pull', state: 'merged', title: 'Cap retries' } } });
    expect(await (await post({ urls: [url] }, { 'X-Forwarded-For': '192.0.2.10' })).json()).toEqual({ states: { [url]: { kind: 'pull', state: 'merged' } } });
    await close();
  });

  it(`splits more than ${LINKS_PER_QUERY} links into requests of ${LINKS_PER_QUERY}`, async () => {
    const github = fakeGithub();
    const { post, close } = await setup({ githubLinks: { token: async () => 't', fetch: github.fetch } });
    const res = (await (await post({ urls: links(120) })).json()) as { states: Record<string, unknown> };
    expect(github.calls).toHaveLength(3);
    expect(Object.keys(res.states)).toHaveLength(120);
    await close();
  });

  it('answers no states without a token or when GitHub fails, and 404 when disabled', async () => {
    const github = fakeGithub();
    const noToken = await setup({ githubLinks: { token: async () => undefined, fetch: github.fetch } });
    expect(await (await noToken.post({ urls: links(3) })).json()).toEqual({ states: {} });
    expect(github.calls).toHaveLength(0);
    await noToken.close();

    const failing = await setup({ githubLinks: { token: async () => 't', fetch: (async () => new Response('', { status: 502 })) as typeof fetch } });
    expect(await (await failing.post({ urls: links(3) })).json()).toEqual({ states: {} });
    expect((await failing.post({ urls: 'nope' })).status).toBe(400);
    await failing.close();

    const disabled = await setup({});
    expect((await disabled.post({ urls: links(1) })).status).toBe(404);
    await disabled.close();
  });
});
