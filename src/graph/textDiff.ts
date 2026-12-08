import { diffWords } from 'diff';

/** A run of text that both versions share, that only one of them has, or the mark for shared text left out. */
export interface DiffPart {
  value: string;
  kind: 'same' | 'added' | 'removed' | 'folded';
}

// Word boundaries from the engine's dictionaries, so text without spaces (Japanese) is not one long word.
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** Unchanged characters kept on each side of a change; the rest of a long shared run folds into an ellipsis. */
const CONTEXT = 80;

/** `parts` with the shared runs far from any change cut down to their edges, so a small change in a long text is easy to find. */
export function foldContext(parts: readonly DiffPart[], keep = CONTEXT): DiffPart[] {
  return parts.flatMap((part, i): DiffPart[] => {
    if (part.kind !== 'same') return [part];
    // By code point, so a cut never splits a surrogate pair.
    const chars = [...part.value];
    const head = i === 0 ? 0 : keep;
    const tail = i === parts.length - 1 ? 0 : keep;
    if (chars.length <= head + tail + 1) return [part];
    return [
      { value: chars.slice(0, head).join(''), kind: 'same' },
      { value: '…', kind: 'folded' },
      { value: tail ? chars.slice(-tail).join('') : '', kind: 'same' },
    ];
  });
}

/** What turns `before` into `after`, word by word, in reading order. */
export function diffText(before: string, after: string): DiffPart[] {
  return diffWords(before, after, { intlSegmenter: segmenter }).map((part) => ({
    value: part.value,
    kind: part.added ? 'added' : part.removed ? 'removed' : 'same',
  }));
}
