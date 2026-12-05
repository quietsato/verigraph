#!/usr/bin/env node
// Claude Code PreToolUse hook for Verigraph MCP tools.
//
// Tells Verigraph which Claude Code session is about to call a tool, so the
// node it writes can offer `cd <cwd> && claude --resume <session>`. Claude Code
// sends the same id as `_meta["claudecode/toolUseId"]` on the MCP tool call,
// which is how Verigraph matches the two.
//
// Prints nothing and always exits 0: it never adds to the conversation, never
// makes a permission decision, and never blocks the tool call.
//
//   VERIGRAPH_URL       Verigraph base URL. Without it, the server recorded in
//                       server.json is used (see serverLocator.mjs), then http://127.0.0.1:5173.
//   VERIGRAPH_DATA_DIR  Data directory whose server.json to read (default: ~/.verigraph)
//
// Register it in ~/.claude/settings.json or a project's .claude/settings.json,
// matching the name the Verigraph MCP server was added under:
//
//   { "hooks": { "PreToolUse": [ { "matcher": "mcp__verigraph__.*",
//       "hooks": [ { "type": "command", "command": "node /path/to/verigraph/scripts/verigraph-claude-hook.mjs" } ] } ] } }
//
// Antigravity CLI needs no hook.

import { locateServer } from './serverLocator.mjs';

async function main() {
  const candidates = await locateServer();
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  const input = JSON.parse(text);
  const body = JSON.stringify({ toolUseId: input.tool_use_id, sessionId: input.session_id, cwd: input.cwd });
  for (const base of candidates) {
    try {
      await fetch(`${base}/api/claude-code/tool-uses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(2000),
      });
      return;
    } catch {
      // Try the next candidate; Verigraph being down must not affect the tool call.
    }
  }
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));
