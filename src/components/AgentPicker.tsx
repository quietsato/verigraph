import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, History, Plus, Unlink } from 'lucide-react';
import type { LinkableAgent } from '../domain/workspace.ts';
import { postJson, requestJson } from '../sse/http.ts';
import {
  agentViewPasswordHeaders,
  type LaunchAgentInfo,
  type LaunchAgentRequest,
  type LaunchAgentResponse,
  type LaunchModel,
  type LaunchModelSuggestion,
} from '../sse/protocol.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { agentAuthRefusal, forgetPassword, rememberPassword, storedPassword } from '../sse/agentAuth.ts';
import { formatRelativeTime } from '../i18n/relativeTime.ts';
import { openMenuAt } from './CopyIdsMenu.tsx';
import { HERDR_STATUS_ICONS } from './HerdrAgentBadge.tsx';
import { isImeKey } from './keys.ts';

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
 * What the server says about starting an agent from this page: the form's defaults, a password to ask for
 * first on another machine, or why it cannot. `reason` is absent where the item should simply not show.
 */
type LaunchState =
  | { kind: 'loading' }
  | { kind: 'ready'; info: LaunchAgentInfo; password?: string }
  | { kind: 'password'; tries: number }
  | { kind: 'unavailable'; reason?: string };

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
  startLaunching = false,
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
  /** Opens on the start form rather than the list, for the menu's own start item. */
  startLaunching?: boolean;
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
  const [launch, setLaunch] = useState<LaunchState>({ kind: 'loading' });
  const [launching, setLaunching] = useState(startLaunching);

  // Another machine sends the agent view password, the one #109's sending keeps for the tab.
  const loadLaunch = (password = storedPassword()) => {
    if (!launchPath) return Promise.resolve();
    return requestJson<LaunchAgentInfo>(launchPath, { cache: 'no-store', headers: { Accept: 'application/json', ...agentViewPasswordHeaders(password) } })
      .then((info) => {
        rememberPassword(password);
        setLaunch(info.targets.length > 0 ? { kind: 'ready', info, password } : { kind: 'unavailable', reason: t.herdr.launchNoTarget });
      })
      .catch((error: unknown) => {
        const refusal = agentAuthRefusal(error);
        if (refusal?.kind === 'password') {
          forgetPassword();
          setLaunch((prev) => ({ kind: 'password', tries: prev.kind === 'password' ? prev.tries + 1 : 1 }));
        } else if (refusal?.kind === 'locked') {
          setLaunch({ kind: 'unavailable', reason: t.agentScreen.locked(refusal.retryAfterSec) });
        } else if (refusal?.kind === 'disabled') {
          setLaunch({ kind: 'unavailable', reason: t.herdr.launchLocalOnly });
        } else {
          setLaunch({ kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) });
        }
      });
  };

  useEffect(() => {
    void loadLaunch();
    // Once per opening: the picker is mounted only while open.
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
    if (isImeKey(e)) return;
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

  if (launching && launchPath) {
    // Opened straight from the menu, there is no list to go back to: the popover closes on Escape or a tap outside.
    const back = startLaunching
      ? undefined
      : () => {
          setLaunching(false);
          // The list view needs the search field's focus back; it was unmounted with it.
          requestAnimationFrame(() => inputRef.current?.focus());
        };
    if (launch.kind === 'ready') {
      return popover(
        <LaunchForm
          info={launch.info}
          password={launch.password}
          path={launchPath}
          onBack={back}
          onLaunched={(result) => {
            popoverRef.current?.hidePopover();
            onLaunched?.(result);
          }}
        />,
      );
    }
    return popover(
      <LaunchGate state={launch} onBack={back} onPassword={(password) => loadLaunch(password)} />,
    );
  }

  // In the list, starting is offered where the server allows it or asks for the password first.
  // The list below draws its own top border, so no separator here.
  const launchItem = (launch.kind === 'ready' || launch.kind === 'password') && (
    <button type="button" className="ws-inv-menu-item" onClick={() => setLaunching(true)}>
      <Plus className="icon-xs" aria-hidden />
      {`${t.herdr.launchAgent}…`}
    </button>
  );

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
      {launchItem}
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
    </>,
  );
}

/** Heading of the start views, with the way back to the list. */
function LaunchHead({ labelId, busy = false, onBack }: { labelId: string; busy?: boolean; onBack?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="ws-agent-launch-head">
      {onBack && (
        <button type="button" className="icon-btn" aria-label={t.herdr.launchBack} title={t.herdr.launchBack} onClick={onBack} disabled={busy}>
          <ChevronLeft className="icon-xs" aria-hidden />
        </button>
      )}
      <span className="ws-menu-label" id={labelId}>
        {t.herdr.launchAgent}
      </span>
    </div>
  );
}

/** Before the start form: the password another machine needs, or why this page cannot start an agent. */
function LaunchGate({
  state,
  onBack,
  onPassword,
}: {
  state: Exclude<LaunchState, { kind: 'ready' }>;
  onBack?: () => void;
  onPassword: (password: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const id = useId();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  if (state.kind !== 'password') {
    return (
      <div className="ws-agent-launch" aria-labelledby={`${id}-label`} role="group">
        <LaunchHead labelId={`${id}-label`} onBack={onBack} />
        {state.kind === 'loading' ? (
          <p className="ws-menu-label">{t.herdr.launchChecking}</p>
        ) : (
          <p className="ws-agent-launch-error" role="alert">
            {state.reason ?? t.herdr.launchLocalOnly}
          </p>
        )}
      </div>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // A password's spaces are part of it.
    if (!password || busy) return;
    setBusy(true);
    void onPassword(password).finally(() => {
      setBusy(false);
      setPassword('');
    });
  };

  return (
    <form className="ws-agent-launch" onSubmit={submit} aria-labelledby={`${id}-label`}>
      <LaunchHead labelId={`${id}-label`} busy={busy} onBack={onBack} />
      <label className="ws-agent-launch-field">
        {t.herdr.launchPassword}
        <input
          className="ws-agent-picker-input"
          type="password"
          required
          autoFocus
          autoComplete="current-password"
          aria-invalid={state.tries > 1}
          placeholder={t.herdr.launchPasswordPlaceholder}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          // Read-only rather than disabled keeps the focus here for the next try after a wrong one.
          readOnly={busy}
        />
      </label>
      {state.tries > 1 && (
        <p className="ws-agent-launch-error" role="alert">
          {t.herdr.launchWrongPassword}
        </p>
      )}
      <button type="submit" className="btn btn-primary ws-agent-launch-submit" disabled={busy}>
        {t.herdr.launchPasswordSubmit}
      </button>
    </form>
  );
}

/** Where and how to start the agent, filled in so that Enter starts it as suggested. */
type ModelChoice = 'auto' | LaunchModel;
const MODEL_CHOICES: readonly ModelChoice[] = ['auto', 'sonnet', 'opus'];
/** The last model choice, so a user who always picks Opus does not pick it every time. */
const MODEL_KEY = 'verigraph.launchModel';

export const storedModelChoice = (stored: string | null): ModelChoice => MODEL_CHOICES.find((c) => c === stored) ?? 'auto';

/** A session that wrote this recently may still be running outside herdr, where two copies would lose messages. */
const RECENT_WRITE_MS = 10 * 60_000;

function LaunchForm({
  info,
  password,
  path,
  onBack,
  onLaunched,
}: {
  info: LaunchAgentInfo;
  /** The agent view password this page got the form with, when it is on another machine. */
  password?: string;
  path: string;
  onBack?: () => void;
  onLaunched: (result: LaunchAgentResponse) => void;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const [target, setTarget] = useState(info.targets[0]!.id);
  const [cwd, setCwd] = useState(info.cwd ?? '');
  const [worktree, setWorktree] = useState(true);
  // ponytail: missing is checked on the Verigraph server's machine, so a session that ran over SSH looks missing too.
  const candidate = info.resume;
  const resumable = !!candidate && !candidate.running && !candidate.missing;
  const [resume, setResume] = useState(resumable);
  const [choice, setChoice] = useState(() => storedModelChoice(localStorage.getItem(MODEL_KEY)));
  const [suggestion, setSuggestion] = useState<LaunchModelSuggestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Judged once per form, and only while "auto" is chosen, since each judgment runs Haiku.
  const judging = choice === 'auto' && !suggestion;
  useEffect(() => {
    if (!judging) return;
    let live = true;
    requestJson<LaunchModelSuggestion>(`${path}/model?locale=${locale}`, { headers: agentViewPasswordHeaders(password) })
      .catch((): LaunchModelSuggestion => ({ model: 'sonnet', fallback: true }))
      .then((next) => live && setSuggestion(next));
    return () => {
      live = false;
    };
  }, [judging, path, password, locale]);

  const pickModel = (next: ModelChoice) => {
    setChoice(next);
    localStorage.setItem(MODEL_KEY, next);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const model = choice === 'auto' ? suggestion?.model : choice;
    if (!model) return;
    setBusy(true);
    setError(null);
    const body: LaunchAgentRequest =
      resume && candidate ? { target, cwd: candidate.cwd, worktree: false, model, resume: candidate.sessionId } : { target, cwd: cwd.trim(), worktree, model };
    postJson<LaunchAgentResponse>(path, body, agentViewPasswordHeaders(password))
      .then(onLaunched)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
      });
  };

  return (
    <form className="ws-agent-launch" onSubmit={submit} aria-labelledby={`${id}-label`}>
      <LaunchHead labelId={`${id}-label`} busy={busy} onBack={onBack} />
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
      {candidate && (
        <div className="ws-agent-launch-modes" role="radiogroup" aria-label={t.herdr.launchAgent}>
          <label className="ws-agent-launch-mode">
            <input type="radio" name={`${id}-mode`} checked={resume} onChange={() => setResume(true)} disabled={busy || !resumable} autoFocus={resumable} />
            <History size={14} aria-hidden />
            <span>
              {t.herdr.launchResume}
              <span className="ws-agent-launch-reason">
                {t.herdr.launchResumeDetail(candidate.sessionId.slice(0, 8), formatRelativeTime(candidate.lastWriteAt, locale))}
              </span>
              <span className="ws-agent-launch-reason ws-agent-launch-cwd" title={candidate.cwd}>
                <bdi dir="ltr">{candidate.cwd}</bdi>
              </span>
              {(candidate.running || candidate.missing) && (
                <span className="ws-agent-launch-reason ws-agent-launch-warn">{candidate.running ? t.herdr.launchResumeRunning : t.herdr.launchResumeMissing}</span>
              )}
              {resume && Date.now() - Date.parse(candidate.lastWriteAt) < RECENT_WRITE_MS && (
                <span className="ws-agent-launch-reason ws-agent-launch-warn" role="status">
                  {t.herdr.launchResumeRecent}
                </span>
              )}
            </span>
          </label>
          <label className="ws-agent-launch-mode">
            <input type="radio" name={`${id}-mode`} checked={!resume} onChange={() => setResume(false)} disabled={busy} />
            <Plus size={14} aria-hidden />
            {t.herdr.launchNew}
          </label>
        </div>
      )}
      {!resume && (
        <>
          <label className="ws-agent-launch-field">
            {t.herdr.launchDir}
            {/* The form takes the popover's focus, so the first field gets it. */}
            <input
              className="ws-agent-picker-input"
              required
              pattern="/.*"
              autoFocus
              spellCheck={false}
              placeholder={t.herdr.launchDirPlaceholder}
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className="ws-agent-launch-check">
            <input type="checkbox" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} disabled={busy} />
            {t.herdr.launchWorktree}
          </label>
        </>
      )}
      <label className="ws-agent-launch-field is-model">
        {t.herdr.launchModel}
        <select className="ws-agent-picker-input" value={choice} onChange={(e) => pickModel(e.target.value as ModelChoice)} disabled={busy}>
          {MODEL_CHOICES.map((option) => (
            <option key={option} value={option}>
              {t.herdr.launchModels[option]}
            </option>
          ))}
        </select>
      </label>
      {choice === 'auto' && (
        <p className="ws-agent-launch-hint" aria-live="polite">
          {!suggestion ? (
            t.herdr.launchModelJudging
          ) : suggestion.fallback ? (
            t.herdr.launchModelFallback(t.herdr.launchModels[suggestion.model])
          ) : (
            <>
              <strong>{t.herdr.launchModelSuggested(t.herdr.launchModels[suggestion.model])}</strong>
              {suggestion.reason && <span className="ws-agent-launch-reason">{suggestion.reason}</span>}
            </>
          )}
        </p>
      )}
      {error && (
        <p className="ws-agent-launch-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary ws-agent-launch-submit" disabled={busy || judging}>
        {busy ? t.herdr.launching : resume ? t.herdr.launchResumeSubmit : t.herdr.launchSubmit}
      </button>
    </form>
  );
}
