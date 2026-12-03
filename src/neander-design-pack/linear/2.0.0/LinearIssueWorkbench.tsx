import { Input } from '@/components/ui/input';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, Fragment, type PointerEvent as ReactPointerEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { LinearIssueList, type IssueGroup, type IssueRow, type IssueComment } from './LinearBlocks';
import { LinearAutoTextarea, LinearButton, LinearIcon, LinearMenu, type LinearMenuProps, type LinearOption } from './LinearControls';

export type LinearIssueFilterGroup = {
  id: 'status' | 'priority' | 'assignee' | 'project' | 'label';
  label: string;
  options: LinearOption[];
};

export type LinearIssueDisplay = {
  density?: 'compact' | 'comfortable';
  groupBy?: 'status' | 'priority' | 'assignee' | 'project';
  visibleMetadata?: Array<'priority' | 'assignee' | 'date' | 'project' | 'labels'>;
};

export type LinearIssueDetailConfig = {
  workspaceLabel?: string;
  issuesLabel?: string;
  statusOptions?: LinearOption[];
  priorityOptions?: LinearOption[];
  assigneeOptions?: LinearOption[];
  projectOptions?: LinearOption[];
  labelOptions?: LinearOption[];
  commentPlaceholder?: string;
  subIssuePlaceholder?: string;
};

export type LinearIssueWorkbenchModel = {
  groups: IssueGroup[];
  visibleGroupIds?: string[];
  defaultView?: 'list' | 'board';
  initialIssueId?: string;
  filterGroups?: LinearIssueFilterGroup[];
  display?: LinearIssueDisplay;
  hiddenBoardColumns?: string[];
  detail?: LinearIssueDetailConfig;
};

export type LinearIssueWorkbenchActions = {
  openIssue?: (id: string) => void;
  createInGroup?: (groupId: string) => void;
  filterChange?: (filters: Record<string, string>) => void;
  displayChange?: (display: Required<LinearIssueDisplay>) => void;
  updateIssue?: (id: string, patch: Partial<IssueRow>) => boolean | Promise<boolean>;
  createSubIssue?: (parentId: string, title: string) => IssueRow | false | Promise<IssueRow | false>;
  addComment?: (issueId: string, body: string) => IssueComment | false | Promise<IssueComment | false>;
  archiveIssue?: (id: string) => boolean | Promise<boolean>;
};

const defaultDisplay: Required<LinearIssueDisplay> = {
  density: 'comfortable',
  groupBy: 'status',
  visibleMetadata: ['priority', 'assignee', 'date'],
};

function Popover({ label, open, onOpenChange, active, children }: { label: string; open: boolean; onOpenChange: (open: boolean) => void; active?: boolean; children: ReactNode }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])')?.focus());
    const dismiss = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) onOpenChange(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, onOpenChange]);

  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])') ?? []);
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  return <div className="linear-popover-wrap" ref={wrapRef}>
    <button ref={triggerRef} type="button" className={`linear-toolbar-button ${active ? 'is-active' : ''}`} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(!open)}>
      <LinearIcon name={label.startsWith('Filter') ? 'filter' : 'sliders'} size={15} />
      <span>{label}</span>
      {active && <i className="linear-active-dot" />}
    </button>
    {open && <div ref={panelRef} className="linear-popover" role="dialog" aria-label={label} onKeyDown={moveFocus}>{children}</div>}
  </div>;
}

function FilterPopover({ groups, value, onApply }: { groups: LinearIssueFilterGroup[]; value: Record<string, string>; onApply: (value: Record<string, string>) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => { if (open) setDraft(value); }, [open, value]);
  const count = Object.values(value).filter(Boolean).length;
  return <Popover label={count ? `Filter issues (${count})` : 'Filter issues'} open={open} onOpenChange={setOpen} active={count > 0}>
    <div className="linear-popover-heading"><strong>Filter</strong><span>Match all selected</span></div>
    <div className="linear-filter-groups">
      {groups.map((group) => <fieldset key={group.id}>
        <legend>{group.label}</legend>
        {group.options.map((option) => <button type="button" role="checkbox" aria-checked={draft[group.id] === option.id} key={option.id} onClick={() => setDraft((current) => ({ ...current, [group.id]: current[group.id] === option.id ? '' : option.id }))}>
          <span className="linear-check-box">{draft[group.id] === option.id && <LinearIcon name="check" size={12} />}</span><span>{option.label}</span>
        </button>)}
      </fieldset>)}
    </div>
    <div className="linear-popover-footer"><button type="button" onClick={() => setDraft({})}>Clear</button><button type="button" className="is-primary" onClick={() => { onApply(draft); setOpen(false); }}>Apply filters</button></div>
  </Popover>;
}

function DisplayPopover({ value, onApply }: { value: Required<LinearIssueDisplay>; onApply: (value: Required<LinearIssueDisplay>) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => { if (open) setDraft(value); }, [open, value]);
  const metadata: Array<Required<LinearIssueDisplay>['visibleMetadata'][number]> = ['priority', 'assignee', 'date', 'project', 'labels'];
  return <Popover label="Display settings" open={open} onOpenChange={setOpen}>
    <div className="linear-popover-heading"><strong>Display</strong><span>Customize this view</span></div>
    <div className="linear-setting-block"><span>Density</span><div className="linear-segmented">
      {(['comfortable', 'compact'] as const).map((density) => <button type="button" aria-pressed={draft.density === density} key={density} onClick={() => setDraft((current) => ({ ...current, density }))}>{density}</button>)}
    </div></div>
    <div className="linear-setting-block"><span>Group by</span><div className="linear-display-options">
      {(['status', 'priority', 'assignee', 'project'] as const).map((groupBy) => <button type="button" role="radio" aria-checked={draft.groupBy === groupBy} key={groupBy} onClick={() => setDraft((current) => ({ ...current, groupBy }))}><span className="linear-radio">{draft.groupBy === groupBy && <i />}</span>{groupBy}</button>)}
    </div></div>
    <div className="linear-setting-block"><span>Show in rows</span><div className="linear-display-options">
      {metadata.map((item) => <button type="button" role="checkbox" aria-checked={draft.visibleMetadata.includes(item)} key={item} onClick={() => setDraft((current) => ({ ...current, visibleMetadata: current.visibleMetadata.includes(item) ? current.visibleMetadata.filter((value) => value !== item) : [...current.visibleMetadata, item] }))}><span className="linear-check-box">{draft.visibleMetadata.includes(item) && <LinearIcon name="check" size={12} />}</span>{item}</button>)}
    </div></div>
    <div className="linear-popover-footer"><button type="button" onClick={() => setDraft(defaultDisplay)}>Reset</button><button type="button" className="is-primary" onClick={() => { onApply(draft); setOpen(false); }}>Apply display</button></div>
  </Popover>;
}

type IssueFilter = { field: LinearIssueFilterGroup['id']; option: LinearOption };

type BoardGroup = IssueGroup & { movePatch?: Partial<IssueRow>; hiddenIds?: string[] };

function makeGroups(groups: IssueGroup[], display: Required<LinearIssueDisplay>, filters: IssueFilter[], options: LinearOption[]): BoardGroup[] {
  // A record without status metadata belongs to its supplied group, never every group.
  const issues = groups.flatMap((group) => group.issues.map((issue) => ({ ...issue, statusId: issue.statusId ?? group.id, status: issue.status ?? group.label })));
  const matches = (issue: IssueRow) => filters.every(({ field, option }) => {
    if (field === 'label') return issue.labels?.includes(option.label);
    const id = issue[`${field}Id`];
    return id != null ? id === option.id : issue[field] === option.label;
  });
  if (display.groupBy === 'status') return groups.map((group) => ({ ...group, movePatch: { statusId: group.id, status: group.label }, issues: issues.filter((issue) => issue.statusId === group.id && matches(issue)) }));
  const field = display.groupBy;
  const idField = `${field}Id` as const;
  const by = new Map<string, BoardGroup>();
  const add = (id: string, label: string, movePatch?: Partial<IssueRow>) => {
    if (!by.has(id)) by.set(id, { id, label, movePatch, hiddenIds: [id.replace(/^id:/, ''), label.toLowerCase().replace(/[^a-z0-9]+/g, '-')], issues: [] });
    return by.get(id)!;
  };
  for (const option of options) add(`id:${option.id}`, option.label, { [field]: option.label, [idField]: option.id });
  for (const issue of issues) {
    const label = issue[field];
    const candidates = options.filter((option) => option.label === label);
    const id = issue[idField] ?? (candidates.length === 1 ? candidates[0].id : undefined);
    const group = id !== undefined
      ? add(`id:${id}`, label || id, { [field]: label, [idField]: id })
      : label
        ? add(`label:${label}`, label, candidates.length > 1 ? undefined : { [field]: label, [idField]: undefined })
        : add(`none:${field}`, `No ${field}`, { [field]: undefined, [idField]: undefined });
    if (matches(issue)) group.issues.push(issue);
  }
  return [...by.values()];
}

type BoardSlot = { groupId: string; beforeId?: string };
type BoardDrag = { issue: IssueRow; width: number; height: number; x: number; y: number; slot?: BoardSlot };

function BoardCardContent({ issue }: { issue: IssueRow }) {
  return <><span className="linear-board-key">{issue.key}</span><strong>{issue.title}</strong>{issue.description && <p>{issue.description}</p>}<footer>{issue.priority && <span title={issue.priority}>▰</span>}{issue.labels?.slice(0, 2).map((label) => <span className="linear-issue-label" key={label}>{label}</span>)}<span className="linear-spacer" />{issue.assignee && <span className="linear-avatar" title={issue.assignee}>{issue.assignee.slice(0, 1)}</span>}</footer></>;
}

function IssueBoard({ groups, hiddenColumns, onOpen, onAdd, onMove, pending }: {
  groups: BoardGroup[];
  hiddenColumns: string[];
  onOpen?: (issue: IssueRow, trigger: HTMLElement) => void;
  onAdd?: (groupId: string) => void;
  onMove?: (issue: IssueRow, target: BoardGroup, beforeId?: string) => Promise<boolean>;
  pending: boolean;
}) {
  const isHidden = (group: BoardGroup) => [group.id, ...(group.hiddenIds ?? [])].some((id) => hiddenColumns.includes(id));
  const visible = groups.filter((group) => !isHidden(group));
  const hidden = groups.filter(isHidden);
  const boardRef = useRef<HTMLElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<(() => void) | undefined>(undefined);
  const suppressClick = useRef<string | undefined>(undefined);
  const [drag, setDrag] = useState<BoardDrag>();
  const [focusAfterMove, setFocusAfterMove] = useState<string>();
  const positions = useRef(new Map<string, DOMRect>());
  const canMove = !!onMove && !pending;
  // Cancel if the customer changes the visible records/destinations during a gesture.
  const signature = JSON.stringify(visible.map((group) => [group.id, group.movePatch, group.issues]));
  useEffect(() => () => stopRef.current?.(), [signature, pending]);
  useEffect(() => {
    const keyboardFocus = () => { delete boardRef.current?.dataset.pointerFocus; };
    document.addEventListener('keydown', keyboardFocus, true);
    return () => document.removeEventListener('keydown', keyboardFocus, true);
  }, []);
  useLayoutEffect(() => {
    const next = new Map<string, DOMRect>();
    for (const item of boardRef.current?.querySelectorAll<HTMLElement>('[data-card-id]') ?? []) {
      const previous = positions.current.get(item.dataset.cardId!);
      const transform = new DOMMatrixReadOnly(getComputedStyle(item).transform);
      item.getAnimations().forEach((animation) => animation.cancel());
      const bounds = item.getBoundingClientRect();
      next.set(item.dataset.cardId!, bounds);
      if (drag && previous && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const duration = parseFloat(getComputedStyle(item).getPropertyValue('--linear-motion-panel'));
        item.animate([{ transform: `translate(${previous.x + transform.m41 - bounds.x}px, ${previous.y + transform.m42 - bounds.y}px)` }, { transform: 'none' }], { duration, easing: 'ease-out' });
      }
    }
    positions.current = next;
  }, [drag]);
  useLayoutEffect(() => {
    if (!focusAfterMove || pending) return;
    const card = Array.from(boardRef.current?.querySelectorAll<HTMLElement>('[data-issue-id]') ?? []).find((element) => element.dataset.issueId === focusAfterMove);
    (card ?? boardRef.current)?.focus({ preventScroll: true });
    setFocusAfterMove(undefined);
  }, [focusAfterMove, pending, groups]);
  const move = async (issue: IssueRow, target: BoardGroup, beforeId?: string) => {
    if (!canMove || !target.movePatch) return;
    await onMove?.(issue, target, beforeId);
    setFocusAfterMove(issue.id);
  };
  const beginDrag = (event: ReactPointerEvent<HTMLElement>, issue: IssueRow) => {
    suppressClick.current = undefined;
    if (!canMove || event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return;
    stopRef.current?.();
    const board = boardRef.current!;
    const bounds = event.currentTarget.getBoundingClientRect();
    const origin = { x: event.clientX, y: event.clientY };
    const offset = { x: origin.x - bounds.x, y: origin.y - bounds.y };
    const pointerId = event.pointerId;
    let point = origin;
    let active = false;
    let frame = 0;
    let lastTime = 0;
    let slot: BoardSlot | undefined;
    const publishSlot = (next?: BoardSlot) => {
      if (slot?.groupId === next?.groupId && slot?.beforeId === next?.beforeId) return;
      slot = next;
      setDrag({ issue, width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y, slot });
    };
    const locate = () => {
      const viewport = board.getBoundingClientRect();
      if (point.x < viewport.left || point.x > viewport.right || point.y < viewport.top || point.y > viewport.bottom) { publishSlot(); return; }
      const column = Array.from(board.querySelectorAll<HTMLElement>('[data-board-group]')).find((element) => {
        const rect = element.getBoundingClientRect();
        return point.x >= rect.left && point.x <= rect.right;
      });
      const target = visible.find((group) => group.id === column?.dataset.boardGroup);
      if (!column || !target?.movePatch) { publishSlot(); return; }
      const placeholder = column.querySelector<HTMLElement>('.linear-board-slot');
      const gap = placeholder?.getBoundingClientRect();
      // Keep the current slot while inside it; displaced cards must not cause oscillation.
      if (gap && point.y >= gap.top && point.y <= gap.bottom) return;
      const before = Array.from(column.querySelectorAll<HTMLElement>('[data-card-id]')).find((item) => {
        if (item.dataset.cardId === issue.id) return false;
        // offsetTop measures final layout, independent of the visual FLIP animation.
        const top = item.offsetTop + item.offsetParent!.getBoundingClientRect().top;
        return point.y < top + item.offsetHeight / 2;
      });
      publishSlot({ groupId: target.id, beforeId: before?.dataset.cardId });
    };
    const tick = (time: number) => {
      if (!active) return;
      const ghost = ghostRef.current;
      if (ghost) ghost.style.transform = `translate3d(${point.x - offset.x}px, ${point.y - offset.y}px, 0)`;
      const rect = board.getBoundingClientRect();
      const speed = (value: number, start: number, end: number) => value < start + 48 ? -Math.min(1, (start + 48 - value) / 48) : value > end - 48 ? Math.min(1, (value - end + 48) / 48) : 0;
      const elapsed = lastTime ? Math.min(32, time - lastTime) : 16;
      lastTime = time;
      if (point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom) {
        board.scrollBy(speed(point.x, rect.left, rect.right) * elapsed * .6, speed(point.y, rect.top, rect.bottom) * elapsed * .6);
      }
      locate();
      frame = requestAnimationFrame(tick);
    };
    const cleanup = () => {
      active = false;
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', pointerMove);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('visibilitychange', cancel);
      stopRef.current = undefined;
      setDrag(undefined);
    };
    const cancel = () => cleanup();
    const escape = (key: KeyboardEvent) => { if (key.key === 'Escape') { key.preventDefault(); key.stopPropagation(); cleanup(); } };
    const pointerMove = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (!pointer.buttons) { cleanup(); return; }
      point = { x: pointer.clientX, y: pointer.clientY };
      if (!active && Math.hypot(point.x - origin.x, point.y - origin.y) < 6) return;
      pointer.preventDefault();
      if (!active) {
        active = true;
        positions.current = new Map(Array.from(board.querySelectorAll<HTMLElement>('[data-card-id]'), (item) => [item.dataset.cardId!, item.getBoundingClientRect()]));
        suppressClick.current = issue.id;
        board.dataset.pointerFocus = 'true';
        (document.activeElement as HTMLElement)?.blur();
        const source = visible.find((group) => group.issues.some((item) => item.id === issue.id))!;
        const index = source.issues.findIndex((item) => item.id === issue.id);
        slot = { groupId: source.id, beforeId: source.issues[index + 1]?.id };
        setDrag({ issue, width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y, slot });
        frame = requestAnimationFrame(tick);
      }
    };
    const pointerUp = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (active) {
        point = { x: pointer.clientX, y: pointer.clientY };
        locate();
        const target = visible.find((group) => group.id === slot?.groupId);
        if (target) void move(issue, target, slot?.beforeId);
      }
      cleanup();
    };
    stopRef.current = cleanup;
    window.addEventListener('pointermove', pointerMove, { passive: false });
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    document.addEventListener('keydown', escape, true);
    document.addEventListener('visibilitychange', cancel);
  };
  const placeholder = <div className="linear-board-slot" aria-hidden="true" style={{ height: drag?.height }} />;
  return <section ref={boardRef} className={`linear-board${drag ? ' is-dragging' : ''}`} aria-label="Issue board" tabIndex={-1} aria-busy={pending}
    onPointerDownCapture={() => { suppressClick.current = undefined; }}
    onClickCapture={(event) => { if (suppressClick.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); } }}>
    <div className="linear-board-columns">
      {visible.map((group) => <section className="linear-board-column" data-board-group={group.id} aria-label={group.label} key={group.id}>
        <header><span className={`linear-issue-status linear-issue-status--${group.id}`} /><strong>{group.label}</strong><span>{group.issues.length}</span><span className="linear-spacer" />{onAdd && <LinearButton icon="plus" ariaLabel={`Add issue to ${group.label}`} onClick={() => onAdd(group.id)} />}</header>
        <div className="linear-board-stack">{group.issues.filter((issue) => issue.id !== drag?.issue.id).map((issue) => {
          const destinations = visible.filter((target) => target.id !== group.id && target.movePatch);
          const cardProps = {
            className: `linear-board-card${!onOpen ? ' linear-board-card--static' : ''}`,
            'data-issue-id': issue.id,
            'data-movable': canMove || undefined,
            draggable: false,
            onPointerDown: (event: ReactPointerEvent<HTMLElement>) => beginDrag(event, issue),
          };
          return <Fragment key={issue.id}>
            {drag?.slot?.groupId === group.id && drag.slot.beforeId === issue.id && placeholder}
            <div className="linear-board-card-wrap" data-card-id={issue.id}>
            {onOpen ? <button type="button" {...cardProps} aria-disabled={pending || undefined} onClick={(event) => {
              if (pending || (suppressClick.current === issue.id && event.detail !== 0)) return;
              onOpen(issue, event.currentTarget);
            }}><BoardCardContent issue={issue} /></button> : <div {...cardProps} tabIndex={onMove ? -1 : undefined}><BoardCardContent issue={issue} /></div>}
            {onMove && destinations.length > 0 && <div className="linear-board-move"><LinearMenu label={`Move ${issue.key}`} icon="more" iconOnly showChevron={false} align="right" kind="action" disabled={pending || !!drag}
              options={destinations.map((target) => ({ id: target.id, label: `Move to ${target.label}` }))}
              onSelect={(id) => { const target = destinations.find((item) => item.id === id); if (target) void move(issue, target); }} /></div>}
            </div>
          </Fragment>;
        })}{drag?.slot?.groupId === group.id && !drag.slot.beforeId && placeholder}</div>
      </section>)}
      {hidden.length > 0 && <aside className="linear-hidden-columns" aria-label="Hidden columns"><LinearIcon name="view" size={14} /><span>Hidden columns</span><strong>{hidden.length}</strong></aside>}
    </div>
    {drag && <div ref={ghostRef} className="linear-board-card linear-board-drag-preview" aria-hidden="true" style={{ width: drag.width, height: drag.height, transform: `translate3d(${drag.x}px, ${drag.y}px, 0)` }}><BoardCardContent issue={drag.issue} /></div>}
  </section>;
}

function DetailProperty({ mark, ...props }: LinearMenuProps & { mark: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [align, setAlign] = useState<'left' | 'right'>('left');
  return <div className="linear-detail-property" ref={ref}>
    <span className="linear-detail-property-mark" aria-hidden="true">{mark}</span>
    <LinearMenu {...props} align={align} onOpenChange={(open) => {
      if (!open || !ref.current) return;
      const bounds = ref.current.getBoundingClientRect();
      const panel = ref.current.closest('.linear-issue-detail')?.getBoundingClientRect();
      setAlign(bounds.left + 218 > (panel?.right ?? window.innerWidth) - 16 ? 'right' : 'left');
    }} />
  </div>;
}

type IssueCopy = { title: string; description: string };
const sameCopy = (left: IssueCopy, right: IssueCopy) => left.title === right.title && left.description === right.description;

function useIssueCopy(initial: IssueRow, save: (copy: Partial<IssueCopy>) => Promise<boolean>) {
  const [draft, setDraft] = useState<IssueCopy>({ title: initial.title, description: initial.description ?? '' });
  const [confirmed, setConfirmed] = useState(draft);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(draft);
  const saved = useRef(draft);
  const saveRef = useRef(save);
  saveRef.current = save;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inFlight = useRef(false);
  const submittedCopy = useRef<IssueCopy | undefined>(undefined);
  const queued = useRef(false);
  const mounted = useRef(true);
  const source = useRef({ title: initial.title, description: initial.description ?? '' });

  useLayoutEffect(() => {
    const incoming = { title: initial.title, description: initial.description ?? '' };
    const nextDraft = { ...latest.current };
    const nextSaved = { ...saved.current };
    // Refresh untouched fields without discarding a customer's unsaved edits.
    for (const field of ['title', 'description'] as const) {
      if (incoming[field] === source.current[field]) continue;
      const editedAfterSubmission = inFlight.current && submittedCopy.current && latest.current[field] !== submittedCopy.current[field];
      if (latest.current[field] === saved.current[field] && !editedAfterSubmission) nextDraft[field] = incoming[field];
      nextSaved[field] = incoming[field];
    }
    source.current = incoming;
    latest.current = nextDraft;
    saved.current = nextSaved;
    setDraft(nextDraft);
    setConfirmed(nextSaved);
  }, [initial.title, initial.description]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (inFlight.current) { queued.current = true; return; }
    if (sameCopy(latest.current, saved.current)) return;
    inFlight.current = true;
    setPending(true);
    try {
      do {
        queued.current = false;
        const snapshot = latest.current;
        submittedCopy.current = snapshot;
        const baseline = { ...saved.current };
        const patch: Partial<IssueCopy> = {};
        for (const field of ['title', 'description'] as const) {
          if (snapshot[field] !== baseline[field]) patch[field] = field === 'title' ? snapshot[field].trim() : snapshot[field];
        }
        if (!snapshot.title.trim()) { setError('An issue title is required.'); break; }
        setError('');
        let success = false;
        try { success = await saveRef.current(patch) === true; }
        catch { /* Keep the draft available for the next edit or blur. */ }
        if (!mounted.current) return;
        if (success) {
          for (const field of ['title', 'description'] as const) {
            const submitted = patch[field];
            if (submitted === undefined || (saved.current[field] !== baseline[field] && saved.current[field] !== submitted)) continue;
            saved.current[field] = submitted;
            if (latest.current[field] === snapshot[field]) latest.current = { ...latest.current, [field]: submitted };
          }
          setDraft({ ...latest.current });
          setConfirmed({ ...saved.current });
        } else {
          setError('The issue changes could not be saved. Edit or leave the field to retry.');
        }
        // A blur of the same in-flight draft must not repeatedly retry a failure.
        if (sameCopy(latest.current, snapshot)) break;
      } while (queued.current && !sameCopy(latest.current, saved.current));
    } finally {
      inFlight.current = false;
      submittedCopy.current = undefined;
      if (mounted.current) setPending(false);
    }
  }, []);

  const edit = (patch: Partial<IssueCopy>) => {
    latest.current = { ...latest.current, ...patch };
    setDraft(latest.current);
    setError('');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 400);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  return { draft, edit, flush, error, blocked: pending || !sameCopy(draft, confirmed) };
}

function IssueDetail({ initialIssue, config, actions, onClose, navigation, onPendingCopyChange, onConfirmedChange }: {
  initialIssue: IssueRow;
  onConfirmedChange: (before: IssueRow, patch: Partial<IssueRow>) => void;
  config: LinearIssueDetailConfig;
  actions: LinearIssueWorkbenchActions;
  onClose: () => void;
  onPendingCopyChange?: (pending: boolean) => void;
  navigation: { position: number; total: number; previous?: () => void; next?: () => void };
}) {
  const issue = initialIssue;
  const latestIssue = useRef(issue); latestIssue.current = issue;
  const setIssue = (update: (current: IssueRow) => IssueRow) => {
    const current = latestIssue.current;
    const next = update(current);
    const patch = Object.fromEntries((Object.keys(next) as Array<keyof IssueRow>)
      .filter(key => next[key] !== current[key]).map(key => [key, next[key]])) as Partial<IssueRow>;
    onConfirmedChange(current, patch);
  };
  const copy = useIssueCopy(initialIssue, async (patch) => {
    if (await actions.updateIssue?.(issue.id, patch) !== true) return false;
    setIssue((current) => ({ ...current, ...patch }));
    return true;
  });
  const { draft } = copy;
  const [comment, setComment] = useState('');
  const comments = issue.comments ?? [];
  const [subTitle, setSubTitle] = useState('');
  const [subEditorOpen, setSubEditorOpen] = useState(false);
  const subTriggerRef = useRef<HTMLButtonElement>(null);
  const subIssues = issue.subIssues ?? [];
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  const navigationBlocked = copy.blocked || !!comment || !!subTitle || !!busy;
  const navigationHint = copy.blocked ? 'Waiting for issue changes to save' : 'Post or clear drafts before navigating';
  useEffect(() => {
    onPendingCopyChange?.(navigationBlocked);
    if (!navigationBlocked) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [navigationBlocked, onPendingCopyChange]);

  useEffect(() => () => onPendingCopyChange?.(false), [onPendingCopyChange]);

  useEffect(() => {
    drawerRef.current?.querySelector<HTMLElement>('button')?.focus();
  }, []);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      if (archiveOpen) { if (busy === 'archive') return; setArchiveOpen(false); requestAnimationFrame(() => actionsRef.current?.querySelector('button')?.focus()); }
      else if (moreOpen) { setMoreOpen(false); actionsRef.current?.querySelector('button')?.focus(); }
      else if (copy.blocked) void copy.flush();
      else if (!navigationBlocked) onClose();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [archiveOpen, moreOpen, onClose, copy.blocked, copy.flush, navigationBlocked, busy]);

  useEffect(() => {
    if (moreOpen) moreRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    if (archiveOpen) confirmRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [moreOpen, archiveOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const dismiss = (event: MouseEvent) => {
      if (!actionsRef.current?.contains(event.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('mousedown', dismiss);
    return () => document.removeEventListener('mousedown', dismiss);
  }, [moreOpen]);

  async function confirm<T>(name: string, callback: (() => T | false | Promise<T | false>) | undefined, success: (value: Exclude<T, false>) => void, message: string) {
    if (!callback || busy) return;
    setBusy(name); setError('');
    try {
      const result = await callback();
      if (result) success(result as Exclude<T, false>);
      else setError(message);
    } catch { setError(message); }
    finally { setBusy(''); }
  }

  const updateProperty = (patch: Partial<IssueRow>) => confirm('property', actions.updateIssue ? () => actions.updateIssue?.(issue.id, patch) ?? false : undefined, () => setIssue((current) => ({ ...current, ...patch })), 'The issue property could not be updated.');
  const hasProperties = !!(issue.status || issue.priority || issue.assignee || (actions.updateIssue && (config.statusOptions?.length || config.priorityOptions?.length || config.assigneeOptions?.length)));
  const firstLabel = issue.labels?.[0];
  const selectedLabel = config.labelOptions?.find(option => option.label === firstLabel);
  const hasLabels = !!(issue.labels?.length || (actions.updateIssue && config.labelOptions?.length));
  const hasProject = !!(issue.project || (actions.updateIssue && config.projectOptions?.length));

  return <section ref={drawerRef} className="linear-issue-detail" role="region" aria-label={`${issue.key} issue details`}>
      <div className="linear-detail-page" ref={(node) => { if (node) node.inert = archiveOpen; }}>
      <header className="linear-detail-header">
        <nav className="linear-detail-breadcrumb" aria-label="Issue breadcrumb">
          {config.workspaceLabel && <><span className="linear-detail-workspace">{config.workspaceLabel}</span><span aria-hidden="true">›</span></>}
          <LinearButton ariaLabel="Back to issues" disabled={navigationBlocked} title={navigationBlocked ? navigationHint : undefined} onClick={onClose}>{config.issuesLabel ?? 'Issues'}</LinearButton><span aria-hidden="true">›</span>
          <span className="linear-detail-crumb-title" title={`${issue.key} ${issue.title}`}>{issue.key} <span>{issue.title}</span></span>
        </nav>
        {issue.starred !== undefined && actions.updateIssue && <LinearButton icon="star" ariaLabel={issue.starred ? 'Unstar issue' : 'Star issue'} className={issue.starred ? 'is-starred' : undefined} disabled={!!busy} onClick={() => void updateProperty({ starred: !issue.starred })} />}
        {actions.archiveIssue && <div className="linear-drawer-more" ref={actionsRef}><LinearButton icon="dots" ariaLabel="Issue actions" onClick={() => setMoreOpen((value) => !value)} />{moreOpen && <div ref={moreRef} role="menu" aria-label="Issue actions" onKeyDown={(event) => { if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); moreRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus(); } }}><button type="button" role="menuitem" disabled={copy.blocked} title={copy.blocked ? navigationHint : undefined} onClick={() => { setMoreOpen(false); setArchiveOpen(true); }}>Archive issue</button></div>}</div>}
        <div className="linear-detail-navigation">
          <span aria-label="Issue position">{navigation.position} / {navigation.total}</span>
          <LinearButton icon="arrow-up" ariaLabel="Previous issue" title={navigationBlocked ? navigationHint : 'Previous issue'} disabled={!navigation.previous || navigationBlocked} onClick={navigation.previous} />
          <LinearButton icon="arrow-down" ariaLabel="Next issue" title={navigationBlocked ? navigationHint : 'Next issue'} disabled={!navigation.next || navigationBlocked} onClick={navigation.next} />
          <LinearButton icon="close" ariaLabel="Close issue details" disabled={navigationBlocked} title={navigationBlocked ? navigationHint : undefined} onClick={onClose} />
        </div>
      </header>
      <div className="linear-detail-scroll">
      <div className="linear-detail-layout">
        <div className="linear-detail-content">
        <section className="linear-issue-copy">
          {actions.updateIssue ? <>
            <LinearAutoTextarea className="linear-detail-title" aria-label="Issue detail title" value={draft.title} onChange={(event) => copy.edit({ title: event.target.value })} onBlur={() => void copy.flush()} />
            <LinearAutoTextarea className="linear-detail-description" aria-label="Issue detail description" placeholder="Add description…" value={draft.description} onChange={(event) => copy.edit({ description: event.target.value })} onBlur={() => void copy.flush()} />
          </> : <><h1>{issue.title}</h1>{issue.description && <p>{issue.description}</p>}</>}
        </section>
        {copy.error && <p className="linear-error linear-detail-error" role="alert">{copy.error}</p>}
        {error && <p className="linear-error linear-detail-error" role="alert">{error}</p>}
        <section className="linear-sub-issues">{subIssues.length > 0 && <header><strong>Sub-issues</strong><span>{subIssues.length}</span></header>}{subIssues.map((subIssue) => <div key={subIssue.id}><span className="linear-issue-status linear-issue-status--backlog" /><span>{subIssue.key}</span><strong>{subIssue.title}</strong></div>)}
          {actions.createSubIssue && <button ref={subTriggerRef} type="button" className="linear-sub-issue-add" aria-expanded={subEditorOpen} onClick={() => setSubEditorOpen((open) => !open)}><LinearIcon name="plus" size={14} />Add sub-issues</button>}
          {actions.createSubIssue && subEditorOpen && <form onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setSubEditorOpen(false); subTriggerRef.current?.focus(); } }} onSubmit={(event) => { event.preventDefault(); const value = subTitle.trim(); if (!value) return; void confirm('sub', async () => { const created = await actions.createSubIssue?.(issue.id, value); return created && typeof created === 'object' && created.id ? created : false; }, (created) => { setIssue((current) => ({ ...current, subIssues: current.subIssues?.some(item=>item.id===created.id)?current.subIssues:[...(current.subIssues ?? []), created] })); setSubTitle(''); setSubEditorOpen(false); subTriggerRef.current?.focus(); }, 'The sub-issue could not be created.'); }}><Input autoFocus disabled={!!busy} aria-label="Sub-issue title" placeholder={config.subIssuePlaceholder ?? 'Add sub-issue…'} value={subTitle} onChange={(event) => setSubTitle(event.target.value)} /><button type="submit" disabled={busy === 'sub' || !subTitle.trim()}>Add</button><LinearButton icon="close" ariaLabel="Cancel sub-issue" disabled={!!busy} onClick={() => { setSubEditorOpen(false); subTriggerRef.current?.focus(); }} /></form>}
        </section>
        <section className="linear-activity"><header><strong>Activity</strong><span className="linear-spacer" />{issue.subscribed !== undefined && actions.updateIssue && <LinearButton disabled={!!busy} onClick={() => void updateProperty({ subscribed: !issue.subscribed })}>{issue.subscribed ? 'Unsubscribe' : 'Subscribe'}</LinearButton>}</header>{issue.activity?.map((item, index) => <p key={`${item}-${index}`}>{item}</p>)}{comments.map((item) => <article key={item.id}><span className="linear-avatar">{item.author.slice(0, 1)}</span><div><strong>{item.author}</strong>{item.date && <time>{item.date}</time>}<p>{item.body}</p></div></article>)}
          {actions.addComment && <form className={comment ? 'has-draft' : undefined} onSubmit={(event: FormEvent) => { event.preventDefault(); const value = comment.trim(); if (!value) return; void confirm('comment', async () => { const created = await actions.addComment?.(issue.id, value); return created && typeof created === 'object' && created.id ? created : false; }, (created) => { setIssue((current) => ({ ...current, comments: current.comments?.some(item=>item.id===created.id)?current.comments:[...(current.comments ?? []), created] })); setComment(''); }, 'Your comment could not be posted.'); }}><LinearAutoTextarea scrollAtMaxHeight disabled={!!busy} aria-label="Add comment" placeholder={config.commentPlaceholder ?? 'Leave a comment…'} value={comment} onChange={(event) => setComment(event.target.value)} /><div><LinearButton type="submit" icon="arrow-up" ariaLabel="Comment" title="Send comment" disabled={busy === 'comment' || !comment.trim()} /></div></form>}
        </section>
        </div>
        {(hasProperties || hasLabels || hasProject) && <aside className="linear-detail-sidebar" aria-label="Issue metadata">
          {hasProperties && <section className="linear-detail-properties" aria-label="Issue properties"><h2>Properties</h2>
          {config.statusOptions?.length && actions.updateIssue ? <DetailProperty disabled={!!busy} mark={<span className={`linear-issue-status linear-issue-status--${issue.statusId ?? 'backlog'}`} />} label={issue.status ?? 'Status'} menuLabel="Detail status" value={issue.statusId} options={config.statusOptions} onSelect={(id) => { const option = config.statusOptions?.find((item) => item.id === id); void updateProperty({ statusId: id, status: option?.label }); }} /> : issue.status && <span>{issue.status}</span>}
          {config.priorityOptions?.length && actions.updateIssue ? <DetailProperty disabled={!!busy} mark={<LinearIcon name="flag" size={14} />} label={issue.priority ?? 'Priority'} menuLabel="Detail priority" value={issue.priorityId} options={config.priorityOptions} onSelect={(id) => { const option = config.priorityOptions?.find((item) => item.id === id); void updateProperty({ priorityId: id, priority: option?.label }); }} /> : issue.priority && <span>{issue.priority}</span>}
          {config.assigneeOptions?.length && actions.updateIssue ? <DetailProperty disabled={!!busy} mark={issue.assignee ? <span className="linear-avatar">{issue.assignee.slice(0, 1)}</span> : <LinearIcon name="users" size={14} />} label={issue.assignee ?? 'Assignee'} menuLabel="Detail assignee" value={issue.assigneeId} options={config.assigneeOptions} onSelect={(id) => { const option = config.assigneeOptions?.find((item) => item.id === id); void updateProperty({ assigneeId: id, assignee: option?.label }); }} /> : issue.assignee && <span>{issue.assignee}</span>}
          </section>}
          {hasLabels && <section className="linear-detail-properties" aria-label="Issue labels"><h2>Labels</h2>
          {config.labelOptions?.length && actions.updateIssue ? <DetailProperty disabled={!!busy} mark={<span className="linear-detail-label-dot" />} label={firstLabel ?? 'Labels'} menuLabel="Detail labels" value={selectedLabel?.id} options={config.labelOptions} onSelect={(id) => {
            const option = config.labelOptions?.find(item => item.id === id);
            if (option) void updateProperty({ labels: [...new Set([option.label, ...(issue.labels?.slice(1) ?? [])])] });
          }} /> : issue.labels?.map((label) => <span key={label}>{label}</span>)}
          </section>}
          {hasProject && <section className="linear-detail-properties" aria-label="Issue project"><h2>Project</h2>
          {config.projectOptions?.length && actions.updateIssue ? <DetailProperty disabled={!!busy} mark={<LinearIcon name="folder" size={14} />} label={issue.project ?? 'Project'} menuLabel="Detail project" value={issue.projectId} options={config.projectOptions} onSelect={(id) => { const option = config.projectOptions?.find((item) => item.id === id); void updateProperty({ projectId: id, project: option?.label }); }} /> : issue.project && <span>{issue.project}</span>}
          </section>}
        </aside>}
      </div>
      </div>
      </div>
      {archiveOpen && <div className="linear-confirm-layer"><div ref={confirmRef} onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const buttons = Array.from(confirmRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []);
        const next = (buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
        event.preventDefault(); buttons[next]?.focus();
      }} role="alertdialog" aria-modal="true" aria-label="Archive issue"><h2>Archive {issue.key}?</h2><p>This removes the issue from active views.</p>{error && <p className="linear-error" role="alert">{error}</p>}<div><button type="button" disabled={busy === 'archive'} onClick={() => { setArchiveOpen(false); requestAnimationFrame(() => actionsRef.current?.querySelector('button')?.focus()); }}>Cancel</button><button type="button" className="is-danger" disabled={navigationBlocked} onClick={() => void confirm('archive', () => actions.archiveIssue?.(issue.id) ?? false, onClose, 'The issue could not be archived.')}>Archive issue</button></div></div></div>}
  </section>;
}

type ConfirmedIssueChange = { before: IssueRow; patch: Partial<IssueRow>; writes: Partial<Record<keyof IssueRow, unknown[]>> };
function reconcileIssueChange(issue: IssueRow, change: ConfirmedIssueChange): ConfirmedIssueChange {
  const before = { ...change.before }, patch: Partial<IssueRow> = {}, writes: ConfirmedIssueChange['writes'] = {};
  for (const key of Object.keys(change.patch) as Array<keyof IssueRow>) {
    if (key === 'comments' || key === 'subIssues') {
      const authoritative = (issue[key] ?? []) as Array<{id:string}>;
      const baseline = (before[key] ?? []) as Array<{id:string}>;
      const additions = (change.patch[key] as Array<{id:string}>).filter(item =>
        !baseline.some(previous => previous.id === item.id) && !authoritative.some(current => current.id === item.id));
      if (additions.length) { Object.assign(before, { [key]: authoritative }); Object.assign(patch, { [key]: [...authoritative, ...additions] }); }
      continue;
    }
    const values = change.writes[key] ?? [change.patch[key]];
    const unchanged = JSON.stringify(issue[key]) === JSON.stringify(before[key]);
    const acknowledged = unchanged ? -1 : values.map(value => JSON.stringify(value)).lastIndexOf(JSON.stringify(issue[key]));
    if (!unchanged && (acknowledged < 0 || acknowledged === values.length - 1)) continue;
    Object.assign(patch, { [key]: change.patch[key] });
    Object.assign(before, { [key]: issue[key] });
    writes[key] = unchanged ? values : values.slice(acknowledged + 1);
  }
  return { before, patch, writes };
}

export function LinearIssueWorkbench({ model, actions, onPendingCopyChange }: { model: LinearIssueWorkbenchModel; actions: LinearIssueWorkbenchActions; onPendingCopyChange?: (pending: boolean) => void }) {
  const [view, setView] = useState(model.defaultView ?? 'list');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [display, setDisplay] = useState<Required<LinearIssueDisplay>>({ ...defaultDisplay, ...model.display, visibleMetadata: model.display?.visibleMetadata ?? defaultDisplay.visibleMetadata });
  const [selectedId, setSelected] = useState<string | undefined>(model.initialIssueId);
  const triggerRef = useRef<HTMLElement | null>(null);
  const workbenchRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const closeDetail = useCallback(() => {
    const id = selectedRef.current;
    setSelected(undefined);
    requestAnimationFrame(() => {
      const region = workbenchRef.current;
      const matchingIssue = Array.from(region?.querySelectorAll<HTMLButtonElement>('button[data-issue-id]') ?? []).find((element) => element.dataset.issueId === id);
      const target = matchingIssue ?? (triggerRef.current?.isConnected ? triggerRef.current : region?.querySelector<HTMLButtonElement>('.linear-view-switch button[aria-pressed="true"]'));
      target?.focus();
    });
  }, []);
  const [confirmedChanges, setConfirmedChanges] = useState<Record<string, ConfirmedIssueChange>>({});
  const [moving, setMoving] = useState(false);
  const movingRef = useRef(false);
  const [moveError, setMoveError] = useState('');
  const [moveStatus, setMoveStatus] = useState('');
  const sourceGroups = useRef(model.groups); sourceGroups.current = model.groups;
  useEffect(() => {
    setConfirmedChanges(current => Object.fromEntries(Object.entries(current).flatMap(([id, change]) => {
      const issue = model.groups.flatMap(group => group.issues).find(item => item.id === id);
      const next = issue ? reconcileIssueChange(issue, change) : undefined;
      return next && Object.keys(next.patch).length ? [[id, next]] : [];
    })));
  }, [model.groups]);
  const recordConfirmedChange = (issue: IssueRow, patch: Partial<IssueRow>) => {
    const before = sourceGroups.current.flatMap(group => group.issues).find(item => item.id === issue.id) ?? issue;
    setConfirmedChanges(current => {
      const retained = current[issue.id] ? reconcileIssueChange(before, current[issue.id]) : { before, patch: {}, writes: {} };
      const writes = { ...retained.writes };
      for (const key of Object.keys(patch) as Array<keyof IssueRow>) if (key !== 'comments' && key !== 'subIssues') writes[key] = [...(writes[key] ?? []), patch[key]];
      return { ...current, [issue.id]: { before: retained.before, patch: { ...retained.patch, ...patch }, writes } };
    });
  };
  const confirmedGroups = useMemo(() => model.groups.map(group => ({ ...group, issues: group.issues.map(issue => {
    const change = confirmedChanges[issue.id];
    return change ? { ...issue, ...reconcileIssueChange(issue, change).patch } : issue;
  }) })), [model.groups, confirmedChanges]);
  const selected = confirmedGroups.flatMap((group) => group.issues).find((issue) => issue.id === selectedId);
  const fieldOptions = model.detail?.[`${display.groupBy}Options`] ?? model.filterGroups?.find((group) => group.id === display.groupBy)?.options ?? [];
  // Presentation order is local to this workbench; updateIssue persists only field patches.
  const [boardOrder, setBoardOrder] = useState<Record<string, string[]>>({});
  const visibleGroups = makeGroups(confirmedGroups, { ...display, groupBy: 'status' }, [], []).filter((group) => !model.visibleGroupIds || model.visibleGroupIds.includes(group.id));
  const appliedFilters = (model.filterGroups ?? []).flatMap(group => {
    const option = group.options.find(item => item.id === filters[group.id]);
    return option ? [{ field: group.id, option }] : [];
  });
  const groups = makeGroups(visibleGroups, display, appliedFilters, fieldOptions).map((group) => {
    const order = boardOrder[`${display.groupBy}:${group.id}`];
    if (!order) return group;
    const rank = (id: string) => { const index = order.indexOf(id); return index < 0 ? order.length : index; };
    return { ...group, issues: [...group.issues].sort((a, b) => rank(a.id) - rank(b.id)) };
  });
  const moveIssue = async (issue: IssueRow, target: BoardGroup, beforeId?: string) => {
    if (!actions.updateIssue || movingRef.current || !target.movePatch) return false;
    const source = groups.find((group) => group.issues.some((item) => item.id === issue.id));
    const retainOrder = () => setBoardOrder((current) => {
      const ids = target.issues.filter((item) => item.id !== issue.id).map((item) => item.id);
      const index = beforeId ? ids.indexOf(beforeId) : -1;
      ids.splice(index < 0 ? ids.length : index, 0, issue.id);
      return { ...current, [`${display.groupBy}:${target.id}`]: ids };
    });
    if (source?.id === target.id) { retainOrder(); return true; }
    movingRef.current = true; setMoving(true); onPendingCopyChange?.(true); setMoveError(''); setMoveStatus(`Moving ${issue.key} to ${target.label}…`);
    try {
      if (await actions.updateIssue(issue.id, target.movePatch) !== true) throw new Error('Move not confirmed');
      recordConfirmedChange(issue, target.movePatch);
      retainOrder();
      setMoveStatus(`${issue.key} moved to ${target.label}.`);
      return true;
    } catch {
      setMoveStatus('');
      setMoveError(`${issue.key} could not be moved to ${target.label}. The issue is unchanged. Try moving it again.`);
      return false;
    } finally { movingRef.current = false; setMoving(false); onPendingCopyChange?.(false); }
  };
  const canOpenIssue = !!actions.openIssue || !!model.detail;
  const openIssue = (issue: IssueRow, source: HTMLElement) => { if (movingRef.current) return; actions.openIssue?.(issue.id); if (model.detail) { triggerRef.current = source; setSelected(issue.id); } };

  const navigationIssues = groups.flatMap((group) => group.issues);
  const position = navigationIssues.findIndex((issue) => issue.id === selected?.id);
  const navigateTo = (issue: IssueRow) => { actions.openIssue?.(issue.id); setSelected(issue.id); };

  return <div ref={workbenchRef} className={`linear-issue-workbench${selected && model.detail ? ' has-detail' : ''}`}>
    <div hidden={!!selected && !!model.detail}>
    <div className="linear-issue-controls">
      <div className="linear-view-switch" role="group" aria-label="Issue view"><button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}><LinearIcon name="issues" size={14} />List</button><button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}><LinearIcon name="grid" size={14} />Board</button></div>
      <span className="linear-spacer" />
      {!!model.filterGroups?.length && <FilterPopover groups={model.filterGroups} value={filters} onApply={(value) => { setFilters(value); actions.filterChange?.(value); }} />}
      <DisplayPopover value={display} onApply={(value) => { setDisplay(value); actions.displayChange?.(value); }} />
    </div>
    {moveError && <p className="linear-error linear-board-feedback" role="alert">{moveError}</p>}
    <span className="linear-board-announcement" aria-live="polite" aria-atomic="true" role={moveStatus ? 'status' : undefined}>{moveStatus}</span>
    {view === 'list' ? <LinearIssueList groups={display.groupBy === 'status' && actions.createInGroup ? groups : groups.filter((group) => group.issues.length)} density={display.density} visibleMetadata={display.visibleMetadata} onOpen={canOpenIssue ? (id) => { const issue = groups.flatMap((group) => group.issues).find((item) => item.id === id); const source = document.activeElement as HTMLElement; if (issue) openIssue(issue, source); } : undefined} onAdd={display.groupBy === 'status' ? actions.createInGroup : undefined} /> : <IssueBoard groups={groups} hiddenColumns={model.hiddenBoardColumns ?? []} onOpen={canOpenIssue ? openIssue : undefined} onAdd={display.groupBy === 'status' ? actions.createInGroup : undefined} onMove={actions.updateIssue ? moveIssue : undefined} pending={moving} />}
    {!groups.some((group) => group.issues.length) && <div className="linear-filter-empty"><LinearIcon name="filter" /><strong>{Object.values(filters).some(Boolean) ? 'No issues match these filters' : 'No issues yet'}</strong>{Object.values(filters).some(Boolean) && <button type="button" onClick={() => { setFilters({}); actions.filterChange?.({}); }}>Clear filters</button>}</div>}
    </div>
    {selected && model.detail && <IssueDetail key={selected.id} initialIssue={selected} onConfirmedChange={recordConfirmedChange} config={model.detail} actions={actions} onClose={closeDetail} onPendingCopyChange={onPendingCopyChange} navigation={{
      position: position >= 0 ? position + 1 : 1, total: position >= 0 ? navigationIssues.length : 1,
      previous: position > 0 ? () => navigateTo(navigationIssues[position - 1]) : undefined,
      next: position >= 0 && position < navigationIssues.length - 1 ? () => navigateTo(navigationIssues[position + 1]) : undefined,
    }} />}
  </div>;
}
