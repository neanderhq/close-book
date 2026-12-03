import { useState } from 'react';
import { LinearButton, LinearToast, type LinearOption } from './LinearControls';
import {
  LinearProjectList,
  LinearProjectOverview,
  LinearShell,
  LinearToolbar,
  type IssueGroup,
  type IssueRow,
  type IssueComment,
  type LinearWorkspaceHeader,
  type NavScope,
  type Overview,
  type ProjectRow,
} from './LinearBlocks';
import {
  LinearIssueEditor,
  LinearProjectEditor,
  type EditorValues,
  type IssueEditorValues,
  type LinearEditorConfig,
  type LinearIssueEditorConfig,
  type LinearIssueEditorActions,
} from './LinearEditor';
import {
  LinearIssueWorkbench,
  type LinearIssueDetailConfig,
  type LinearIssueDisplay,
  type LinearIssueFilterGroup,
} from './LinearIssueWorkbench';
import './tokens.css';
import './pack.css';

export type LinearScreen = 'projects' | 'issues' | 'overview';
export type LinearDataTab = LinearOption & { itemIds?: string[] };
export type LinearSurfaceControls = { filterLabel?: string; displayLabel?: string };
export type LinearProjectSurface = {
  title: string;
  rows: ProjectRow[];
  emptyLabel: string;
  tabs?: LinearDataTab[];
  defaultTabId?: string;
  controls?: LinearSurfaceControls;
};
export type LinearIssueSurface = {
  title: string;
  groups: IssueGroup[];
  tabs?: LinearDataTab[];
  defaultTabId?: string;
  controls?: LinearSurfaceControls;
  navIds?: string[];
  defaultView?: 'list' | 'board';
  initialIssueId?: string;
  filterGroups?: LinearIssueFilterGroup[];
  display?: LinearIssueDisplay;
  hiddenBoardColumns?: string[];
  detail?: LinearIssueDetailConfig;
};
export type LinearOverviewSurface = {
  project: Overview;
  tabs?: LinearOption[];
  defaultTabId?: string;
};

export type LinearModel = {
  workspace: string;
  workspaceHeader?: LinearWorkspaceHeader;
  scopes: NavScope[];
  projects?: LinearProjectSurface;
  issues?: LinearIssueSurface;
  overview?: LinearOverviewSurface;
  projectEditor?: LinearEditorConfig;
  issueEditor?: LinearIssueEditorConfig;
  defaultScreen?: LinearScreen;
  feedback?: { message: string; detail?: string; tone?: 'success' | 'error' };
};

export type LinearActions = {
  issueEditor?: LinearIssueEditorActions;
  createProject?: (values: EditorValues) => boolean | Promise<boolean>;
  openProject?: (id: string) => void;
  openIssue?: (id: string) => void;
  createIssue?: (values: IssueEditorValues, groupId?: string) => boolean | Promise<boolean>;
  navigate?: (id: string) => void;
  writeUpdate?: () => void;
  propertyClick?: (id: string) => void;
  selectOverviewTab?: (id: string) => void;
  filterProjects?: () => void;
  displayProjects?: () => void;
  filterIssues?: () => void;
  displayIssues?: () => void;
  issueFilterChange?: (filters: Record<string, string>) => void;
  issueDisplayChange?: (display: Required<LinearIssueDisplay>) => void;
  updateIssue?: (id: string, patch: Partial<IssueGroup['issues'][number]>) => boolean | Promise<boolean>;
  createSubIssue?: (parentId: string, title: string) => IssueRow | false | Promise<IssueRow | false>;
  addIssueComment?: (issueId: string, body: string) => IssueComment | false | Promise<IssueComment | false>;
  archiveIssue?: (id: string) => boolean | Promise<boolean>;
  search?: () => void;
  compose?: () => void;
  accountAction?: (id: string) => void;
  dismissFeedback?: () => void;
};

function initialScreen(model: LinearModel): LinearScreen | undefined {
  const available: LinearScreen[] = [];
  if (model.projects) available.push('projects');
  if (model.issues) available.push('issues');
  if (model.overview) available.push('overview');
  return model.defaultScreen && available.includes(model.defaultScreen) ? model.defaultScreen : available[0];
}

export function LinearFramework({ model, actions = {} }: { model: LinearModel; actions?: LinearActions }) {
  const [requestedScreen, setScreen] = useState<LinearScreen | undefined>(() => initialScreen(model));
  const [projectEditorOpen, setProjectEditorOpen] = useState(model.projectEditor?.initialOpen ?? false);
  const [issueEditorOpen, setIssueEditorOpen] = useState(model.issueEditor?.initialOpen ?? false);
  const [issueGroupId, setIssueGroupId] = useState<string>();
  const [projectTabId, setProjectTabId] = useState(model.projects?.defaultTabId ?? model.projects?.tabs?.[0]?.id);
  const [issueTabId, setIssueTabId] = useState(model.issues?.defaultTabId ?? model.issues?.tabs?.[0]?.id);
  const [overviewTabId, setOverviewTabId] = useState(model.overview?.defaultTabId ?? model.overview?.tabs?.[0]?.id);
  const [pendingIssueCopy, setPendingIssueCopy] = useState(false);

  const available: LinearScreen[] = [];
  if (model.projects) available.push('projects');
  if (model.issues) available.push('issues');
  if (model.overview) available.push('overview');

  // Customer queries can supply or remove surfaces after the first render.
  const screen = requestedScreen && available.includes(requestedScreen) ? requestedScreen : initialScreen(model);

  const selectedProjectTab = model.projects?.tabs?.find((tab) => tab.id === (projectTabId ?? model.projects?.defaultTabId)) ?? model.projects?.tabs?.[0];
  const selectedIssueTab = model.issues?.tabs?.find((tab) => tab.id === (issueTabId ?? model.issues?.defaultTabId)) ?? model.issues?.tabs?.[0];
  const selectedOverviewTab = model.overview?.tabs?.find((tab) => tab.id === (overviewTabId ?? model.overview?.defaultTabId)) ?? model.overview?.tabs?.[0];

  function navigate(id: string) {
    if (pendingIssueCopy) return;
    if (available.includes(id as LinearScreen)) setScreen(id as LinearScreen);
    else if (model.issues?.navIds?.includes(id)) setScreen('issues');
    actions.navigate?.(id);
  }

  const hasProjectUtilities = !!(
    model.projectEditor?.triggerLabel && actions.createProject
    || model.projects?.controls?.filterLabel && actions.filterProjects
    || model.projects?.controls?.displayLabel && actions.displayProjects
  );
  const projectUtilities = screen === 'projects' && model.projects && hasProjectUtilities ? <>
    {model.projectEditor?.triggerLabel && actions.createProject && <LinearButton icon="plus" onClick={() => setProjectEditorOpen(true)}>{model.projectEditor.triggerLabel}</LinearButton>}
    {model.projects.controls?.filterLabel && actions.filterProjects && <LinearButton icon="filter" ariaLabel={model.projects.controls.filterLabel} onClick={actions.filterProjects} />}
    {model.projects.controls?.displayLabel && actions.displayProjects && <LinearButton icon="sliders" ariaLabel={model.projects.controls.displayLabel} onClick={actions.displayProjects} />}
  </> : undefined;

  const hasIssueUtilities = !!(
    model.issueEditor?.triggerLabel && actions.createIssue
    || model.issues?.controls?.filterLabel && actions.filterIssues
    || model.issues?.controls?.displayLabel && actions.displayIssues
  );
  const issueUtilities = screen === 'issues' && model.issues && hasIssueUtilities ? <>
    {model.issueEditor?.triggerLabel && actions.createIssue && <LinearButton disabled={pendingIssueCopy} icon="plus" onClick={() => { setIssueGroupId(undefined); setIssueEditorOpen(true); }}>{model.issueEditor.triggerLabel}</LinearButton>}
    {model.issues.controls?.filterLabel && actions.filterIssues && <LinearButton icon="filter" ariaLabel={model.issues.controls.filterLabel} disabled={pendingIssueCopy} onClick={actions.filterIssues} />}
    {model.issues.controls?.displayLabel && actions.displayIssues && <LinearButton icon="sliders" ariaLabel={model.issues.controls.displayLabel} disabled={pendingIssueCopy} onClick={actions.displayIssues} />}
  </> : undefined;

  const visibleScopes = model.scopes.map((scope) => ({
    ...scope,
    items: scope.items.filter((item) => available.includes(item.id as LinearScreen) || !!model.issues?.navIds?.includes(item.id) || !!actions.navigate),
  }));

  const issueGroup = model.issues?.groups.find((group) => group.id === issueGroupId);
  const projectRows = model.projects?.rows.filter((row) => !selectedProjectTab?.itemIds || selectedProjectTab.itemIds.includes(row.id)) ?? [];
  const overviewMatchesProject = (id: string) => !!model.overview && (!model.overview.project.projectId || model.overview.project.projectId === id);

  return (
    <div className="linear-pack linear-light">
      <LinearShell
        workspaceHeader={model.workspaceHeader}
        scopes={visibleScopes}
        active={screen}
        onNavigate={navigate}
        onSearch={actions.search}
        onCompose={actions.compose}
        onAccountAction={actions.accountAction}
      >
        {screen === 'projects' && model.projects && <>
          <LinearToolbar
            tabs={model.projects.tabs}
            activeTab={selectedProjectTab?.id}
            onTabChange={setProjectTabId}
            label={`${model.projects.title} views`}
            utilities={projectUtilities}
          />
          <LinearProjectList
            projects={projectRows}
            emptyLabel={model.projects.emptyLabel}
            canOpen={actions.openProject ? undefined : overviewMatchesProject}
            onOpen={actions.openProject || model.overview ? (id) => {
              actions.openProject?.(id);
              if (overviewMatchesProject(id)) setScreen('overview');
            } : undefined}
          />
        </>}
        {screen === 'issues' && model.issues && <>
          <LinearToolbar
            tabs={model.issues.tabs}
            activeTab={selectedIssueTab?.id}
            onTabChange={setIssueTabId}
            label={`${model.issues.title} views`}
            utilities={issueUtilities}
          />
          <LinearIssueWorkbench
            onPendingCopyChange={setPendingIssueCopy}
            model={{
              groups: model.issues.groups,
              visibleGroupIds: selectedIssueTab?.itemIds,
              defaultView: model.issues.defaultView,
              initialIssueId: model.issues.initialIssueId,
              filterGroups: model.issues.filterGroups,
              display: model.issues.display,
              hiddenBoardColumns: model.issues.hiddenBoardColumns,
              detail: model.issues.detail ? { workspaceLabel: model.workspace, issuesLabel: model.issues.title, ...model.issues.detail } : undefined,
            }}
            actions={{
              openIssue: actions.openIssue,
              createInGroup: model.issueEditor && actions.createIssue ? (groupId) => {
                setIssueGroupId(groupId);
                setIssueEditorOpen(true);
              } : undefined,
              filterChange: actions.issueFilterChange,
              displayChange: actions.issueDisplayChange,
              updateIssue: actions.updateIssue,
              createSubIssue: actions.createSubIssue,
              addComment: actions.addIssueComment,
              archiveIssue: actions.archiveIssue,
            }}
          />
        </>}
        {screen === 'overview' && model.overview && <>
          <LinearToolbar
            tabs={actions.selectOverviewTab ? model.overview.tabs : undefined}
            activeTab={selectedOverviewTab?.id}
            onTabChange={(id) => {
              setOverviewTabId(id);
              actions.selectOverviewTab?.(id);
            }}
            label="Project views"
          />
          <LinearProjectOverview project={model.overview.project} onWriteUpdate={actions.writeUpdate} onPropertyClick={actions.propertyClick} />
        </>}
        {projectEditorOpen && model.projectEditor && actions.createProject && (
          <LinearProjectEditor workspace={model.workspace} config={model.projectEditor} onClose={() => setProjectEditorOpen(false)} onSubmit={actions.createProject} />
        )}
        {issueEditorOpen && model.issueEditor && actions.createIssue && (
          <LinearIssueEditor
            workspace={model.workspace}
            config={issueGroup ? { ...model.issueEditor, values: { ...model.issueEditor.values, status: issueGroup.label } } : model.issueEditor}
            actions={actions.issueEditor}
            onClose={() => setIssueEditorOpen(false)}
            onSubmit={(values) => actions.createIssue?.(values, issueGroupId) ?? false}
          />
        )}
      </LinearShell>
      {model.feedback && <LinearToast message={model.feedback.message} detail={model.feedback.detail} tone={model.feedback.tone} onDismiss={actions.dismissFeedback} />}
    </div>
  );
}

export { LinearShell, LinearPageHeader, LinearToolbar, LinearProjectList, LinearIssueList, LinearProjectOverview } from './LinearBlocks';
export { LinearIssueEditor, LinearProjectEditor } from './LinearEditor';
export { LinearAccountMenu, LinearButton, LinearIcon, LinearMenu, LinearPill, LinearTabs, LinearToast } from './LinearControls';
export { LinearIssueWorkbench } from './LinearIssueWorkbench';
export type { LinearIssueDetailConfig, LinearIssueDisplay, LinearIssueFilterGroup } from './LinearIssueWorkbench';
