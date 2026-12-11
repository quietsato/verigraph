import { describe, expect, it } from 'vitest';
import { formatSummary, paneTitles, parsePs, summarize } from '../../scripts/processUsage.mjs';

const PS = `
    1     0  20000   0.1 /sbin/launchd
  100     1  40000   1.5 /opt/homebrew/bin/herdr server
  200   100 150000  10.0 claude --model opus You are in charge of the Verigraph investigation demo/inc-4127. Pass projectId
  201   200   6000   0.0 node /work/verigraph/scripts/verigraph-mcp.mjs
  202   200   1400   0.0 /bin/zsh -c source snapshot && npx vitest run
  203   202  80000   2.0 node /work/verigraph/node_modules/.bin/vitest run
  204   203 120000  50.0 /usr/bin/node --require /work/verigraph/node_modules/vitest/worker.js
  300   100  90000   0.5 claude --resume 3ec0714e
  310   100  50000  90.0 /opt/antigravity -i You are in charge of the Verigraph investigation demo/inc-9. Pass
  400     1  16000   0.0 node server/main.ts
  500     1   3000   0.0 npm start
  501   500  10000   0.0 node scripts/verigraph-start.mjs
  502   501  60000   0.0 node server/main.ts
  600     1   2000   0.0 /usr/bin/node /other/app/index.js
`;

describe('summarize', () => {
  const titles = paneTitles(JSON.stringify({ result: { panes: [{ agent_session: { value: '3ec0714e' }, terminal_title_stripped: 'pane title' }] } }));
  const s = summarize(parsePs(PS), titles);

  it('totals each kind, without counting a shell wrapper as what it launches', () => {
    expect(s.kinds.map((k) => [k.kind, k.count])).toEqual([
      ['claude', 2],
      ['antigravity', 1],
      ['verigraph-mcp', 1],
      ['verigraph-server', 3],
      ['herdr', 1],
      ['vitest', 2],
      ['other, under an agent', 1],
      ['rest of system', 3],
    ]);
  });

  it('charges descendants to the agent that started them and labels it by investigation or pane', () => {
    expect(s.agents.map((a) => [a.label, a.count, a.rssKb])).toEqual([
      ['demo/inc-4127', 5, 357400],
      ['pane title', 1, 90000],
      ['demo/inc-9', 1, 50000],
    ]);
    expect(summarize(parsePs(PS), titles, 'cpu').agents[0]?.label).toBe('demo/inc-9');
  });

  it('lists whole left-behind trees by their root, but not unrelated ones', () => {
    expect(s.leftBehind.map((t) => [t.pid, t.count])).toEqual([
      [500, 3],
      [400, 1],
    ]);
    expect(formatSummary(s)).toContain('Left behind (parent exited): 2 trees');
  });
});

it('ties an agent started by another agent to the investigation and conversation of the nearest one above', () => {
  const rows = parsePs(`
  700     1 100000   1.0 claude --resume conv-a The Verigraph investigation demo/inc-4127 is waiting on you. Call
  710   700   5000   0.0 /bin/zsh -c claude -p summarize
  711   710  50000   2.0 claude -p summarize
  800     1  60000   0.0 claude
`);
  expect(summarize(rows).agents.map((a) => [a.pid, a.session, a.investigation])).toEqual([
    [700, 'conv-a', 'demo/inc-4127'],
    [800, undefined, undefined],
    [711, 'conv-a', 'demo/inc-4127'],
  ]);
});
