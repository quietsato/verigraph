import type { WorkspaceSnapshot } from './workspace.ts';

/**
 * A change between two workspace snapshots as a JSON Merge Patch (RFC 7396)
 * over their keyed form: `projects` and each project's `investigations` become
 * `{ order, byId }`, so one changed investigation sends only its own fields.
 * Other arrays are replaced whole; null deletes a field, so a snapshot
 * holding a null value cannot be patched and goes whole instead.
 */
export type WorkspacePatch = Record<string, unknown>;

type Json = unknown;
type Obj = Record<string, Json>;

const isObj = (v: Json): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function keyed(list: readonly { id: string }[], inner?: (item: Obj) => Obj): Obj {
  return {
    order: list.map((item) => item.id),
    byId: Object.fromEntries(list.map((item) => [item.id, inner ? inner(item as unknown as Obj) : item])),
  };
}

function unkeyed(value: Json, inner?: (item: Obj) => Obj): Obj[] {
  const { order, byId } = value as { order: string[]; byId: Record<string, Obj> };
  return order.map((id) => (inner ? inner(byId[id]!) : byId[id]!));
}

const toKeyed = (s: WorkspaceSnapshot): Obj => ({
  ...s,
  projects: keyed(s.projects, (p) => ({ ...p, investigations: keyed(p.investigations as { id: string }[]) })),
});

const fromKeyed = (k: Obj): WorkspaceSnapshot =>
  ({ ...k, projects: unkeyed(k.projects, (p) => ({ ...p, investigations: unkeyed(p.investigations) })) }) as unknown as WorkspaceSnapshot;

class NullValue extends Error {}

/** RFC 7396 patch turning `from` into `to`; undefined when they are equal. */
// Ids such as `__proto__` or `constructor` are valid, so keys are read with hasOwn and written to prototype-less objects.
function mergeDiff(from: Obj, to: Obj): Obj | undefined {
  const patch: Obj = Object.create(null);
  for (const key of Object.keys(from)) if (!Object.hasOwn(to, key)) patch[key] = null;
  for (const [key, value] of Object.entries(to)) {
    const old = Object.hasOwn(from, key) ? from[key] : undefined;
    if (value === null) throw new NullValue();
    if (isObj(old) && isObj(value)) {
      const inner = mergeDiff(old, value);
      if (inner) patch[key] = inner;
    } else if (JSON.stringify(old) !== JSON.stringify(value)) {
      patch[key] = value;
    }
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

/** RFC 7396 merge: applies `patch` to `target` without changing either. */
function mergeApply(target: Json, patch: Json): Json {
  if (!isObj(patch)) return patch;
  const out: Obj = Object.assign(Object.create(null), isObj(target) ? target : {});
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = mergeApply(Object.hasOwn(out, key) ? out[key] : undefined, value);
  }
  return out;
}

/** The patch from `from` to `to`; undefined when nothing changed, null when `to` must be sent whole. */
export function diffWorkspace(from: WorkspaceSnapshot, to: WorkspaceSnapshot): WorkspacePatch | undefined | null {
  try {
    return mergeDiff(toKeyed(from), toKeyed(to));
  } catch (error) {
    if (error instanceof NullValue) return null;
    throw error;
  }
}

export function applyWorkspacePatch(snapshot: WorkspaceSnapshot, patch: WorkspacePatch): WorkspaceSnapshot {
  return fromKeyed(mergeApply(toKeyed(snapshot), patch) as Obj);
}
