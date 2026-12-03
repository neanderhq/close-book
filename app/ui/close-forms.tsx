"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { areas, monthLabel, recurring, type Period, type Person, type Task } from "@/lib/close";
import { publicError } from "./identity";

type Choice = { value: string; label: string };
export function Pick({ id, label, items, value, onChange }: {
  id: string; label: string; items: Choice[]; value: string; onChange: (value: string) => void;
}) {
  return <div className="grid min-w-0 gap-2">
    <Label id={id + "-label"} htmlFor={id}>{label}</Label>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-labelledby={id + "-label"} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>{items.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
}

export function ActionDialog({ title, description, action, trigger, dismiss, submit, children, blocked }: {
  title: string; description: string; action: string; trigger: HTMLElement | null; dismiss: () => void;
  submit: (data: FormData) => Promise<void>; children?: ReactNode; blocked?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || blocked) return;
    setPending(true);
    setError("");
    try {
      await submit(new FormData(event.currentTarget));
      dismiss();
    } catch (cause) { setError(publicError(cause)); }
    finally { setPending(false); }
  }

  return <Dialog open onOpenChange={value => { if (!value && !pending) dismiss(); }}>
    <DialogContent showCloseButton={false} className="close-dialog max-h-[calc(100svh-2rem)] overflow-y-auto" onCloseAutoFocus={event => {
      event.preventDefault();
      const target = trigger?.isConnected && !trigger.matches(":disabled") ? trigger : document.querySelector<HTMLElement>("main h1");
      target?.focus();
    }}>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      <form className="grid gap-4" onSubmit={save}>
        {error && <Alert role="alert" variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {children}
        <DialogFooter className="flex-col sm:flex-row">
          <Button type="button" variant="outline" disabled={pending} onClick={dismiss}>Cancel</Button>
          <Button disabled={pending || blocked}>{pending ? "Saving…" : action}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

type FormProps = { trigger: HTMLElement | null; dismiss: () => void };
type PeriodInput = { month: string; source: string; selected?: string[] };
export function StartPeriodForm({ periods, save, ...dialog }: FormProps & {
  periods: Period[]; save: (value: PeriodInput) => Promise<void>;
}) {
  const [source, setSource] = useState("recurring");
  const [selected, setSelected] = useState<string[]>(recurring.map(item => item.key));
  return <ActionDialog {...dialog} title="Start close period" description="Choose a month and the checklist you’ll use."
    action="Start period" blocked={source === "recurring" && !selected.length}
    submit={data => save({ month: String(data.get("month")), source, selected: source === "recurring" ? selected : undefined })}>
    <div className="grid gap-2">
      <Label htmlFor="close-month">Close month</Label>
      <Input id="close-month" name="month" type="month" min="2000-01" max="2099-12" required
        defaultValue={new Date().toISOString().slice(0, 7)} />
    </div>
    <Pick label="Checklist source" id="checklist-source" value={source} onChange={setSource}
      items={[{ value: "recurring", label: "Recurring checklist" }, ...periods.map(period => ({ value: period.id, label: monthLabel(period.month) }))]} />
    {source === "recurring" ? <fieldset className="grid gap-1">
      <legend className="text-sm font-medium">Include tasks</legend>
      <Button type="button" variant="ghost" className="w-fit" onClick={() => setSelected(selected.length ? [] : recurring.map(item => item.key))}>
        {selected.length ? "Clear selection" : "Select all"}
      </Button>
      {recurring.map(item => <div key={item.key} className="flex min-h-10 items-center gap-3">
        <Checkbox id={item.key} checked={selected.includes(item.key)}
          onCheckedChange={checked => setSelected(current => checked ? [...current, item.key] : current.filter(key => key !== item.key))} />
        <Label htmlFor={item.key} className="min-w-0 leading-normal">{item.title}</Label>
      </div>)}
    </fieldset> : <p className="text-sm text-muted-foreground">Copies task details, assignments, and relative due dates. Work starts fresh with empty evidence, decisions, and blockers.</p>}
  </ActionDialog>;
}

export function TaskForm({ task, people, periodMonth, save, ...dialog }: FormProps & {
  task?: Task; people: Person[]; periodMonth: string;
  save: (value: { due: string; owner: string | null; reviewer: string | null; title: string; description: string; area: string }) => Promise<void>;
}) {
  const [owner, setOwner] = useState(task?.owner_id ?? "unassigned");
  const [reviewer, setReviewer] = useState(task?.reviewer_id ?? "unassigned");
  const [area, setArea] = useState<string>(task?.area ?? areas[0]);
  const personOptions = (role: Person["role"]) => [
    { value: "unassigned", label: "Unassigned" },
    ...people.filter(person => person.role === role).map(person => ({ value: person.uid, label: person.name })),
  ];
  return <ActionDialog {...dialog} title={task ? "Assign task" : "Add task"} action={task ? "Save assignment" : "Add task"}
    description={task ? "Set who will prepare and review this task, and when it’s due." : "Add an item to this period’s checklist."}
    submit={data => save({ due: String(data.get("due")), owner: owner === "unassigned" ? null : owner,
      reviewer: reviewer === "unassigned" ? null : reviewer, title: String(data.get("title") ?? ""),
      description: String(data.get("description") ?? ""), area })}>
    {!task && <>
      <div className="grid gap-2"><Label htmlFor="task-title">Task name</Label><Input name="title" id="task-title" maxLength={160} required /></div>
      <div className="grid gap-2"><Label htmlFor="task-description">Instructions</Label><Textarea name="description" id="task-description" maxLength={1500} /></div>
      <Pick label="Close area" id="task-area" items={areas.map(label => ({ value: label, label }))} value={area} onChange={setArea} />
    </>}
    <div className="grid gap-2"><Label htmlFor="task-due">Due date (UTC)</Label>
      <Input name="due" id="task-due" type="date" min="2000-01-01" max="2099-12-31" defaultValue={task?.due_on ?? periodMonth} required />
    </div>
    <Pick label="Preparer" id="task-preparer" items={personOptions("preparer")} value={owner} onChange={setOwner} />
    <Pick label="Reviewer" id="task-reviewer" items={personOptions("reviewer")} value={reviewer} onChange={setReviewer} />
  </ActionDialog>;
}

export function InviteForm({ save, ...dialog }: FormProps & {
  save: (value: { email: string; role: string }) => Promise<void>;
}) {
  const [role, setRole] = useState("preparer");
  return <ActionDialog {...dialog} title="Invite teammate" description="Send a link bound to this email address. It expires in seven days."
    action="Send invitation" submit={data => save({ email: String(data.get("email")), role })}>
    <div className="grid gap-2"><Label htmlFor="invite-email">Email</Label><Input id="invite-email" name="email" type="email" autoComplete="off" maxLength={254} required /></div>
    <Pick label="Role" id="invite-role" items={[{ value: "preparer", label: "Preparer" }, { value: "reviewer", label: "Reviewer" }]} value={role} onChange={setRole} />
  </ActionDialog>;
}
