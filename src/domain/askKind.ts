/**
 * The kind of question, guessed from its wording. Only choice questions get drafts: on merge and PR asks the first option matched the user as often as a draft did.
 * ponytail: keyword match on Japanese and English asks; tag questions at the source if kinds multiply.
 */
export function askKind(ask: string): 'merge' | 'pr' | 'choice' | 'other' {
  if (/マージ|merge/i.test(ask)) return 'merge';
  if (/PR を作|pull request|\bPR\b/i.test(ask)) return 'pr';
  if (/どちら|どれ|方針|案|選んで|which/i.test(ask)) return 'choice';
  return 'other';
}

/** Merge and PR asks, where the user picks the first option most of the time, so the form marks it as recommended. */
export const recommendsFirstOption = (ask: string): boolean => ['merge', 'pr'].includes(askKind(ask));
