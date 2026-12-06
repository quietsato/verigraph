import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Unlink } from 'lucide-react';
import type { LinkableAgent } from '../domain/workspace.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { openMenuAt } from './CopyIdsMenu.tsx';
import { HERDR_STATUS_ICONS } from './HerdrAgentBadge.tsx';

/** Agents waiting for input come first: they are the ones free to take an investigation. */
const free = (agent: LinkableAgent) => agent.status === 'idle' || agent.status === 'done';

/** Agents whose name or terminal title contains every word of `query`, free ones first. */
export function filterAgents(agents: readonly LinkableAgent[], query: string, unnamed: string): LinkableAgent[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return agents
    .filter((agent) => {
      const text = `${agent.name ?? unnamed} ${agent.title ?? ''}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => Number(free(b)) - Number(free(a)));
}

/**
 * Searchable list of the herdr agents to put in charge of an investigation,
 * opened from its row menu so the menu stays short however many agents run.
 * Mounted only while open, so each opening starts with an empty search.
 */
export function AgentPicker({
  at,
  agents,
  assigned,
  onAssign,
  onClose,
}: {
  at: { x: number; y: number };
  agents: readonly LinkableAgent[];
  /** The investigation already has an agent, which a pick replaces; offers unlinking it. */
  assigned: boolean;
  onAssign: (conversationId: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const listId = useId();
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const options = useMemo(() => filterAgents(agents, query, t.herdr.unnamed), [agents, query, t.herdr.unnamed]);
  const heading = assigned ? t.herdr.switchAgent : t.herdr.linkAgent;

  useEffect(() => {
    if (!popoverRef.current) return;
    openMenuAt(popoverRef.current, at.x, at.y);
    inputRef.current?.focus();
  }, [at.x, at.y]);

  const pick = (conversationId: string | null) => {
    popoverRef.current?.hidePopover();
    onAssign(conversationId);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (options.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    } else if (e.key === 'Enter' && options[active]) {
      e.preventDefault();
      pick(options[active].conversationId);
    }
  };

  return (
    <div
      ref={popoverRef}
      className="ws-inv-menu ws-agent-picker"
      popover="auto"
      onToggle={(e) => {
        if (e.newState === 'closed') onClose();
      }}
    >
      <div className="ws-menu-label" id={`${listId}-label`}>
        {heading}
      </div>
      <input
        ref={inputRef}
        className="ws-agent-picker-input"
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-labelledby={`${listId}-label`}
        aria-autocomplete="list"
        aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={t.herdr.searchAgents}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {/* Out of the tab order: the search field drives the list, and Chrome would otherwise focus it for scrolling. */}
      <ul id={listId} role="listbox" aria-labelledby={`${listId}-label`} className="ws-agent-picker-list" tabIndex={-1}>
        {options.map((agent, i) => {
          const Icon = HERDR_STATUS_ICONS[agent.status];
          return (
            <li
              key={agent.conversationId}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`ws-inv-menu-item has-value${i === active ? ' is-active' : ''}`}
              title={t.herdr.status[agent.status]}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(agent.conversationId)}
            >
              <Icon className="icon-xs" aria-hidden />
              <span className="ws-inv-menu-text">
                {agent.name ?? t.herdr.unnamed}
                {agent.title && <span className="ws-inv-menu-value is-prose">{agent.title}</span>}
              </span>
              <span className="visually-hidden">{t.herdr.status[agent.status]}</span>
            </li>
          );
        })}
        {options.length === 0 && (
          <li className="ws-menu-label" role="presentation">
            {agents.length === 0 ? t.herdr.noLinkableAgents : t.herdr.noMatchingAgents}
          </li>
        )}
      </ul>
      {assigned && (
        <>
          <hr className="ws-inv-menu-sep" />
          <button type="button" className="ws-inv-menu-item" onClick={() => pick(null)}>
            <Unlink className="icon-xs" aria-hidden />
            {t.herdr.unlinkAgent}
          </button>
        </>
      )}
    </div>
  );
}
