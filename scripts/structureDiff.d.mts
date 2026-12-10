export interface ExploreCandidate {
  id: string;
  title: string;
  requiresTrust?: boolean;
  needs?: unknown[];
  definition?: { relevance?: string[] };
}

export function pickCandidates(explore: { candidates?: ExploreCandidate[] } | undefined, changedFiles: readonly string[]): ExploreCandidate[];

export function compareSummary(stdout: string): string | null;

export function structureDiffSections(options: {
  range: string;
  pngPath: (id: string) => string;
  run: (cmd: string, args: string[]) => string;
  upload: (file: string, alt: string) => Promise<string>;
  warn: (message: string) => void;
}): Promise<{ outcome: 'no-tool' | 'no-candidate' | 'no-change' | 'failed' | 'drawn'; candidates: number; sections: string[] }>;
