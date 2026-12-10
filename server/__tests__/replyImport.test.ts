import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { workspacePaths } from "../../src/sse/protocol.ts";
import { extractOperations } from "../replyImport.ts";
import { createScenarioServer } from "../scenarioServer.ts";
import { listen } from "./sseTestClient.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

const post = (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("reply import", () => {
  it("takes the last JSON block with operations out of a whole chat reply", () => {
    const text =
      'Here is what I found.\n\n```json\n{"note": 1}\n```\n\nRecorded:\n\n```json\n{"operations": [{"op": "add_evidence"}]}\n```\n';
    expect(extractOperations(text)).toEqual({
      operations: [{ op: "add_evidence" }],
    });
    expect(
      extractOperations('```json\n{"operations": [,]}\n```'),
    ).toHaveProperty("problem", expect.stringContaining("not valid JSON"));
  });

  it("exports reply instructions, checks without writing, reports problems as a fix request, and applies with refs", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "verigraph-reply-"));
    const server = createScenarioServer({
      intervalMs: 100,
      draftsFile: path.join(dir, "drafts.jsonl"),
    });
    const http = await listen((req, res) =>
      server.middleware(req, res, () => res.writeHead(404).end()),
    );
    cleanups.push(
      () => rmSync(dir, { recursive: true, force: true }),
      () => server.dispose(),
      http.close,
    );
    await post(`${http.baseUrl}/api/projects`, { id: "ops", name: "Ops" });
    await post(`${http.baseUrl}/api/projects/ops/investigations`, {
      id: "slow-api",
      title: "Slow API response",
    });
    const base = `${http.baseUrl}${workspacePaths.graph("ops", "slow-api")}`;
    await post(`${base}/symptoms`, { title: "P99 above 3s", severity: "high" });

    const md = await (
      await fetch(
        `${http.baseUrl}${workspacePaths.graphMarkdown("ops", "slow-api", { reply: true })}`,
      )
    ).text();
    expect(md).toContain("## Request");
    expect(md).toContain("## How to reply");
    expect(md).toContain("Symptoms: S1.");

    const replyUrl = `${http.baseUrl}${workspacePaths.graphReply("ops", "slow-api")}`;
    const bad = await (
      await post(replyUrl, {
        text: '```json\n{"operations":[{"op":"add_evidence","title":"x","evaluations":[{"targetId":"H9","relation":"supports"}]}]}\n```',
      })
    ).json();
    expect(bad.ok).toBe(false);
    expect(bad.problems[0]).toEqual({
      index: 1,
      message: '"H9" is not an existing id.',
    });
    expect(bad.fixRequest).toContain("Operation 1:");

    const reply = `Pool looks saturated.\n\n\`\`\`json\n${JSON.stringify({
      operations: [
        {
          op: "add_hypothesis",
          ref: "pool",
          title: "DB pool saturated",
          links: [{ fromNodeId: "S1", relation: "suggests" }],
        },
        {
          op: "add_evidence",
          title: "All connections busy",
          evaluations: [{ targetId: "$pool", relation: "supports" }],
        },
      ],
    })}\n\`\`\``;
    const checked = await (await post(replyUrl, { text: reply })).json();
    expect(checked).toMatchObject({
      ok: true,
      applied: false,
      changes: [{ nodeId: "H1" }, { nodeId: "E1" }],
    });
    const before = await (await fetch(base)).json();
    expect(Object.keys(before.graph.nodes)).toEqual(["S1"]);

    const applied = await (
      await post(replyUrl, { text: reply, apply: true, agent: "Chat" })
    ).json();
    expect(applied).toMatchObject({ ok: true, applied: true });
    const after = await (await fetch(base)).json();
    expect(Object.keys(after.graph.nodes).sort()).toEqual(["E1", "H1", "S1"]);

    const again = await (await post(replyUrl, { text: reply })).json();
    expect(again.changes[0].duplicate).toBe(true);
  });
});
