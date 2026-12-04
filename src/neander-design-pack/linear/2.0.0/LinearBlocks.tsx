import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  LinearAccountMenu,
  LinearButton,
  LinearIcon,
  LinearTabs,
  type IconName,
  type LinearAccountAction,
  type LinearOption,
} from './LinearControls';

export type NavItem = { id: string; label: string; icon: IconName };
export type NavScope = { id: string; label?: string; items: NavItem[] };
export type LinearWorkspaceHeader = {
  label: string;
  mark?: string;
  menuLabel?: string;
  actions?: LinearAccountAction[];
};

function LinearNavGroup({ scope, active, onNavigate }: { scope: NavScope; active?: string; onNavigate: (id: string) => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const itemsId = useId();
  const headingRef = useRef<HTMLButtonElement>(null);
  const isCollapsed = !!scope.label && collapsed;
  return <section className="linear-nav-scope">
    {scope.label && <LinearButton
      buttonRef={headingRef}
      className="linear-nav-heading"
      tone="ghost"
      ariaLabel={`${isCollapsed ? 'Expand' : 'Collapse'} ${scope.label} navigation`}
      ariaExpanded={!isCollapsed}
      ariaControls={itemsId}
      title={scope.label}
      onClick={() => { headingRef.current?.focus(); setCollapsed(!collapsed); }}
    ><span>{scope.label}</span><LinearIcon name="chevron" size={12} /></LinearButton>}
    <div id={itemsId} className={`linear-nav-items${isCollapsed ? ' is-collapsed' : ''}`} aria-hidden={isCollapsed || undefined} inert={isCollapsed}>
      <div>
        {scope.items.map((item) => <button
          type="button"
          key={item.id}
          className={`linear-nav-item ${active === item.id ? 'is-active' : ''}`}
          aria-label={item.label}
          title={item.label}
          aria-current={active === item.id ? 'page' : undefined}
          onClick={() => onNavigate(item.id)}
        ><LinearIcon name={item.icon} size={15} /><span>{item.label}</span></button>)}
      </div>
    </div>
  </section>;
}

export function LinearShell({
  workspaceHeader,
  scopes,
  active,
  onNavigate,
  children,
  onSearch,
  onCompose,
  onAccountAction,
}: {
  workspaceHeader?: LinearWorkspaceHeader;
  scopes: NavScope[];
  active?: string;
  onNavigate: (id: string) => void;
  children: ReactNode;
  onSearch?: () => void;
  onCompose?: () => void;
  onAccountAction?: (id: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const sidebarId = useId();
  const collapseRef = useRef<HTMLButtonElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    (collapsed ? expandRef : collapseRef).current?.focus();
    restoreFocus.current = false;
  }, [collapsed]);
  const toggleSidebar = () => { restoreFocus.current = true; setCollapsed((current) => !current); };
  return (
    <div className={`linear-shell${collapsed ? ' is-sidebar-collapsed' : ''}`}>
      <aside id={sidebarId} className="linear-sidebar" aria-label="Workspace sidebar" aria-hidden={collapsed || undefined} inert={collapsed}>
          <div className="linear-workspace">
            {workspaceHeader && workspaceHeader.actions?.length && onAccountAction ? (
              <LinearAccountMenu
                label={workspaceHeader.label}
                mark={workspaceHeader.mark}
                menuLabel={workspaceHeader.menuLabel}
                actions={workspaceHeader.actions}
                onSelect={onAccountAction}
              />
            ) : workspaceHeader ? (
              <div className="linear-workspace-identity">
                {workspaceHeader.mark && <span className="linear-workspace-mark" aria-hidden="true">{workspaceHeader.mark}</span>}
                <span>{workspaceHeader.label}</span>
              </div>
            ) : null}
            <span className="linear-spacer" />
            <LinearButton buttonRef={collapseRef} icon="view" tone="ghost" className="linear-sidebar-toggle" ariaLabel="Collapse sidebar" title="Collapse sidebar" ariaExpanded={!collapsed} ariaControls={sidebarId} onClick={toggleSidebar} />
            {onSearch && <button type="button" aria-label="Search" onClick={onSearch}><LinearIcon name="search" size={14} /></button>}
            {onCompose && <button type="button" className="linear-compose" aria-label="Compose" onClick={onCompose}><LinearIcon name="edit" size={14} /></button>}
          </div>
        <nav aria-label="Workspace navigation">
          {scopes.filter((scope) => scope.items.length > 0).map((scope) => (
            <LinearNavGroup key={scope.id} scope={scope} active={active} onNavigate={onNavigate} />
          ))}
        </nav>
      </aside>
      <div className="linear-main-region">
        {collapsed && <div className="linear-shell-chrome">
          <LinearButton buttonRef={expandRef} icon="view" tone="ghost" className="linear-sidebar-toggle" ariaLabel="Expand sidebar" title="Expand sidebar" ariaExpanded={false} ariaControls={sidebarId} onClick={toggleSidebar} />
        </div>}
        <main className="linear-main">{children}</main>
      </div>
    </div>
  );
}

export function LinearPageHeader({ title, action }: { title: string; action?: ReactNode }) {
  return <header className="linear-page-top"><span className="linear-breadcrumb">{title}</span><span className="linear-spacer" />{action}</header>;
}

export function LinearToolbar({ tabs, activeTab, onTabChange, label, utilities }: { tabs?: LinearOption[]; activeTab?: string; onTabChange?: (id: string) => void; label?: string; utilities?: ReactNode }) {
  if (!tabs?.length && !utilities) return null;
  return (
    <div className="linear-page-tabs">
      {tabs?.length && activeTab && onTabChange ? <LinearTabs items={tabs} active={activeTab} onChange={onTabChange} label={label} /> : null}
      <span className="linear-spacer" />
      {utilities}
    </div>
  );
}

export type ProjectRow = {
  id: string;
  name: string;
  icon?: string;
  health?: string;
  priority?: string;
  lead?: string;
  target?: string;
  issues?: number;
  progress?: number;
  status?: string;
};

function ProjectRowContent({ project }: { project: ProjectRow }) {
  return <>
    <span className="linear-project-name"><span className="linear-project-glyph">{project.icon ?? '◇'}</span>{project.name}</span>
    <span className="linear-muted">{project.health && <LinearIcon name="circle" size={13} />}{project.health}</span>
    <span className="linear-muted">{project.priority}</span>
    <span className="linear-muted">{project.lead}</span>
    <span className="linear-muted">{project.target}</span>
    <span className="linear-muted">{project.issues}</span>
    <span className="linear-muted">{project.status ?? (project.progress !== undefined ? <><i className="linear-progress-dot" />{project.progress}%</> : undefined)}</span>
  </>;
}

export function LinearProjectList({ projects, onOpen, canOpen, emptyLabel }: {
  projects: ProjectRow[];
  onOpen?: (id: string) => void;
  canOpen?: (id: string) => boolean;
  emptyLabel: string;
}) {
  return (
    <section className="linear-project-list" aria-label="Projects">
      <div className="linear-table-head" aria-hidden="true"><span>Name</span><span>Health</span><span>Priority</span><span>Lead</span><span>Target date</span><span>Issues</span><span>Status</span></div>
      {projects.length ? projects.map((project) => onOpen && (!canOpen || canOpen(project.id)) ? (
        <button type="button" key={project.id} className="linear-project-row" onClick={() => onOpen(project.id)}>
          <ProjectRowContent project={project} />
        </button>
      ) : (
        <div key={project.id} className="linear-project-row linear-project-row--static">
          <ProjectRowContent project={project} />
        </div>
      )) : <div className="linear-empty">{emptyLabel}</div>}
    </section>
  );
}

export type IssueComment = { id: string; author: string; body: string; date?: string };
export type IssueRow = {
  id: string;
  key: string;
  title: string;
  description?: string;
  assignee?: string;
  assigneeId?: string;
  date?: string;
  status?: string;
  statusId?: string;
  priority?: string;
  priorityId?: string;
  project?: string;
  projectId?: string;
  labels?: string[];
  comments?: IssueComment[];
  activity?: string[];
  subIssues?: IssueRow[];
  starred?: boolean;
  subscribed?: boolean;
};
export type IssueGroup = { id: string; label: string; issues: IssueRow[]; color?: string };

function IssueRowContent({ issue, visibleMetadata = ['priority', 'assignee', 'date'] }: { issue: IssueRow; visibleMetadata?: string[] }) {
  return <>
    <span className="linear-issue-key">{issue.priority && visibleMetadata.includes('priority') ? <span className="linear-priority-mark" aria-label={issue.priority}>▰</span> : '—'}&nbsp;&nbsp;{issue.key}</span>
    <span className={`linear-issue-status linear-issue-status--${issue.statusId ?? 'backlog'}`} aria-label={issue.status ?? 'Status'} />
    <span className="linear-issue-title">{issue.title}</span>
    {visibleMetadata.includes('labels') && issue.labels?.slice(0, 2).map((label) => <span className="linear-issue-label" key={label}>{label}</span>)}
    <span className="linear-spacer" />
    {visibleMetadata.includes('project') && issue.project && <span className="linear-muted linear-issue-project">{issue.project}</span>}
    {visibleMetadata.includes('assignee') && issue.assignee && <span className="linear-muted linear-issue-assignee"><span className="linear-avatar" aria-hidden="true">{issue.assignee.slice(0, 1)}</span>{issue.assignee}</span>}
    {visibleMetadata.includes('date') && issue.date && <span className="linear-muted linear-issue-date">{issue.date}</span>}
  </>;
}

export function LinearIssueList({ groups, onOpen, onAdd, density = 'comfortable', visibleMetadata }: { groups: IssueGroup[]; onOpen?: (id: string) => void; onAdd?: (groupId: string) => void; density?: 'compact' | 'comfortable'; visibleMetadata?: string[] }) {
  const [collapsed, setCollapsed] = useState<string[]>([]);
  return (
    <section className={`linear-issues linear-issues--${density}`} aria-label="Issues">
      {groups.map((group) => {
        const isCollapsed = collapsed.includes(group.id);
        return (
          <div className="linear-issue-group" key={group.id}>
            <div className="linear-issue-heading">
              <button
                type="button"
                className="linear-collapse"
                aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${group.label}`}
                aria-expanded={!isCollapsed}
                onClick={() => setCollapsed((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id])}
              >
                <LinearIcon name="chevron" size={12} />
              </button>
              <span className="linear-status-ring" style={group.color ? { borderColor: group.color } : undefined} />
              <strong>{group.label}</strong>
              <span>{group.issues.length}</span>
              <span className="linear-spacer" />
              {onAdd && <LinearButton icon="plus" ariaLabel={`Add issue to ${group.label}`} onClick={() => onAdd(group.id)} />}
            </div>
            {!isCollapsed && group.issues.map((issue) => onOpen ? (
              <button className="linear-issue-row" type="button" key={issue.id} data-issue-id={issue.id} onClick={() => onOpen(issue.id)}>
                <IssueRowContent issue={issue} visibleMetadata={visibleMetadata} />
              </button>
            ) : (
              <div className="linear-issue-row linear-issue-row--static" key={issue.id}>
                <IssueRowContent issue={issue} visibleMetadata={visibleMetadata} />
              </div>
            ))}
          </div>
        );
      })}
    </section>
  );
}

export type Property = { id: string; label: string; value: string; icon?: IconName; tone?: 'orange' | 'purple' | 'green' };
export type Overview = {
  projectId?: string;
  name: string;
  icon?: string;
  subtitle?: string;
  properties?: Property[];
  description?: string;
  milestonePrompt?: string;
  milestoneSummary?: string;
  activity?: string[];
  updateLabel?: string;
};

function PropertyContent({ property }: { property: Property }) {
  return <><span>{property.label}</span><span>{property.icon && <LinearIcon name={property.icon} size={13} />}<span className="linear-property-value" title={property.value}>{property.value}</span></span></>;
}

export function LinearProjectOverview({ project, onPropertyClick, onWriteUpdate }: { project: Overview; onPropertyClick?: (id: string) => void; onWriteUpdate?: () => void }) {
  const properties = project.properties ?? [];
  const showRail = properties.length > 0 || !!project.milestoneSummary || !!project.activity?.length;
  return (
    <div className="linear-overview-body">
      <div className="linear-overview-content">
        <div className="linear-overview-intro">
          <div className="linear-overview-icon">{project.icon ?? '◇'}</div>
          <h1>{project.name}</h1>
          {project.subtitle && <p>{project.subtitle}</p>}
        </div>
        {properties.length > 0 && (
          <div className="linear-overview-chips" aria-label="Project properties">
            <b>Properties</b>
            {properties.slice(0, 6).map((property) => <span key={property.id}>{property.icon && <LinearIcon name={property.icon} size={13} />}<span className="linear-property-value" title={property.value}>{property.value}</span></span>)}
          </div>
        )}
        {onWriteUpdate && project.updateLabel && <button className="linear-update-box" type="button" onClick={onWriteUpdate}><LinearIcon name="edit" size={14} />{project.updateLabel}</button>}
        {project.description && <div className="linear-overview-section"><h2>Description</h2><p>{project.description}</p></div>}
        {project.milestonePrompt && <div className="linear-overview-section"><h2>Milestones</h2><p>{project.milestonePrompt}</p></div>}
      </div>
      {showRail && (
        <aside className="linear-properties" aria-label="Project details">
          {properties.length > 0 && <section className="linear-rail-card"><div className="linear-rail-heading">Properties</div>{properties.map((property) => onPropertyClick ? (
            <button key={property.id} className="linear-property-row" type="button" onClick={() => onPropertyClick(property.id)}><PropertyContent property={property} /></button>
          ) : (
            <div key={property.id} className="linear-property-row linear-property-row--static"><PropertyContent property={property} /></div>
          ))}</section>}
          {project.milestoneSummary && <section className="linear-rail-section"><b>Milestones</b><p>{project.milestoneSummary}</p></section>}
          {!!project.activity?.length && <section className="linear-rail-section"><b>Activity</b>{project.activity.map((item, index) => <p key={`${item}-${index}`}>{item}</p>)}</section>}
        </aside>
      )}
    </div>
  );
}
