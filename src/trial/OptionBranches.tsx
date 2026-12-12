import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Focus } from '../components/DecisionComparison.tsx';
import { optionStatus, selectedFirst } from '../domain/decision.ts';
import type { DecisionNode } from '../domain/types.ts';
import { useI18n } from '../i18n/I18nContext.tsx';

const mode = new URLSearchParams(globalThis.location?.search).get('branches');
export const branchMode = mode === 'all' || mode === 'selected' ? mode : null;

type Selection = { decision: string; focus: Focus };
const BranchContext = createContext<{
  selection?: Selection;
  setSelection: (value?: Selection) => void;
  onSelect: (id: string) => void;
} | null>(null);

export function BranchTrial({ children, onSelect }: { children: ReactNode; onSelect: (id: string) => void }) {
  const [selection, setSelection] = useState<Selection>();
  if (!branchMode) return children;
  return <BranchContext.Provider value={{ selection, setSelection, onSelect }}>{children}</BranchContext.Provider>;
}

export function useOptionFocus(decision: string): [Focus | undefined, (value?: Focus) => void] {
  const branch = useContext(BranchContext);
  const local = useState<Focus>();
  if (!branch) return local;
  return [branch.selection?.decision === decision ? branch.selection.focus : undefined,
    focus => branch.setSelection(focus && { decision, focus })];
}

export function OptionBranches({ node }: { node: DecisionNode }) {
  const branch = useContext(BranchContext);
  const { locale } = useI18n();
  if (!branch || !node.comparison) return null;
  const selected = branch.selection?.decision === node.id ? branch.selection.focus.id : undefined;
  return <div className="option-branches nodrag nopan nowheel" role="group" aria-label={node.comparison.question}>
    {selectedFirst(node.comparison.options).map(option =>
      <button type="button" key={option.id} title={option.title} aria-pressed={selected === option.id}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
        onClick={e => {
          e.stopPropagation();
          branch.onSelect(node.id);
          branch.setSelection({ decision: node.id, focus: { id: option.id } });
        }}>
        <span data-option={option.status}>{optionStatus(option.status, locale)}</span>
        <strong>{option.title}</strong>
      </button>)}
  </div>;
}
