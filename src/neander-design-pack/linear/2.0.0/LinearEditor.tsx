import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LinearAutoTextarea, LinearButton, LinearIcon, LinearMenu, type IconName, type LinearOption } from './LinearControls';

export type EditorValues = {
  name: string;
  summary: string;
  description: string;
  status: string;
  priority: string;
  lead: string;
  members: string;
  start: string;
  target: string;
  labels: string;
  dependencies: string;
  milestones: string;
};

export type LinearEditorField = Exclude<keyof EditorValues, 'name'>;
export type LinearEditorLabels = {
  title: string;
  submit: string;
  namePlaceholder: string;
  summaryPlaceholder?: string;
  descriptionPlaceholder?: string;
  moreFields?: string;
  hideFields?: string;
  milestones?: string;
  requiredNameError?: string;
  submitError?: string;
};

export type LinearEditorConfig = {
  labels: LinearEditorLabels;
  values?: Partial<EditorValues>;
  fields?: LinearEditorField[];
  statusOptions?: string[];
  priorityOptions?: string[];
  initialOpen?: boolean;
  initialPriorityOpen?: boolean;
  triggerLabel?: string;
};

export const emptyEditorValues: EditorValues = {
  name: '',
  summary: '',
  description: '',
  status: '',
  priority: '',
  lead: '',
  members: '',
  start: '',
  target: '',
  labels: '',
  dependencies: '',
  milestones: '',
};

const advancedFields: { id: LinearEditorField; label: string; icon: IconName; type?: 'date' }[] = [
  { id: 'lead', label: 'Lead', icon: 'users' },
  { id: 'members', label: 'Members', icon: 'users' },
  { id: 'start', label: 'Start', icon: 'calendar', type: 'date' },
  { id: 'target', label: 'Target', icon: 'calendar', type: 'date' },
  { id: 'labels', label: 'Labels', icon: 'folder' },
  { id: 'dependencies', label: 'Dependencies', icon: 'link' },
];

export function LinearProjectEditor({
  workspace,
  config,
  onClose,
  onSubmit,
}: {
  workspace?: string;
  config: LinearEditorConfig;
  onClose: () => void;
  onSubmit: (value: EditorValues) => boolean | Promise<boolean>;
}) {
  const fields = config.fields ?? [];
  const priorityMenuStartsOpen = !!(config.initialPriorityOpen && fields.includes('priority') && config.priorityOptions?.length);
  const [draft, setDraft] = useState<EditorValues>({
    ...emptyEditorValues,
    status: fields.includes('status') ? config.statusOptions?.[0] ?? '' : '',
    priority: fields.includes('priority') ? config.priorityOptions?.[0] ?? '' : '',
    ...config.values,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'status' | 'priority' | null>(priorityMenuStartsOpen ? 'priority' : null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousFocus.current = document.activeElement as HTMLElement;
    if (!priorityMenuStartsOpen) dialogRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    return () => previousFocus.current?.focus();
  }, [priorityMenuStartsOpen]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.defaultPrevented || openMenu || pending.current) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),textarea:not([disabled])') ?? []);
      if (!focusables.length) return;
      const index = focusables.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && index <= 0) {
        event.preventDefault();
        focusables.at(-1)?.focus();
      } else if (!event.shiftKey && index === focusables.length - 1) {
        event.preventDefault();
        focusables[0]?.focus();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose, openMenu]);

  const set = (key: keyof EditorValues, value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const showField = (field: LinearEditorField) => {
    setAdvancedOpen(true);
    requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLInputElement>(`[data-editor-field="${field}"]`)?.focus());
    if (field === 'milestones') requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLInputElement>('[data-editor-field="milestones"]')?.focus());
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    if (!draft.name.trim()) {
      setError(config.labels.requiredNameError ?? 'Add a name before creating.');
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await onSubmit({ ...draft, name: draft.name.trim() });
      if (result === true) onClose();
      else setError(config.labels.submitError ?? 'The item could not be created. Try again.');
    } catch {
      setError(config.labels.submitError ?? 'The item could not be created. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const visibleAdvanced = advancedFields.filter((field) => fields.includes(field.id));
  const showAdvancedToggle = visibleAdvanced.length > 0;

  return (
    <div
      className="linear-overlay"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget || pending.current) return;
        if (openMenu) {
          setOpenMenu(null);
          return;
        }
        onClose();
      }}
    >
      <div className="linear-editor" role="dialog" aria-modal="true" aria-busy={busy} aria-label={config.labels.title} ref={dialogRef}>
        <form onSubmit={submit}>
          <div className="linear-editor-top">
            <span className="linear-editor-crumb">◇{workspace ? `  ${workspace}  ›  ` : '  '}{config.labels.title}</span>
            <span className="linear-spacer" />
            <LinearButton disabled={busy} icon="close" ariaLabel={`Close ${config.labels.title}`} onClick={onClose} />
          </div>
          <div className="linear-editor-content">
            <div className="linear-editor-icon">◇</div>
            <Input disabled={busy} className="linear-editor-title" aria-label="Project name" placeholder={config.labels.namePlaceholder} value={draft.name} onChange={(event) => set('name', event.target.value)} />
            {fields.includes('summary') && <Input disabled={busy} className="linear-editor-summary" aria-label="Short summary" placeholder={config.labels.summaryPlaceholder} value={draft.summary} onChange={(event) => set('summary', event.target.value)} />}
            {(fields.includes('status') || fields.includes('priority') || visibleAdvanced.length > 0) && (
              <div className="linear-editor-controls">
                {fields.includes('status') && !!config.statusOptions?.length && (
                  <LinearMenu
                    disabled={busy}
                    label={draft.status || (config.statusOptions[0] ?? '')}
                    menuLabel="Status"
                    value={draft.status}
                    options={config.statusOptions.map((label) => ({ id: label, label, icon: 'circle' }))}
                    onOpenChange={(open) => setOpenMenu(open ? 'status' : null)}
                    onSelect={(value) => set('status', value)}
                  />
                )}
                {fields.includes('priority') && !!config.priorityOptions?.length && (
                  <LinearMenu
                    disabled={busy}
                    label={draft.priority || (config.priorityOptions[0] ?? '')}
                    menuLabel="Priority"
                    value={draft.priority}
                    defaultOpen={priorityMenuStartsOpen}
                    options={config.priorityOptions.map((label) => ({ id: label, label, icon: 'flag' }))}
                    onOpenChange={(open) => setOpenMenu(open ? 'priority' : null)}
                    onSelect={(value) => set('priority', value)}
                  />
                )}
                {visibleAdvanced.map((field) => (
                  <LinearButton disabled={busy} key={field.id} icon={field.icon} onClick={() => showField(field.id)}>{draft[field.id] || field.label}</LinearButton>
                ))}
              </div>
            )}
            {fields.includes('description') && <Textarea disabled={busy} className="linear-editor-description" aria-label="Description" placeholder={config.labels.descriptionPlaceholder} value={draft.description} onChange={(event) => set('description', event.target.value)} />}
            {showAdvancedToggle && (
              <button disabled={busy} type="button" className="linear-advanced-toggle" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((value) => !value)}>
                {advancedOpen ? config.labels.hideFields ?? 'Hide fields' : config.labels.moreFields ?? 'More fields'}
              </button>
            )}
            {advancedOpen && visibleAdvanced.length > 0 && (
              <div className="linear-editor-advanced">
                {visibleAdvanced.map((field) => (
                  <label key={field.id}>{field.label}<Input disabled={busy} data-editor-field={field.id} aria-label={field.label} type={field.type ?? 'text'} value={draft[field.id]} onChange={(event) => set(field.id, event.target.value)} /></label>
                ))}
              </div>
            )}
          </div>
          <div className="linear-editor-bottom">
            {fields.includes('milestones') && (
              <div className="linear-milestones-wrap">
                <button disabled={busy} type="button" className="linear-milestones" aria-expanded={advancedOpen} onClick={() => showField('milestones')}>
                  <span>{config.labels.milestones ?? 'Milestones'}</span><span aria-hidden="true">+</span>
                </button>
                {advancedOpen && <Input disabled={busy} className="linear-milestones-input" data-editor-field="milestones" aria-label={config.labels.milestones ?? 'Milestones'} value={draft.milestones} onChange={(event) => set('milestones', event.target.value)} />}
              </div>
            )}
            {error && <p className="linear-error" role="alert">{error}</p>}
            <div className="linear-editor-submit"><LinearButton tone="primary" type="submit" disabled={busy}>{busy ? `${config.labels.submit}…` : config.labels.submit}</LinearButton></div>
          </div>
        </form>
      </div>
    </div>
  );
}

export type IssueEditorValues = {
  title: string;
  description: string;
  status: string;
  priority: string;
  assignee: string;
  project: string;
  labels: string;
};

export type LinearIssueEditorField = Exclude<keyof IssueEditorValues, 'title'>;
export type LinearIssueEditorConfig = {
  labels: {
    title: string;
    submit: string;
    titlePlaceholder: string;
    titleField?: string;
    descriptionPlaceholder?: string;
    descriptionField?: string;
    requiredTitleError?: string;
    submitError?: string;
  };
  values?: Partial<IssueEditorValues>;
  fields?: LinearIssueEditorField[];
  statusOptions?: string[];
  priorityOptions?: string[];
  assigneeOptions?: string[];
  projectOptions?: string[];
  labelOptions?: string[];
  initialOpen?: boolean;
  triggerLabel?: string;
  context?: { label: string; icon?: IconName };
  allowCreateMore?: boolean;
  priorityPlaceholder?: string;
  attachments?: { label: string; accept?: string; items: { id: string; name: string }[] };
  moreActions?: LinearOption[];
};

export const emptyIssueEditorValues: IssueEditorValues = {
  title: '',
  description: '',
  status: '',
  priority: '',
  assignee: '',
  project: '',
  labels: '',
};

export type LinearIssueEditorActions = {
  attachFiles?: (files: File[]) => boolean | Promise<boolean>;
  removeAttachment?: (id: string) => boolean | Promise<boolean>;
  moreAction?: (id: string, draft: IssueEditorValues) => Partial<IssueEditorValues> | false | Promise<Partial<IssueEditorValues> | false>;
};

export function LinearIssueEditor({ workspace, config, onClose, onSubmit, actions = {} }: {
  workspace?: string;
  config: LinearIssueEditorConfig;
  onClose: () => void;
  onSubmit: (value: IssueEditorValues) => boolean | Promise<boolean>;
  actions?: LinearIssueEditorActions;
}) {
  const fields = config.fields ?? [];
  const [draft, setDraft] = useState<IssueEditorValues>({
    ...emptyIssueEditorValues,
    status: fields.includes('status') ? config.statusOptions?.[0] ?? '' : '',
    priority: fields.includes('priority') ? config.priorityOptions?.[0] ?? '' : '',
    ...config.values,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [createMore, setCreateMore] = useState(false);
  const focusAfterCreate = useRef(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const pending = useRef(false);
  const context = config.context ?? (workspace ? { label: workspace, icon: 'team' as const } : undefined);
  const canAttach = !!(config.attachments && actions.attachFiles);
  const hasMore = !!(config.moreActions?.length && actions.moreAction);
  const focusTitle = () => dialogRef.current?.querySelector<HTMLInputElement>('.linear-editor-title')?.focus();

  useEffect(() => {
    if (busy || !focusAfterCreate.current) return;
    focusAfterCreate.current = false;
    focusTitle();
  }, [busy, draft.title]);

  useEffect(() => {
    previousFocus.current = document.activeElement as HTMLElement;
    const frame = requestAnimationFrame(focusTitle);
    return () => { cancelAnimationFrame(frame); previousFocus.current?.focus(); };
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.defaultPrevented || openMenu) return;
        event.preventDefault();
        event.stopPropagation();
        if (!pending.current) onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]):not([hidden]),textarea:not([disabled])') ?? []);
      if (!focusables.length) return;
      const index = focusables.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && index <= 0) {
        event.preventDefault();
        focusables.at(-1)?.focus();
      } else if (!event.shiftKey && index === focusables.length - 1) {
        event.preventDefault();
        focusables[0]?.focus();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose, openMenu]);

  const set = (key: keyof IssueEditorValues, value: string) => setDraft((current) => ({ ...current, [key]: value }));
  async function run(operation: () => Promise<boolean>, message: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (!await operation()) setError(message);
    } catch {
      setError(message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.title.trim()) {
      setError(config.labels.requiredTitleError ?? 'Add a title before creating.');
      focusTitle();
      return;
    }
    void run(async () => {
      const result = await onSubmit({ ...draft, title: draft.title.trim() });
      if (result !== true) return false;
      if (config.allowCreateMore && createMore) {
        focusAfterCreate.current = true;
        setDraft((current) => ({ ...current, title: '', description: '' }));
      } else onClose();
      return true;
    }, config.labels.submitError ?? 'The issue could not be created. Try again.');
  }

  const properties: { field: Exclude<LinearIssueEditorField, 'description'>; label: string; icon: IconName; options?: string[] }[] = [
    { field: 'status', label: 'Status', icon: 'backlog', options: config.statusOptions },
    { field: 'priority', label: 'Priority', icon: 'priority', options: config.priorityOptions },
    { field: 'assignee', label: 'Assignee', icon: 'assignee', options: config.assigneeOptions },
    { field: 'project', label: 'Project', icon: 'project', options: config.projectOptions },
    { field: 'labels', label: 'Labels', icon: 'label', options: config.labelOptions },
  ];
  const visibleProperties = properties.filter((property) => fields.includes(property.field) && property.options?.length);

  return (
    <div className="linear-overlay linear-issue-overlay" onMouseDown={(event) => {
      if (event.target !== event.currentTarget || pending.current) return;
      if (openMenu) { setOpenMenu(null); return; }
      onClose();
    }}>
      <div className={`linear-editor linear-issue-editor${expanded ? ' linear-issue-editor--expanded' : ''}`} role="dialog" aria-modal="true" aria-label={config.labels.title} ref={dialogRef}>
        <form onSubmit={submit} aria-busy={busy}>
          <div className="linear-editor-top">
            <span className="linear-editor-crumb">
              {context && <><span className="linear-issue-context"><LinearIcon name={context.icon ?? 'team'} size={14} /><span>{context.label}</span></span><span aria-hidden="true">›</span></>}
              <span>{config.labels.title}</span>
            </span>
            <span className="linear-spacer" />
            <LinearButton icon={expanded ? 'restore' : 'expand'} ariaLabel={expanded ? 'Restore issue dialog' : 'Expand issue dialog'} onClick={() => setExpanded((value) => !value)} />
            <LinearButton icon="close" ariaLabel={`Close ${config.labels.title}`} disabled={busy} onClick={onClose} />
          </div>
          <div className="linear-editor-content">
            <Input className="linear-editor-title" aria-label={config.labels.titleField ?? 'Issue title'} placeholder={config.labels.titlePlaceholder} value={draft.title} disabled={busy} onChange={(event) => set('title', event.target.value)} />
            {fields.includes('description') && <LinearAutoTextarea className="linear-editor-description" aria-label={config.labels.descriptionField ?? 'Issue description'} placeholder={config.labels.descriptionPlaceholder} value={draft.description} disabled={busy} onChange={(event) => set('description', event.target.value)} />}
          </div>
          {(visibleProperties.length > 0 || hasMore) && <div className="linear-editor-controls linear-issue-editor-controls">
            {visibleProperties.map(({ field, label, icon, options }) => <LinearMenu
              key={field} label={field === 'priority' && draft.priority === config.priorityOptions?.[0] ? config.priorityPlaceholder ?? draft.priority : draft[field] || label} menuLabel={`Issue ${field}`} icon={icon} showChevron={false} disabled={busy}
              value={draft[field]} options={options!.map((value) => ({ id: value, label: value, icon }))}
              onOpenChange={(open) => setOpenMenu(open ? field : null)} onSelect={(value) => set(field, value)}
            />)}
            {hasMore && <LinearMenu label="More issue options" icon="more" iconOnly showChevron={false} kind="action" disabled={busy} options={config.moreActions!} onOpenChange={(open) => setOpenMenu(open ? 'more' : null)} onSelect={(id) => {
              void run(async () => {
                const patch = await actions.moreAction!(id, { ...draft });
                if (patch === false) return false;
                setDraft((current) => ({ ...current, ...patch }));
                return true;
              }, 'The action could not be completed. Try again.');
            }} />}
          </div>}
          {config.attachments && config.attachments.items.length > 0 && <ul className="linear-issue-attachments" aria-label="Issue attachments">
            {config.attachments.items.map((item) => <li key={item.id}><LinearIcon name="attachment" size={14} /><span>{item.name}</span>{actions.removeAttachment && <LinearButton icon="close" ariaLabel={`Remove ${item.name}`} disabled={busy} onClick={() => { void run(async () => await actions.removeAttachment!(item.id), 'The attachment could not be removed. Try again.'); }} />}</li>)}
          </ul>}
          {error && <p className="linear-error" role="alert">{error}</p>}
          <div className="linear-editor-bottom">
            {canAttach && <>
              <input ref={fileRef} type="file" hidden multiple accept={config.attachments!.accept} aria-label={config.attachments!.label} onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = '';
                if (files.length) void run(async () => await actions.attachFiles!(files), 'The attachment could not be added. Try again.');
              }} />
              <LinearButton className="linear-issue-attach" icon="attachment" ariaLabel={config.attachments!.label} disabled={busy} onClick={() => fileRef.current?.click()} />
            </>}
            <span className="linear-spacer" />
            {config.allowCreateMore && <button className="linear-create-more" type="button" role="switch" aria-checked={createMore} disabled={busy} onClick={() => setCreateMore((value) => !value)}><span aria-hidden="true" />Create more</button>}
            <LinearButton tone="primary" type="submit" disabled={busy}>{busy ? `${config.labels.submit}…` : config.labels.submit}</LinearButton>
          </div>
        </form>
      </div>
    </div>
  );
}
