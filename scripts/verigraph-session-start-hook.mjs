#!/usr/bin/env node
// Claude Code and Antigravity CLI SessionStart hook that puts the user's
// Verigraph presets into the session's context, so an agent follows them from
// its first turn, before it opens any investigation. With an investigation, it
// also puts in what the user asked for there: the objectives with their
// constraints and the memos already resolved into nodes. Claude Code also gets
// them back after a compaction.
//
// The hook input names no Verigraph project, so the project comes from
// VERIGRAPH_PROJECT in the environment Claude Code was started with. Without
// it, or when Verigraph is not running, the hook prints nothing. It always
// exits 0 and never blocks the session.
//
//   VERIGRAPH_PROJECT  Verigraph project id whose presets to inject
//   VERIGRAPH_INVESTIGATION  Investigation id in that project whose instructions to inject; Verigraph sets it when it launches an agent
//   VERIGRAPH_URL      Verigraph base URL (default: http://127.0.0.1:5173, then http://localhost:5173)
//
// Register it in ~/.claude/settings.json or a project's .claude/settings.json:
//
//   { "hooks": { "SessionStart": [ { "matcher": "startup|resume|clear|compact",
//       "hooks": [ { "type": "command", "command": "node /path/to/verigraph/scripts/verigraph-session-start-hook.mjs" } ] } ] } }
//
// and start Claude Code with the project, e.g. `VERIGRAPH_PROJECT=verigraph claude`.
//
// For Antigravity CLI, register it in ~/.gemini/config/hooks.json or a
// project's .agents/hooks.json, and start it with `VERIGRAPH_PROJECT=verigraph agy`:
//
//   { "verigraph-presets": { "SessionStart": [ { "type": "command",
//       "command": "node /path/to/verigraph/scripts/verigraph-session-start-hook.mjs" } ] } }
//
// Antigravity runs it once per new conversation, not again after a compaction.
// open_investigation still returns the presets, and get_graph returns them
// again after the user edits them, so sessions without this hook and edits
// made mid-session still reach the agent.

const project = process.env.VERIGRAPH_PROJECT?.trim();
const investigation = process.env.VERIGRAPH_INVESTIGATION?.trim();
const candidates = process.env.VERIGRAPH_URL
  ? [process.env.VERIGRAPH_URL.replace(/\/+$/, '')]
  : ['http://127.0.0.1:5173', 'http://localhost:5173'];

/** Antigravity's hook input is camelCase (`hookEventName`); Claude Code's is snake_case. */
async function readsAntigravityInput() {
  if (process.stdin.isTTY) return false; // Run by hand: assume Claude Code rather than wait for input.
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  try {
    return typeof JSON.parse(raw).hookEventName === 'string';
  } catch {
    return false;
  }
}

async function main() {
  if (!project) return;
  const antigravity = await readsAntigravityInput();
  for (const base of candidates) {
    let body;
    try {
      const query = `project=${encodeURIComponent(project)}${investigation ? `&investigation=${encodeURIComponent(investigation)}` : ''}`;
      const res = await fetch(`${base}/api/presets?${query}`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return;
      body = await res.json();
    } catch {
      continue; // Try the next candidate; Verigraph being down must not affect the session.
    }
    // A server without `?project=` answers with every preset unfiltered and no presetsGuidance.
    if (typeof body.presetsGuidance !== 'string' || !Array.isArray(body.presets)) return;
    const parts = [];
    if (body.presets.length > 0) parts.push(`Verigraph project "${project}". ${body.presetsGuidance}\n\npresets: ${JSON.stringify(body.presets)}`);
    if (body.humanInstructions) {
      parts.push(
        `Verigraph investigation ${project}/${investigation}. ${body.humanInstructionsGuidance}\n\nhumanInstructions: ${JSON.stringify(body.humanInstructions)}`,
      );
    }
    if (parts.length === 0) return;
    const additionalContext = parts.join('\n\n');
    // Wait for the write: stdout to a pipe is asynchronous on macOS, and process.exit would cut it off.
    const output = antigravity
      ? { injectSteps: [{ systemMessage: { systemMessage: additionalContext } }] }
      : { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } };
    await new Promise((resolve) => process.stdout.write(JSON.stringify(output), resolve));
    return;
  }
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));
