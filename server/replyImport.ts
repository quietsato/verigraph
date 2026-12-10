import { InvestigationAgent } from "../src/agent/investigationAgent.ts";
import { GraphStore } from "../src/domain/graphStore.ts";
import type { GraphNode } from "../src/domain/types.ts";
import type { ActorMeta } from "../src/domain/workspace.ts";
import {
  describeGraphError,
  runOperation,
  type GraphContext,
  type GraphOperationName,
} from "./graphOperations.ts";

/**
 * Turns a reply pasted from a chat-only agent into graph writes. The agent ends
 * its answer with a JSON code block `{ "operations": [...] }` whose items are
 * the MCP tool inputs plus `op`; `ref` names a node made in the reply and
 * `"$ref"` later stands for its id.
 */

export const REPLY_OPS = {
  add_hypothesis: "verigraph_add_hypothesis",
  add_evidence: "verigraph_add_evidence",
  add_next_action: "verigraph_add_next_action",
  update_hypothesis_status: "verigraph_update_hypothesis_status",
} as const satisfies Record<string, GraphOperationName>;

export const REPLY_MAX_OPERATIONS = 50;

export interface ReplyProblem {
  /** 1-based position in `operations`; absent when the block itself is unreadable. */
  index?: number;
  message: string;
}

export interface ReplyChange {
  index: number;
  op: string;
  nodeId: string;
  kind: GraphNode["kind"];
  title: string;
  status?: string;
  /** A node with the same title already existed, which suggests the reply was applied before. */
  duplicate?: boolean;
}

export type ReplyResult =
  /** `previousVersion`: the graph version before the reply was written, when it was. */
  | {
      ok: true;
      applied: boolean;
      changes: ReplyChange[];
      version: number;
      previousVersion?: number;
    }
  | { ok: false; problems: ReplyProblem[]; fixRequest: string };

type Operation = Record<string, unknown>;

const FENCE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n[ \t]*\1[ \t]*$/gm;

/** The last fenced block (or the whole text) that parses as an object with `operations`. */
export function extractOperations(
  text: string,
): { operations: Operation[] } | { problem: string } {
  const fenced = [...text.matchAll(FENCE)].map((m) => m[2]!).reverse();
  let parseError: string | undefined;
  for (const body of [...fenced, text.trim()]) {
    let value: unknown;
    try {
      value = JSON.parse(body);
    } catch (error) {
      if (fenced.includes(body) && body.includes('"operations"'))
        parseError ??= (error as Error).message;
      continue;
    }
    if (
      value &&
      typeof value === "object" &&
      Array.isArray((value as { operations?: unknown }).operations)
    ) {
      return { operations: (value as { operations: Operation[] }).operations };
    }
  }
  return {
    problem: parseError
      ? `The JSON block is not valid JSON: ${parseError}`
      : 'No JSON code block with an "operations" array was found at the end of the reply.',
  };
}

const ID_FIELDS = new Set(["id", "targetId", "fromNodeId"]);

/** Swaps `"$ref"` for the id it names and collects every node id the operation points at. */
function resolveIds(
  value: unknown,
  refs: ReadonlyMap<string, string>,
  found: { unknownRefs: Set<string>; ids: Set<string> },
  key?: string,
): unknown {
  if (typeof value === "string" && key && ID_FIELDS.has(key)) {
    if (!value.startsWith("$")) {
      found.ids.add(value);
      return value;
    }
    const id = refs.get(value.slice(1));
    if (id === undefined) found.unknownRefs.add(value);
    return id ?? value;
  }
  if (Array.isArray(value))
    return value.map((v) => resolveIds(v, refs, found, key));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolveIds(v, refs, found, k)]),
    );
  }
  return value;
}

function runAll(
  ctx: GraphContext,
  operations: readonly Operation[],
): { changes: ReplyChange[]; problems: ReplyProblem[] } {
  const titles = new Set(
    Object.values(ctx.store.getGraph().nodes).map((n) => n.title.trim()),
  );
  const ids = new Map<string, string>();
  const changes: ReplyChange[] = [];
  const problems: ReplyProblem[] = [];
  operations.forEach((raw, i) => {
    const index = i + 1;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      problems.push({
        index,
        message: "Each operation must be a JSON object.",
      });
      return;
    }
    const { op, ref, ...rest } = raw;
    const name =
      typeof op === "string"
        ? REPLY_OPS[op as keyof typeof REPLY_OPS]
        : undefined;
    if (!name) {
      problems.push({
        index,
        message: `"op" must be one of ${Object.keys(REPLY_OPS).join(", ")}.`,
      });
      return;
    }
    if (op !== "update_hypothesis_status" && "id" in rest) {
      problems.push({
        index,
        message:
          'Omit "id" on new nodes; the server assigns it. Use "ref" to point at the node later in the reply.',
      });
      return;
    }
    if (
      ref !== undefined &&
      (typeof ref !== "string" || !/^[A-Za-z0-9_-]+$/.test(ref) || ids.has(ref))
    ) {
      problems.push({
        index,
        message:
          '"ref" must be a new name made of letters, digits, "_" or "-".',
      });
      return;
    }
    const found = { unknownRefs: new Set<string>(), ids: new Set<string>() };
    const input = resolveIds(rest, ids, found);
    if (found.unknownRefs.size > 0) {
      problems.push({
        index,
        message: `${[...found.unknownRefs].join(", ")} is not a "ref" of an earlier operation.`,
      });
      return;
    }
    const missing = [...found.ids].filter((id) => !ctx.store.getNode(id));
    if (missing.length > 0) {
      problems.push({
        index,
        message: `${missing.map((id) => `"${id}"`).join(", ")} is not an existing id.`,
      });
      return;
    }
    try {
      const { node } = runOperation(ctx, name, input) as { node: GraphNode };
      if (typeof ref === "string") ids.set(ref, node.id);
      const added = op !== "update_hypothesis_status";
      changes.push({
        index,
        op: op as string,
        nodeId: node.id,
        kind: node.kind,
        title: node.title,
        ...("status" in node && typeof node.status === "string"
          ? { status: node.status }
          : {}),
        ...(added && titles.has(node.title.trim()) ? { duplicate: true } : {}),
      });
      titles.add(node.title.trim());
    } catch (error) {
      const described = describeGraphError(error);
      if (!described) throw error;
      problems.push({ index, message: described.body.error.message });
    }
  });
  return { changes, problems };
}

function fixRequestOf(problems: readonly ReplyProblem[]): string {
  const lines = problems.map(
    (p) => `- ${p.index ? `Operation ${p.index}: ` : ""}${p.message}`,
  );
  return [
    "Verigraph could not import your reply:",
    "",
    ...lines,
    "",
    "Reply with only the corrected ```json code block, containing all operations (keep the ones that had no problem). Use only the ids listed under 'How to reply'.",
  ].join("\n");
}

/**
 * Checks `text` by running its operations on a copy of the graph. With
 * `apply`, runs them on the real graph only when the copy took all of them,
 * in the same synchronous turn, so no other write lands between.
 */
export function importReply(
  ctx: GraphContext,
  text: string,
  options: { apply: boolean; actor: ActorMeta },
): ReplyResult {
  const extracted = extractOperations(text);
  if ("problem" in extracted)
    return {
      ok: false,
      problems: [{ message: extracted.problem }],
      fixRequest: fixRequestOf([{ message: extracted.problem }]),
    };
  const { operations } = extracted;
  if (operations.length > REPLY_MAX_OPERATIONS) {
    const problem = {
      message: `Send at most ${REPLY_MAX_OPERATIONS} operations at a time.`,
    };
    return {
      ok: false,
      problems: [problem],
      fixRequest: fixRequestOf([problem]),
    };
  }
  const store = new GraphStore({ restoredGraph: ctx.store.getGraph() });
  const copy: GraphContext = {
    ...ctx,
    store,
    agent: new InvestigationAgent(store),
    actor: options.actor,
    beforeWrite: () => {},
    recordActivity: undefined,
    recordInvariantCheck: undefined,
    logInvariantWarning: undefined,
  };
  const dry = runAll(copy, operations);
  if (dry.problems.length > 0)
    return {
      ok: false,
      problems: dry.problems,
      fixRequest: fixRequestOf(dry.problems),
    };
  if (!options.apply)
    return {
      ok: true,
      applied: false,
      changes: dry.changes,
      version: ctx.store.version,
    };
  // ponytail: no rollback if a write fails mid-way on the real graph (the copy skips beforeWrite); add one if that shows up.
  const previousVersion = ctx.store.version;
  const real = runAll({ ...ctx, actor: options.actor }, operations);
  if (real.problems.length > 0)
    throw new Error(
      `Reply passed the check but failed on apply: ${real.problems[0]!.message}`,
    );
  return {
    ok: true,
    applied: true,
    changes: real.changes,
    version: ctx.store.version,
    previousVersion,
  };
}
