#!/usr/bin/env node
// Claude Code SessionStart hook that puts the user's Verigraph presets into
// the session's context, so an agent follows them from its first turn and
// gets them back after a compaction, before it opens any investigation.
//
// The hook input names no Verigraph project, so the project comes from
// VERIGRAPH_PROJECT in the environment Claude Code was started with. Without
// it, or when Verigraph is not running, the hook prints nothing. It always
// exits 0 and never blocks the session.
//
//   VERIGRAPH_PROJECT  Verigraph project id whose presets to inject
//   VERIGRAPH_URL      Verigraph base URL (default: http://127.0.0.1:5173, then http://localhost:5173)
//
// Register it in ~/.claude/settings.json or a project's .claude/settings.json:
//
//   { "hooks": { "SessionStart": [ { "matcher": "startup|resume|clear|compact",
//       "hooks": [ { "type": "command", "command": "node /path/to/verigraph/scripts/verigraph-session-start-hook.mjs" } ] } ] } }
//
// and start Claude Code with the project, e.g. `VERIGRAPH_PROJECT=verigraph claude`.
// open_investigation still returns the presets, and get_graph returns them
// again after the user edits them, so sessions without this hook and edits
// made mid-session still reach the agent.

const project = process.env.VERIGRAPH_PROJECT?.trim();
const candidates = process.env.VERIGRAPH_URL
  ? [process.env.VERIGRAPH_URL.replace(/\/+$/, '')]
  : ['http://127.0.0.1:5173', 'http://localhost:5173'];

async function main() {
  if (!project) return;
  for (const base of candidates) {
    let body;
    try {
      const res = await fetch(`${base}/api/presets?project=${encodeURIComponent(project)}`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return;
      body = await res.json();
    } catch {
      continue; // Try the next candidate; Verigraph being down must not affect the session.
    }
    // A server without `?project=` answers with every preset unfiltered and no presetsGuidance.
    if (typeof body.presetsGuidance !== 'string' || !Array.isArray(body.presets) || body.presets.length === 0) return;
    const additionalContext = `Verigraph project "${project}". ${body.presetsGuidance}\n\npresets: ${JSON.stringify(body.presets)}`;
    // Wait for the write: stdout to a pipe is asynchronous on macOS, and process.exit would cut it off.
    await new Promise((resolve) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }), resolve));
    return;
  }
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));
