import { diffText, foldContext, type DiffPart } from '../graph/textDiff.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

/** Fields whose text is compared word by word; the others are short values shown as before and after. */
const DIFFED_FIELDS: ReadonlySet<string> = new Set(['title', 'summary', 'detail', 'doneWhen']);

/** How one field of a node changed: the removed and added words marked, with long shared runs folded to `keep` characters a side. */
export function FieldDiff({ field, before, after, keep }: { field: string; before: string; after: string; keep?: number }) {
  const { t } = useI18n();
  const parts: DiffPart[] = DIFFED_FIELDS.has(field)
    ? foldContext(diffText(before, after), keep)
    : [
        { value: before, kind: 'removed' },
        { value: after, kind: 'added' },
      ];
  return (
    <p className="since-diff">
      {parts.map((part, i) =>
        !part.value ? null : part.kind === 'added' || part.kind === 'removed' ? (
          <Marked key={i} tag={part.kind === 'added' ? 'ins' : 'del'} value={part.value} />
        ) : part.kind === 'folded' ? (
          <span key={i} className="since-diff-folded" role="img" aria-label={t.since.folded} title={t.since.folded}>
            {part.value}
          </span>
        ) : (
          <span key={i}>{part.value}</span>
        ),
      )}
    </p>
  );
}

/** One mark per line, with the line breaks left outside, so a blank line does not show as an empty marked box. */
function Marked({ tag: Tag, value }: { tag: 'ins' | 'del'; value: string }) {
  return (
    <>
      {value.split(/(\n)/).map((line, i) => (line === '\n' || !line ? line : <Tag key={i}>{line}</Tag>))}
    </>
  );
}
