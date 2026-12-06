import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, Plus, Unlink } from 'lucide-react';
import type { LinkableAgent } from '../domain/workspace.ts';
import { postJson, requestJson } from '../sse/http.ts';
import type { LaunchAgentInfo, LaunchAgentRequest, LaunchAgentResponse } from '../sse/protocol.ts';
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
  launchPath,
  onLaunched,
  onClose,
}: {
  at: { x: number; y: number };
  agents: readonly LinkableAgent[];
  /** The investigation already has an agent, which a pick replaces; offers unlinking it. */
  assigned: boolean;
  onAssign: (conversationId: string | null) => void;
  /** `workspacePaths.launchAgent` of the investigation; offers starting a new agent when the server allows it. */
  launchPath?: string;
  onLaunched?: (result: LaunchAgentResponse) => void;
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
  // The server answers only a page on its own machine with sending on, so elsewhere the item never shows.
  const [launchInfo, setLaunchInfo] = useState<LaunchAgentInfo | null>(null);
  const [launching, setLaunching] = useState(false);

  useEffect(() => {
    if (!launchPath) return;
    let live = true;
    requestJson<LaunchAgentInfo>(launchPath)
      .then((info) => live && info.targets.length > 0 && setLaunchInfo(info))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [launchPath]);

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

  const popover = (children: ReactNode) => (
    <div
      ref={popoverRef}
      className="ws-inv-menu ws-agent-picker"
      popover="auto"
      onToggle={(e) => {
        if (e.newState === 'closed') onClose();
      }}
    >
      {children}
    </div>
  );

  if (launching && launchInfo && launchPath) {
    return popover(
      <LaunchForm
        info={launchInfo}
        path={launchPath}
        onBack={() => setLaunching(false)}
        onLaunched={(result) => {
          popoverRef.current?.hidePopover();
          onLaunched?.(result);
        }}
      />,
    );
  }

  return popover(
    <>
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
      {launchInfo && (
        <>
          <hr className="ws-inv-menu-sep" />
          <button type="button" className="ws-inv-menu-item" onClick={() => setLaunching(true)}>
            <Plus className="icon-xs" aria-hidden />
            {`${t.herdr.launchAgent}…`}
          </button>
        </>
      )}
    </>,
  );
}

/** Where and how to start the agent, filled in so that Enter starts it as suggested. */
function LaunchForm({
  info,
  path,
  onBack,
  onLaunched,
}: {
  info: LaunchAgentInfo;
  path: string;
  onBack: () => void;
  onLaunched: (result: LaunchAgentResponse) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [target, setTarget] = useState(info.targets[0]!.id);
  const [cwd, setCwd] = useState(info.cwd ?? '');
  const [worktree, setWorktree] = useState(true);
  const [branch, setBranch] = useState(info.branch);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body: LaunchAgentRequest = { target, cwd: cwd.trim(), ...(worktree ? { branch: branch.trim() } : {}) };
    postJson<LaunchAgentResponse>(path, body)
      .then(onLaunched)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
      });
  };

  return (
    <form className="ws-agent-launch" onSubmit={submit} aria-labelledby={`${id}-label`}>
      <div className="ws-agent-launch-head">
        <button type="button" className="icon-btn" aria-label={t.herdr.launchBack} title={t.herdr.launchBack} onClick={onBack} disabled={busy}>
          <ChevronLeft className="icon-xs" aria-hidden />
        </button>
        <span className="ws-menu-label" id={`${id}-label`}>
          {t.herdr.launchAgent}
        </span>
      </div>
      {info.targets.length > 1 && (
        <label className="ws-agent-launch-field">
          {t.herdr.launchTarget}
          <select className="ws-agent-picker-input" value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
            {info.targets.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="ws-agent-launch-field">
        {t.herdr.launchDir}
        {/* The form takes the popover's focus, so the first field gets it. */}
        <input
          className="ws-agent-picker-input"
          required
          pattern="/.*"
          autoFocus
          spellCheck={false}
          value={cwd}
          onChange={(e) => setCwd(e.target.value)}
          disabled={busy}
        />
      </label>
      <label className="ws-agent-launch-check">
        <input type="checkbox" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} disabled={busy} />
        {t.herdr.launchWorktree}
      </label>
      {worktree && (
        <label className="ws-agent-launch-field">
          {t.herdr.launchBranch}
          <input className="ws-agent-picker-input" required spellCheck={false} value={branch} onChange={(e) => setBranch(e.target.value)} disabled={busy} />
        </label>
      )}
      {error && (
        <p className="ws-agent-launch-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary ws-agent-launch-submit" disabled={busy}>
        {busy ? t.herdr.launching : t.herdr.launchSubmit}
      </button>
    </form>
  );
}
