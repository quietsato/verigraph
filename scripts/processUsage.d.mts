export interface PsRow { pid: number; ppid: number; rssKb: number; cpu: number; args: string }
export interface Total { count: number; rssKb: number; cpu: number }
export type SortBy = 'rss' | 'cpu';
export interface Summary {
  kinds: (Total & { kind: string })[];
  /** `investigation` is the `project/investigation` named in its prompt; `session` its conversation id. */
  agents: (Total & { pid: number; label: string; session?: string; investigation?: string })[];
  leftBehind: (Total & { pid: number; args: string })[];
}

export function kindOf(args: string): string;
export function parsePs(stdout: string): PsRow[];
export function paneTitles(stdout: string): Map<string, string>;
export function summarize(rows: PsRow[], titles?: Map<string, string>, sortBy?: SortBy): Summary;
export function formatSummary(summary: Summary, top?: number, sortBy?: SortBy): string;
export function collect(sortBy?: SortBy): Promise<Summary>;
