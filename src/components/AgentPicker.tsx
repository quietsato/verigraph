import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, History, Plus, Unlink } from 'lucide-react';
import type { HerdrTarget, LinkableAgent } from '../domain/workspace.ts';
import { postJson, requestJson } from '../sse/http.ts';
import {
  LAUNCH_KPI_API_PATH,
  type LaunchAgentInfo,
  type LaunchAgentRequest,
  type LaunchAgentResponse,
  type LaunchChoice,
  type LaunchKpiRequest,
  type LaunchModelSuggestion,
  type LaunchOutcome,
} from '../sse/protocol.ts';
import { useI18n } from '../i18n/I18nContext.tsx';
import { agentAuthRefusal } from '../sse/agentAuth.ts';
import { AgentLoginForm } from './AgentLoginForm.tsx';
import { formatRelativeTime } from '../i18n/relativeTime.ts';
import { openMenuAt } from './CopyIdsMenu.tsx';
import { HERDR_STATUS_ICONS } from './HerdrAgentBadge.tsx';
import { isImeKey } from './keys.ts';
import { IconButton } from './IconButton.tsx';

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
 * What the server says about starting an agent from this page: the form's defaults, a login to ask for
 * first on another machine, or why it cannot. `reason` is absent where the item should simply not show.
 */
type LaunchState =
  | { kind: 'loading' }
  | { kind: 'ready'; info: LaunchAgentInfo }
  | { kind: 'password' }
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
  onLaunchOutcome,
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
  /** Hears how each start from the form went, for the KPIs. */
  onLaunchOutcome?: (outcome: LaunchOutcome) => void;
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

  // Another machine has to log in first; the browser sends the login cookie by itself.
  const loadLaunch = () => {
    if (!launchPath) return Promise.resolve();
    return requestJson<LaunchAgentInfo>(launchPath)
      .then((info) => {
        setLaunch(info.targets.length > 0 ? { kind: 'ready', info } : { kind: 'unavailable', reason: t.herdr.launchNoTarget });
      })
      .catch((error: unknown) => {
        const refusal = agentAuthRefusal(error);
        if (refusal?.kind === 'password') {
          setLaunch({ kind: 'password' });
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

  // The start form loads after the popover opens and grows, so keep its bottom in the window.
  useEffect(() => {
    const menu = popoverRef.current;
    if (!menu) return;
    const view = menu.ownerDocument.defaultView ?? window;
    // An observer only reports elements of its own window's document.
    const observer = new view.ResizeObserver(() => {
      const rect = menu.getBoundingClientRect();
      const { innerHeight } = view;
      if (rect.bottom > innerHeight - 8) menu.style.top = `${Math.max(8, innerHeight - rect.height - 8)}px`;
    });
    observer.observe(menu);
    return () => observer.disconnect();
  }, []);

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
          path={launchPath}
          onBack={back}
          onOutcome={onLaunchOutcome}
          onLaunched={(result) => {
            popoverRef.current?.hidePopover();
            onLaunched?.(result);
          }}
        />,
      );
    }
    return popover(
      <LaunchGate state={launch} onBack={back} onLoggedIn={() => void loadLaunch()} />,
    );
  }

  // In the list, starting is offered where the server allows it or asks for a login first.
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
        <IconButton className="icon-btn" label={t.herdr.launchBack} onClick={onBack} disabled={busy}>
          <ChevronLeft className="icon-xs" aria-hidden />
        </IconButton>
      )}
      <span className="ws-menu-label" id={labelId}>
        {t.herdr.launchAgent}
      </span>
    </div>
  );
}

/** Before the start form: the login another machine needs, or why this page cannot start an agent. */
function LaunchGate({
  state,
  onBack,
  onLoggedIn,
}: {
  state: Exclude<LaunchState, { kind: 'ready' }>;
  onBack?: () => void;
  onLoggedIn: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="ws-agent-launch" aria-labelledby={`${id}-label`} role="group">
      <LaunchHead labelId={`${id}-label`} onBack={onBack} />
      {state.kind === 'password' ? (
        <AgentLoginForm onLoggedIn={onLoggedIn} />
      ) : state.kind === 'loading' ? (
        <p className="ws-menu-label">{t.herdr.launchChecking}</p>
      ) : (
        <p className="ws-agent-launch-error" role="alert">
          {state.reason ?? t.herdr.launchLocalOnly}
        </p>
      )}
    </div>
  );
}

/** Where and how to start the agent, filled in so that Enter starts it as suggested. */
type ModelChoice = 'auto' | LaunchChoice;
const MODEL_CHOICES: readonly ModelChoice[] = ['auto', 'sonnet', 'opus', 'fable', 'antigravity'];
/** The last model choice, so a user who always picks Opus does not pick it every time. */
const MODEL_KEY = 'verigraph.launchModel';

export const storedModelChoice = (stored: string | null): ModelChoice => MODEL_CHOICES.find((c) => c === stored) ?? 'auto';

/** The launch form's wording for a refusal to start agents from this page, or undefined for other errors. */
function refusalMessage(error: unknown, t: ReturnType<typeof useI18n>['t']): string | undefined {
  const refusal = agentAuthRefusal(error);
  if (refusal?.kind === 'disabled') return t.herdr.launchLocalOnly;
  // A password to type or a lockout: the form shows the login.
  if (refusal) return t.herdr.launchLoginFirst;
  return undefined;
}

/** A launch that did not start, with the reason the KPIs record. */
export class LaunchFailure extends Error {
  readonly outcome: LaunchOutcome;
  constructor(message: string, outcome: LaunchOutcome) {
    super(message);
    this.outcome = outcome;
  }
}

/** The KPIs' reason for a failed launch. */
export function launchOutcome(error: unknown): LaunchOutcome {
  if (error instanceof LaunchFailure) return error.outcome;
  const refusal = agentAuthRefusal(error);
  return refusal ? (refusal.kind === 'disabled' ? 'local-only' : 'login') : 'failed';
}

export const startedOutcome = (result: LaunchAgentResponse): LaunchOutcome => (result.blocked ? 'blocked' : 'ok');

/** Records how a start went, or a creation without one; a server that keeps no KPIs ignores it. */
export function recordLaunch(body: LaunchKpiRequest) {
  postJson(LAUNCH_KPI_API_PATH, body).catch(() => {});
}

/** What the launch form sets for a new session, chosen before the investigation exists. */
export interface LaunchSettingsValue {
  target: string;
  cwd: string;
  worktree: boolean;
  model: ModelChoice;
}

/**
 * Starts a new agent with `settings`, or else with what the launch form would offer: the first
 * server, the project's directory, a new worktree and the last model choice. Throws, with the
 * form's wording, when the server leaves something to choose, so the caller can send the user to the form.
 */
export async function launchWithDefaults(
  path: string,
  locale: string,
  t: ReturnType<typeof useI18n>['t'],
  settings?: LaunchSettingsValue | null,
): Promise<LaunchAgentResponse> {
  let chosen = settings;
  if (!chosen) {
    let info: LaunchAgentInfo;
    try {
      info = await requestJson<LaunchAgentInfo>(path);
    } catch (error) {
      const message = refusalMessage(error, t);
      throw message ? new LaunchFailure(message, launchOutcome(error)) : error;
    }
    const target = info.targets[0];
    if (!target) throw new LaunchFailure(t.herdr.launchNoTarget, 'no-target');
    chosen = { target: target.id, cwd: info.cwd ?? '', worktree: true, model: storedModelChoice(localStorage.getItem(MODEL_KEY)) };
  }
  const cwd = chosen.cwd.trim();
  if (!cwd.startsWith('/')) throw new LaunchFailure(t.herdr.launchNoDir, 'no-dir');
  const model =
    chosen.model === 'auto'
      ? (await requestJson<LaunchModelSuggestion>(`${path}/model?locale=${locale}`).catch((): LaunchModelSuggestion => ({ model: 'sonnet' }))).model
      : chosen.model;
  return postJson<LaunchAgentResponse>(path, { target: chosen.target, cwd, worktree: chosen.worktree, model } satisfies LaunchAgentRequest);
}

function TargetField({ targets, value, onChange, busy }: { targets: readonly HerdrTarget[]; value: string; onChange: (target: string) => void; busy: boolean }) {
  const { t } = useI18n();
  if (targets.length < 2) return null;
  return (
    <label className="ws-agent-launch-field">
      {t.herdr.launchTarget}
      <select className="ws-agent-picker-input" value={value} onChange={(e) => onChange(e.target.value)} disabled={busy}>
        {targets.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function DirFields({
  cwd,
  worktree,
  onCwd,
  onWorktree,
  busy,
  autoFocus,
}: {
  cwd: string;
  worktree: boolean;
  onCwd: (cwd: string) => void;
  onWorktree: (worktree: boolean) => void;
  busy: boolean;
  autoFocus: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <label className="ws-agent-launch-field">
        {t.herdr.launchDir}
        <input
          className="ws-agent-picker-input"
          required
          pattern="/.*"
          autoFocus={autoFocus}
          spellCheck={false}
          title={cwd}
          placeholder={t.herdr.launchDirPlaceholder}
          value={cwd}
          onChange={(e) => onCwd(e.target.value)}
          disabled={busy}
        />
      </label>
      <label className="ws-agent-launch-check">
        <input type="checkbox" checked={worktree} onChange={(e) => onWorktree(e.target.checked)} disabled={busy} />
        {t.herdr.launchWorktree}
      </label>
    </>
  );
}

/** The model to start; the choice is kept for the next launch. */
function ModelField({ value, onChange, busy, resume = false }: { value: ModelChoice; onChange: (model: ModelChoice) => void; busy: boolean; resume?: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <label className="ws-agent-launch-field is-model">
        {t.herdr.launchModel}
        <select
          className="ws-agent-picker-input"
          value={value}
          onChange={(e) => {
            const next = e.target.value as ModelChoice;
            localStorage.setItem(MODEL_KEY, next);
            onChange(next);
          }}
          disabled={busy}
        >
          {MODEL_CHOICES.filter((option) => !(resume && option === 'antigravity')).map((option) => (
            <option key={option} value={option}>
              {t.herdr.launchModels[option]}
            </option>
          ))}
        </select>
      </label>
      {value === 'antigravity' && <p className="ws-agent-launch-hint">{t.herdr.launchAntigravityHint}</p>}
    </>
  );
}

/**
 * Loads the project's launch defaults at `path` for a form not submitted yet, and hands them to
 * `onLoad`; a null `path` loads nothing. `error` says why this page cannot start agents.
 */
export function useLaunchDefaults(path: string | null, onLoad: (value: LaunchSettingsValue) => void) {
  const { t } = useI18n();
  const [targets, setTargets] = useState<readonly HerdrTarget[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    setTargets([]);
    if (!path) return;
    let live = true;
    requestJson<LaunchAgentInfo>(path)
      .then((info) => {
        if (!live) return;
        const target = info.targets[0];
        if (!target) return setError(t.herdr.launchNoTarget);
        setTargets(info.targets);
        onLoad({ target: target.id, cwd: info.cwd ?? '', worktree: true, model: storedModelChoice(localStorage.getItem(MODEL_KEY)) });
      })
      .catch((err: unknown) => live && setError(refusalMessage(err, t) ?? (err instanceof Error ? err.message : String(err))));
    return () => {
      live = false;
    };
  }, [path]);
  return { targets, error };
}

/** Where and with which model Start runs, in one line beside the hidden launch options. */
export function LaunchSummary({ value }: { value: LaunchSettingsValue }) {
  const { t } = useI18n();
  const cwd = value.cwd.trim();
  const dir = cwd.startsWith('/') ? (cwd.split('/').filter(Boolean).pop() ?? '/') : t.herdr.launchSummaryNoDir;
  return <span title={cwd || undefined}>{`${dir} · ${t.herdr.launchModels[value.model]}`}</span>;
}

/** The launch form's fields for an investigation not created yet; `value` stays null until the defaults load. */
export function LaunchSettings({
  targets,
  error,
  value,
  onChange,
}: {
  targets: readonly HerdrTarget[];
  error: string | null;
  value: LaunchSettingsValue | null;
  onChange: (value: LaunchSettingsValue) => void;
}) {
  const { t } = useI18n();
  if (error) {
    return (
      <p className="ws-agent-launch-error" role="alert">
        {error}
      </p>
    );
  }
  if (!value) return <p className="ws-agent-launch-hint">{t.herdr.launchChecking}</p>;
  const set = (patch: Partial<LaunchSettingsValue>) => onChange({ ...value, ...patch });
  return (
    <>
      <TargetField targets={targets} value={value.target} onChange={(target) => set({ target })} busy={false} />
      <DirFields cwd={value.cwd} worktree={value.worktree} onCwd={(cwd) => set({ cwd })} onWorktree={(worktree) => set({ worktree })} busy={false} autoFocus={false} />
      <ModelField value={value.model} onChange={(model) => set({ model })} busy={false} />
      {value.model === 'auto' && <p className="ws-agent-launch-hint">{t.herdr.launchModelAfterCreate}</p>}
    </>
  );
}

/** A session that wrote this recently may still be running outside herdr, where two copies would lose messages. */
const RECENT_WRITE_MS = 10 * 60_000;

function LaunchForm({
  info,
  path,
  onBack,
  onLaunched,
  onOutcome,
}: {
  info: LaunchAgentInfo;
  path: string;
  onBack?: () => void;
  onLaunched: (result: LaunchAgentResponse) => void;
  onOutcome?: (outcome: LaunchOutcome) => void;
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

  // Resuming runs claude --resume, so a saved Antigravity choice falls back to auto there.
  const shown: ModelChoice = resume && choice === 'antigravity' ? 'auto' : choice;
  // Judged once per form, and only while "auto" is chosen, since each judgment runs Haiku.
  const judging = shown === 'auto' && !suggestion;
  useEffect(() => {
    if (!judging) return;
    let live = true;
    requestJson<LaunchModelSuggestion>(`${path}/model?locale=${locale}`)
      .catch((): LaunchModelSuggestion => ({ model: 'sonnet', fallback: true }))
      .then((next) => live && setSuggestion(next));
    return () => {
      live = false;
    };
  }, [judging, path, locale]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const model = shown === 'auto' ? suggestion?.model : shown;
    if (!model) return;
    setBusy(true);
    setError(null);
    const body: LaunchAgentRequest =
      resume && candidate ? { target, cwd: candidate.cwd, worktree: false, model, resume: candidate.sessionId } : { target, cwd: cwd.trim(), worktree, model };
    postJson<LaunchAgentResponse>(path, body)
      .then((result) => {
        onOutcome?.(startedOutcome(result));
        onLaunched(result);
      })
      .catch((err: unknown) => {
        onOutcome?.(launchOutcome(err));
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
      });
  };

  return (
    <form className="ws-agent-launch" onSubmit={submit} aria-labelledby={`${id}-label`}>
      <LaunchHead labelId={`${id}-label`} busy={busy} onBack={onBack} />
      <TargetField targets={info.targets} value={target} onChange={setTarget} busy={busy} />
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
      {/* The form takes the popover's focus, so the first field gets it. */}
      {!resume && <DirFields cwd={cwd} worktree={worktree} onCwd={setCwd} onWorktree={setWorktree} busy={busy} autoFocus />}
      <ModelField value={shown} onChange={setChoice} busy={busy} resume={resume} />
      {shown === 'auto' && (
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
      <button type="submit" className="btn btn-primary ws-agent-launch-submit" disabled={busy || judging} aria-busy={busy}>
        {resume ? t.herdr.launchResumeSubmit : t.herdr.launchSubmit}
      </button>
    </form>
  );
}
