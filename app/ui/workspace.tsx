"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowLeft, BookOpenCheck, Check, ClipboardList, Plus, Upload } from "lucide-react";
import type { User } from "@firebase/auth";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { LinearPageHeader, LinearShell } from "@/src/neander-design-pack/linear/2.0.0/LinearFramework";
import { dateLabel, monthLabel, type Period, type PeriodDetail, type Person, type TaskDetail } from "@/lib/close";
import type { Member } from "@/server/auth";
import { ActionDialog, InviteForm, Pick, StartPeriodForm, TaskForm } from "./close-forms";
import { Activity, EvidenceLink, SettingsSection, Stats, TaskRows, TaskStatus } from "./close-views";
import { api, publicError } from "./identity";

type Dashboard = { periods: Period[]; people: Person[]; reminders: boolean };
type Team = {
  people: Person[];
  invitations: { id: string; email: string; role: string; delivery: string; expires_at: string }[];
};
type Route = { view: "periods" | "team"; period: string | null; task: string | null };
type Dialog = "start" | "add" | "assign" | "close" | "blocker" | "return" | "approve" | "invite";
type FocusedDialog = { kind: Dialog; trigger: HTMLElement | null; submissionId?: string };
type ReminderFeedback = { kind: "saving" } | { kind: "success" | "error"; message: string };
const prefix = "/api/close/";
const emptyRoute: Route = { view: "periods", period: null, task: null };
const validId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const filters = [{ value: "all", label: "All tasks" }, { value: "mine", label: "My tasks" },
  { value: "blockers", label: "Blocked" }, { value: "review", label: "In review" }, { value: "open", label: "Awaiting sign-off" }];

function urlRoute(): Route {
  const query = new URLSearchParams(location.search);
  const id = (parameter: string) => {
    const value = query.get(parameter);
    return value && validId.test(value) ? value : null;
  };
  return { view: query.get("view") === "team" ? "team" : "periods", period: id("period"), task: id("task") };
}

export function Workspace({ member, user, leave, ownsAccount }: {
  member: Member; user: User; leave: () => Promise<void>; ownsAccount: () => boolean;
}) {
  const [route, setRoute] = useState(emptyRoute);
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [team, setTeam] = useState<Team>();
  const [period, setPeriod] = useState<PeriodDetail>();
  const [task, setTask] = useState<TaskDetail>();
  const [dialog, setDialog] = useState<FocusedDialog>();
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reminderFeedback, setReminderFeedback] = useState<ReminderFeedback>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loadVersion, setLoadVersion] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const taskTrigger = useRef<HTMLElement | null>(null);
  const reminderButton = useRef<HTMLButtonElement>(null);
  const reminderControls = useRef<HTMLDivElement>(null);
  const savingReminders = reminderFeedback?.kind === "saving";
  const controller = member.role === "controller";
  const shownPeriodId = route.period ?? dashboard?.periods[0]?.id ?? null;
  const currentPeriod = period?.id === shownPeriodId ? period : undefined;
  const currentTask = task?.id === route.task ? task : undefined;

  const loadDashboard = useCallback(async () => setDashboard(await api<Dashboard>(prefix + "dashboard", user)), [user]);

  useEffect(() => {
    const sync = () => setRoute(urlRoute());
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  useEffect(() => {
    let live = true;
    void api<Dashboard>(prefix + "dashboard", user).then(data => {
      if (live) setDashboard(data);
    }).catch(cause => {
      if (live) { setError(publicError(cause)); setLoading(false); }
    });
    return () => { live = false; };
  }, [user, loadVersion]);

  useEffect(() => {
    if (!dashboard) return;
    let live = true;
    const capture = async () => {
      try {
        if (route.view === "team") {
          const data = await api<Team>(prefix + "team", user);
          if (live) setTeam(data);
        } else if (route.task) {
          const data = await api<TaskDetail>(prefix + "tasks/" + route.task, user);
          if (live) setTask(data);
        } else if (shownPeriodId) {
          const data = await api<PeriodDetail>(prefix + "periods/" + shownPeriodId, user);
          if (live) setPeriod(data);
        }
      } catch (cause) {
        if (live) setError(publicError(cause));
      } finally {
        if (live) setLoading(false);
      }
    };
    void capture();
    return () => { live = false; };
  }, [dashboard, route, shownPeriodId, user, loadVersion]);

  useEffect(() => {
    if (!loading) {
      const id = window.requestAnimationFrame(() => {
        const previous = taskTrigger.current;
        if (!route.task && previous?.isConnected) { previous.focus(); taskTrigger.current = null; }
        else heading.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [route.view, route.task, shownPeriodId, loading]);

  useEffect(() => {
    if (reminderFeedback && reminderFeedback.kind !== "saving" && document.activeElement === reminderButton.current) {
      reminderControls.current?.scrollIntoView({ block: "nearest" });
    }
  }, [reminderFeedback]);

  function navigate(next: Route) {
    const params = new URLSearchParams();
    if (next.view === "team") params.set("view", "team");
    if (next.period) params.set("period", next.period);
    if (next.task) params.set("task", next.task);
    history.pushState(null, "", params.size ? "/?" + params : "/");
    if (!savingReminders) setReminderFeedback(undefined);
    setError("");
    setNotice("");
    setLoading(true);
    setRoute(next);
  }

  function show(kind: Dialog, event: MouseEvent<HTMLElement>) {
    setDialog({ kind, trigger: event.currentTarget, submissionId: currentTask?.submission_id ?? undefined });
  }

  async function operation(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await work(); } catch (cause) { setError(publicError(cause)); }
    finally { setBusy(false); }
  }

  async function toggleReminders(event: MouseEvent<HTMLButtonElement>) {
    if (busy || savingReminders) return;
    event.currentTarget.focus({ preventScroll: true });
    setReminderFeedback({ kind: "saving" });
    try {
      const { enabled } = await api<{ enabled: boolean }>(prefix + "settings/reminders", user, { enabled: !dashboard?.reminders });
      setDashboard(current => current && { ...current, reminders: enabled });
      setReminderFeedback({ kind: "success", message: enabled ? "Reminders enabled." : "Reminders turned off." });
    } catch (cause) {
      setReminderFeedback({ kind: "error", message: publicError(cause) });
    }
  }

  async function change(data: Record<string, unknown>) {
    if (!currentTask) return;
    setTask(await api<TaskDetail>(prefix + "tasks/" + currentTask.id, user, data));
    if (data.action === "assign" || data.action === "submit" || data.action === "approve") {
      await loadDashboard();
    }
  }

  async function upload(file: File, form: HTMLFormElement) {
    if (!currentTask) return;
    await operation(async () => {
      setTask(await api<TaskDetail>(prefix + "tasks/" + currentTask.id + "/evidence", user, undefined, {
        method: "POST", body: file, headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
      }));
      form.reset();
      setNotice("Evidence uploaded.");
    });
  }

  async function download(id: string, name: string) {
    if (!currentTask || !ownsAccount()) return;
    await operation(async () => {
      const blob = await api<Blob>(prefix + "tasks/" + currentTask.id + "/evidence/" + id, user, undefined, {
        headers: { accept: "application/octet-stream" },
      });
      if (!ownsAccount()) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
  }

  const openTasks = currentPeriod?.tasks.filter(item => {
    if (filter === "mine") return item.owner_id === member.uid || item.reviewer_id === member.uid;
    if (filter === "blockers") return Boolean(item.blocker);
    if (filter === "review") return item.status === "review";
    if (filter === "open") return item.status !== "signed_off";
    return true;
  }) ?? [];
  const editable = !!currentTask && !currentTask.closed_at && ["open", "changes"].includes(currentTask.status);
  const preparing = editable && member.role === "preparer" && currentTask.owner_id === member.uid;
  const reviewing = !!currentTask && !currentTask.closed_at && currentTask.status === "review" &&
    member.role === "reviewer" && currentTask.reviewer_id === member.uid;
  const returnNote = currentTask?.status === "changes" ? currentTask.events.find(item => item.action === "Changes requested")?.detail : null;
  const teamOpen = route.view === "team";
  const mainHeading = teamOpen ? "Team" : currentTask?.title ?? (currentPeriod ? monthLabel(currentPeriod.month) : "Close periods");
  const dialogProps = dialog && { trigger: dialog.trigger, dismiss: () => setDialog(undefined) };
  const signOut = () => { void operation(leave); };

  return <div className="close-workspace linear-pack linear-light">
    <LinearShell workspaceHeader={{ label: member.workspace, mark: "C" }}
      scopes={[{ id: "finance", items: [
        { id: "periods", label: "Close periods", icon: "issues" }, { id: "team", label: "Team", icon: "team" },
      ] }]} active={route.view} onNavigate={id => navigate({ ...emptyRoute, view: id === "team" ? "team" : "periods" })}
      >
      <LinearPageHeader title={teamOpen ? "Close Book / Team" : "Close Book / Close periods"}
        action={<Button variant="ghost" size="sm" onClick={signOut}>Sign out</Button>} />
      <div className="mx-auto grid w-full max-w-6xl min-w-0 content-start gap-6 p-4 sm:p-6">
        {route.task && <Button variant="ghost" className="w-fit" onClick={() =>
          navigate({ ...emptyRoute, period: currentTask?.period_id ?? shownPeriodId })}><ArrowLeft aria-hidden="true" />Back to close period</Button>}
        <header className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="grid min-w-0 gap-2">
            <h1 tabIndex={-1} ref={heading} className="break-words text-2xl font-semibold tracking-tight outline-none">{mainHeading}</h1>
            {teamOpen ? <p className="text-sm text-muted-foreground">Manage who prepares and reviews close tasks.</p>
              : currentTask ? <div className="flex flex-wrap items-center gap-2"><TaskStatus task={currentTask} /><span className="text-sm text-muted-foreground">{monthLabel(currentTask.month)} · {currentTask.area}</span></div>
              : currentPeriod ? <div className="flex flex-wrap items-center gap-2">
                <Badge variant={currentPeriod.closed_at ? "secondary" : "outline"}>{currentPeriod.closed_at ? "Closed" : "Open period"}</Badge>
                {currentPeriod.closed_at && <span className="text-sm text-muted-foreground">Closed {dateLabel(currentPeriod.closed_at)}</span>}
              </div> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {controller && !teamOpen && !route.task && dashboard && <Button onClick={event => show("start", event)}><Plus aria-hidden="true" />Start period</Button>}
            {controller && teamOpen && <Button onClick={event => show("invite", event)}><Plus aria-hidden="true" />Invite teammate</Button>}
            {editable && controller && <Button onClick={event => show("assign", event)}>Assign task</Button>}
            {reviewing && <>
              <Button variant="outline" onClick={event => show("return", event)}>Request changes</Button>
              <Button onClick={event => show("approve", event)}><Check aria-hidden="true" />Sign off</Button>
            </>}
          </div>
        </header>
        {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {loading ? <p role="status" className="text-sm text-muted-foreground">Loading close records…</p> : !dashboard ?
          <Button className="w-fit" variant="outline" onClick={() => { setError(""); setLoading(true); setLoadVersion(value => value + 1); }}>Reload workspace</Button> : null}
        {!loading && teamOpen && team && <div className="grid gap-6">
          <SettingsSection title="Members" description="Workspace access is separated by role.">
            <ul className="grid gap-3">{team.people.map(person => <li key={person.uid}
              className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words font-medium">{person.name}</span>
              <Badge variant="outline" className="capitalize">{person.role}</Badge></li>)}</ul>
          </SettingsSection>
          {controller && <>
            <SettingsSection title="Pending invitations" description="An invitation only works for its intended email address.">
              {team.invitations.length ? <ul className="grid gap-3">{team.invitations.map(item =>
                <li key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                  <div className="grid min-w-0 gap-1"><span className="break-all text-sm font-medium">{item.email}</span>
                    <span className="text-xs text-muted-foreground">{item.role === "reviewer" ? "Reviewer" : "Preparer"} · {item.delivery === "accepted" ? "Submitted to email service" : "Delivery unconfirmed"} · Expires {dateLabel(item.expires_at)}</span></div>
                  <Button variant="outline" size="sm" disabled={busy || savingReminders} onClick={() => void operation(async () => {
                    await api(prefix + "invitations/" + item.id + "/revoke", user, {});
                    setTeam(await api<Team>(prefix + "team", user));
                  })}>Revoke</Button>
                </li>)}</ul> : <p className="text-sm text-muted-foreground">No pending invitations.</p>}
            </SettingsSection>
            <SettingsSection title="Due-date reminders" description="Email the assigned preparer or reviewer the day before a task is due, using UTC dates.">
              <div ref={reminderControls} className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Badge variant="outline">{dashboard?.reminders ? "Enabled" : "Off"}</Badge>
                  <Button ref={reminderButton} variant="outline"
                    aria-disabled={busy || savingReminders} className="aria-disabled:cursor-default aria-disabled:opacity-50"
                    onClick={event => void toggleReminders(event)}>
                    {savingReminders ? "Saving…" : dashboard?.reminders ? "Turn off reminders" : "Enable reminders"}
                  </Button>
                </div>
                {reminderFeedback?.kind === "error" && <Alert variant="destructive">
                  <AlertDescription>{reminderFeedback.message}</AlertDescription>
                </Alert>}
                {reminderFeedback?.kind === "success" && <p role="status" className="text-sm">{reminderFeedback.message}</p>}
              </div>
            </SettingsSection>
          </>}
        </div>}
        {!loading && !teamOpen && !route.task && dashboard && (
          dashboard.periods.length > 0 ? <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="w-52 max-w-full"><Pick id="period-picker" label="Close period" value={shownPeriodId ?? dashboard.periods[0].id}
                items={dashboard.periods.map(item => ({ value: item.id, label: monthLabel(item.month) }))}
                onChange={id => navigate({ ...emptyRoute, period: id })} /></div>
              {controller && currentPeriod && !currentPeriod.closed_at && <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={event => show("add", event)}><Plus aria-hidden="true" />Add task</Button>
                <Button variant="outline" onClick={event => show("close", event)}>Close period</Button>
              </div>}
            </div>
            {currentPeriod && <>
              <Stats period={currentPeriod} />
              <Tabs defaultValue="tasks" className="gap-4">
                <TabsList aria-label="Close period views" className="border bg-background"><TabsTrigger value="tasks">Checklist</TabsTrigger><TabsTrigger value="history">Activity</TabsTrigger></TabsList>
                <TabsContent className="grid gap-4" value="tasks">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <h2 className="text-base font-semibold">Close tasks</h2>
                    <div className="w-44 max-w-full"><Pick id="task-filter" label="Show tasks" items={filters} value={filter} onChange={setFilter} /></div>
                  </div>
                  <TaskRows tasks={openTasks} empty={filter === "all" ? "No tasks are available in this period for your role." : "No tasks match this filter."}
                    open={(id, event) => {
                      taskTrigger.current = event.currentTarget;
                      navigate({ ...emptyRoute, task: id, period: currentPeriod.id });
                    }} />
                </TabsContent>
                <TabsContent className="rounded-xl border p-4 sm:p-6" value="history"><h2 className="mb-4 text-base font-semibold">Period activity</h2><Activity events={currentPeriod.events} taskNames={new Map(currentPeriod.tasks.map(item => [item.id, item.title]))} /></TabsContent>
              </Tabs>
            </>}
          </> : !error && <div className="grid gap-3 rounded-xl border p-4 sm:p-6">
            <ClipboardList className="size-6" aria-hidden="true" />
            <h2 className="text-base font-semibold">{controller ? "Start your first close" : "No close periods yet"}</h2>
            <p className="text-sm text-muted-foreground">{controller
              ? "Choose the recurring checklist to get your period underway. Invite preparers and reviewers from Team."
              : "Your controller can start a period and assign you tasks."}</p>
          </div>)}
        {!loading && !teamOpen && route.task && currentTask && <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="grid min-w-0 content-start gap-6">
            {currentTask.closed_at && <Alert><BookOpenCheck aria-hidden="true" /><AlertDescription>This close is complete. Its records are read-only.</AlertDescription></Alert>}
            {returnNote && <Alert><AlertDescription><strong>Reviewer feedback</strong><p className="mt-1 whitespace-pre-wrap break-words">{returnNote}</p></AlertDescription></Alert>}
            {currentTask.blocker && <Alert variant="destructive"><AlertDescription><strong>What’s blocking this task</strong><p className="mt-1 whitespace-pre-wrap break-words">{currentTask.blocker}</p></AlertDescription></Alert>}
            <SettingsSection title="Instructions">
              <p className="whitespace-pre-wrap break-words text-sm">{currentTask.description || "No instructions added."}</p>
            </SettingsSection>
            <SettingsSection title="Evidence" description="Files are private to the controller and assigned teammates.">
              {currentTask.files.length ? <ul className="grid gap-2">{currentTask.files.map(file =>
                <li key={file.id} className="grid min-w-0"><EvidenceLink name={file.name} size={file.size} onClick={() => void download(file.id, file.name)} disabled={busy} /></li>)}</ul>
                : <p className="text-sm text-muted-foreground">No files uploaded.</p>}
              {preparing && <form className="grid min-w-0 gap-2" onSubmit={event => {
                event.preventDefault();
                const file = new FormData(event.currentTarget).get("evidence");
                if (file instanceof File && file.size) void upload(file, event.currentTarget);
              }}>
                <Label htmlFor="evidence-file">Supporting file (up to 5 MB)</Label>
                <Input id="evidence-file" name="evidence" type="file" accept=".pdf,.csv,.txt,.png,.jpg,.jpeg" required />
                <Button className="w-fit" type="submit" variant="outline" disabled={busy}><Upload aria-hidden="true" />Upload evidence</Button>
              </form>}
            </SettingsSection>
            {preparing && <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={event => show("blocker", event)}> {currentTask.blocker ? "Edit blocker" : "Report blocker"}</Button>
              {currentTask.blocker && <Button variant="outline" disabled={busy} onClick={() => void operation(() => change({ action: "blocker", note: null }))}>Clear blocker</Button>}
              <Button disabled={busy || !!currentTask.blocker} onClick={() => void operation(() => change({ action: "submit" }))}>Submit for review</Button>
            </div>}
          </div>
          <div className="grid min-w-0 content-start gap-6">
            <SettingsSection title="Assignment">
              <dl className="grid gap-2 text-sm">
                <div className="grid grid-cols-2 gap-2"><dt className="text-muted-foreground">Preparer</dt><dd className="break-words">{currentTask.owner ?? "Unassigned"}</dd></div>
                <div className="grid grid-cols-2 gap-2"><dt className="text-muted-foreground">Reviewer</dt><dd className="break-words">{currentTask.reviewer ?? "Unassigned"}</dd></div>
                <div className="grid grid-cols-2 gap-2"><dt className="text-muted-foreground">Due date</dt><dd>{dateLabel(currentTask.due_on)}</dd></div>
              </dl>
              {currentTask.signed_at && <><Separator /><p className="text-sm">Signed off by {currentTask.signed_by} on {dateLabel(currentTask.signed_at)}.</p></>}
            </SettingsSection>
            <SettingsSection title="Task activity" description="Preparation, evidence, and review decisions">
              <Activity events={currentTask.events} />
            </SettingsSection>
          </div>
        </div>}

        {dialog?.kind === "start" && dialogProps && <StartPeriodForm {...dialogProps} periods={dashboard?.periods ?? []}
          save={async data => {
            const created = await api<{ id: string }>(prefix + "periods", user, data);
            await loadDashboard();
            setFilter("all");
            navigate({ ...emptyRoute, period: created.id });
          }} />}
        {dialog?.kind === "add" && dialogProps && currentPeriod && <TaskForm {...dialogProps} people={dashboard?.people ?? []} periodMonth={currentPeriod.month}
          save={async data => {
            const item = await api<{ id: string }>(prefix + "periods/" + currentPeriod.id + "/tasks", user, data);
            await loadDashboard();
            navigate({ ...emptyRoute, period: currentPeriod.id, task: item.id });
          }} />}
        {dialog?.kind === "assign" && dialogProps && currentTask && <TaskForm {...dialogProps} task={currentTask}
          people={dashboard?.people ?? []} periodMonth={currentTask.month}
          save={data => change({ action: "assign", due: data.due, owner: data.owner, reviewer: data.reviewer })} />}
        {dialog?.kind === "close" && dialogProps && currentPeriod && <ActionDialog {...dialogProps} title="Close this period?"
          description={currentPeriod.signed === currentPeriod.total && currentPeriod.total
            ? "After close, tasks, sign-offs and evidence become read-only." : "Every task needs sign-off before you can close this period."}
          action="Close period" blocked={!currentPeriod.total || currentPeriod.total !== currentPeriod.signed}
          submit={async () => {
            setPeriod(await api<PeriodDetail>(prefix + "periods/" + currentPeriod.id + "/close", user, {}));
            await loadDashboard();
            setNotice("Period closed.");
          }} />}
        {dialog?.kind === "blocker" && dialogProps && <ActionDialog {...dialogProps} title="Record blocker"
          description="Explain what needs to happen before the task can go to review." action="Save blocker"
          submit={data => change({ action: "blocker", note: data.get("note") })}>
          <div className="grid gap-2"><Label htmlFor="blocker-note">Blocker</Label><Textarea id="blocker-note" name="note" required maxLength={1000} defaultValue={currentTask?.blocker ?? ""} /></div>
        </ActionDialog>}
        {dialog?.kind === "return" && dialogProps && <ActionDialog {...dialogProps} title="Request changes"
          description="Return this task to the preparer with the changes you need." action="Return to preparer"
          submit={data => change({ action: "return", note: data.get("note"), submissionId: dialog.submissionId })}>
          <div className="grid gap-2"><Label htmlFor="review-note">Review note</Label><Textarea id="review-note" name="note" required maxLength={1000} /></div>
        </ActionDialog>}
        {dialog?.kind === "approve" && dialogProps && <ActionDialog {...dialogProps} title="Sign off this task?"
          description="Close Book records your name and the time with the task’s evidence." action="Confirm sign-off"
          submit={() => change({ action: "approve", submissionId: dialog.submissionId })} />}
        {dialog?.kind === "invite" && dialogProps && <InviteForm {...dialogProps} save={async data => {
          const result = await api<{ delivery: string }>(prefix + "invitations", user, data);
          setTeam(await api<Team>(prefix + "team", user));
          setNotice(result.delivery === "accepted" ? "Invitation submitted to the email service." : "Invitation delivery is unconfirmed. Check the pending invitation before trying again.");
        }} />}
      </div>
    </LinearShell>
  </div>;
}
