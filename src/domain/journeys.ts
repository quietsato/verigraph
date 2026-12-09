import type { Timestamp } from './types.ts';

/**
 * A critical user journey of the product a project is about: who does what,
 * step by step, and what tells that it worked. The list is the yardstick
 * changes are measured against, so it is kept per project with the
 * workspace, in the order that matters most first. The user and agents both
 * write it; each item says who changed it last.
 */
export interface Journey {
  /** `J1`, `J2`, ... within one project; never reused. */
  id: string;
  title: string;
  /** Markdown: the user and the moment, the steps, and what success looks like. */
  body: string;
  /** Kept but out of use; nothing is ever deleted. */
  archived?: true;
  /** Names of the metrics that measure it, as the code counts them; a name the code no longer knows stays until someone removes it. */
  metrics?: string[];
  updatedAt: Timestamp;
  /** `human` for the user, otherwise the agent session's label. */
  updatedBy: string;
}

export interface ProjectJourneys {
  items: Journey[];
  /** The highest number an id was made from. */
  lastNumber: number;
}

/** What a writer sends for one journey; without `id` it is a new one. Leaving out `archived` or `metrics` keeps what the journey had. */
export interface JourneyInput {
  id?: string;
  title: string;
  body: string;
  archived?: boolean;
  metrics?: string[];
}

export const JOURNEY_LIMIT = 50;
export const JOURNEY_TITLE_MAX = 200;
export const JOURNEY_BODY_MAX = 8000;
export const JOURNEY_METRICS_MAX = 10;
export const JOURNEY_METRIC_NAME_MAX = 60;

export const JOURNEYS_GUIDANCE =
  "journeys[] lists this project's active critical user journeys (id and title), most important first. When starting a product change, cite the exact journey id (e.g. J1) in the objective or a hypothesis, or state that it serves none (maintenance). Call verigraph_list_journeys to read full steps; use verigraph_save_journey to add, update, or archive a journey when the product's journeys change.";

/** The input with what it left out taken from the journey it changes, so a writer that knows only some fields drops none. */
const filled = (input: JourneyInput, before?: Journey): Required<Omit<JourneyInput, 'id'>> => ({
  title: input.title,
  body: input.body,
  archived: input.archived ?? before?.archived === true,
  metrics: [...new Set(input.metrics ?? before?.metrics ?? [])],
});

const same = (a: Journey, input: JourneyInput) => {
  const next = filled(input, a);
  return a.title === next.title && a.body === next.body && (a.archived === true) === next.archived && (a.metrics ?? []).join('\n') === next.metrics.join('\n');
};

const made = (id: string, input: JourneyInput, by: string, now: Timestamp, before?: Journey): Journey => {
  const next = filled(input, before);
  return {
    id,
    title: next.title,
    body: next.body,
    ...(next.archived ? { archived: true as const } : {}),
    ...(next.metrics.length > 0 ? { metrics: next.metrics } : {}),
    updatedAt: now,
    updatedBy: by,
  };
};

/**
 * Replaces the list with `inputs`, in their order. An item that reads the
 * same keeps who changed it last; one without an id gets the next id. Every
 * existing journey must be among the inputs, so none is dropped by mistake:
 * returns the id that is missing or unknown instead of a list.
 */
export function replaceJourneys(current: ProjectJourneys, inputs: readonly JourneyInput[], by: string, now: Timestamp): ProjectJourneys | { missing: string } | { unknown: string } {
  const known = new Map(current.items.map((j) => [j.id, j]));
  const sent = new Set(inputs.flatMap((i) => (i.id ? [i.id] : [])));
  const missing = current.items.find((j) => !sent.has(j.id));
  if (missing) return { missing: missing.id };
  let lastNumber = current.lastNumber;
  const items: Journey[] = [];
  for (const input of inputs) {
    if (input.id === undefined) {
      lastNumber += 1;
      items.push(made(`J${lastNumber}`, input, by, now));
      continue;
    }
    const before = known.get(input.id);
    if (!before) return { unknown: input.id };
    items.push(same(before, input) ? before : made(before.id, input, by, now, before));
  }
  return { items, lastNumber };
}

/** Adds the journey at the end, or changes the one with its id in place. */
export function saveJourney(current: ProjectJourneys, input: JourneyInput, by: string, now: Timestamp): ProjectJourneys | { unknown: string } {
  if (input.id === undefined) return { items: [...current.items, made(`J${current.lastNumber + 1}`, input, by, now)], lastNumber: current.lastNumber + 1 };
  if (!current.items.some((j) => j.id === input.id)) return { unknown: input.id };
  return { ...current, items: current.items.map((j) => (j.id !== input.id || same(j, input) ? j : made(j.id, input, by, now, j))) };
}

/** What an agent gets when it opens an investigation: the journeys in use, by id and title. */
export const journeyTitles = (items: readonly Journey[]): { id: string; title: string }[] => items.filter((j) => !j.archived).map(({ id, title }) => ({ id, title }));
