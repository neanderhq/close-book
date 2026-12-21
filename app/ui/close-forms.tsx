"use client";

import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalendarDays, LoaderCircle } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { areas, monthLabel, recurring, type AssignmentPerson, type Period, type Task } from "@/lib/close";
import { publicError } from "./identity";

type Choice = { value: string; label: string };
export function Pick({ id, label, items, value, onChange, wrapLabels }: {
  id: string; label: string; items: Choice[]; value: string; onChange: (value: string) => void; wrapLabels?: boolean;
}) {
  return <div className="grid min-w-0 gap-2">
    <Label id={id + "-label"} htmlFor={id}>{label}</Label>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-labelledby={id + "-label"} className={wrapLabels
        ? "w-full min-w-0 min-h-9 whitespace-normal text-left wrap-anywhere data-[size=default]:h-auto *:data-[slot=select-value]:block *:data-[slot=select-value]:line-clamp-none"
        : "w-full"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position={wrapLabels ? "popper" : "item-aligned"}
        className={wrapLabels ? "w-(--radix-select-trigger-width) max-w-(--radix-select-content-available-width)" : undefined}>
        {items.map(item => <SelectItem key={item.value} value={item.value}
          className={wrapLabels ? "whitespace-normal wrap-anywhere" : undefined}>{item.label}</SelectItem>)}
      </SelectContent>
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
          <Button disabled={pending || blocked}>{pending ? <><LoaderCircle className="motion-safe:animate-spin"/>Saving…</> : action}</Button>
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
  const [query, setQuery] = useState("");
  const matches = recurring.filter(item => item.title.toLowerCase().includes(query.trim().toLowerCase()));
  const keys: string[] = matches.map(item => item.key);
  const count = keys.filter(key => selected.includes(key)).length;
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
      <legend className="sr-only">Include tasks</legend>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-sm font-medium">Include tasks ({selected.length})</span>
        <div className="flex">
          <Button size="sm" type="button" variant="ghost" disabled={count === keys.length} onClick={() => setSelected(Array.from(new Set([...selected, ...keys])))}>{query.trim() ? "Select matches" : "Select all"}</Button>
          <Button size="sm" type="button" variant="ghost" disabled={!count} onClick={() => setSelected(selected.filter(key => !keys.includes(key)))}>{query.trim() ? "Clear matches" : "Clear selection"}</Button>
        </div>
      </div>
      {recurring.length > 6 && <Input type="search" aria-label="Search tasks" placeholder="Search tasks…" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}/>}
      <div className="mt-1 max-h-[min(16rem,35dvh)] overflow-y-auto rounded-lg border px-4 py-1">
      {!matches.length && <p role="status" className="py-3 text-sm text-muted-foreground">No matching tasks.</p>}
      {matches.map(item => <div key={item.key} className="flex min-h-11 items-center gap-4">
        <Checkbox id={item.key} checked={selected.includes(item.key)}
          onCheckedChange={checked => setSelected(current => checked ? [...current, item.key] : current.filter(key => key !== item.key))} />
        <Label htmlFor={item.key} className="min-w-0 leading-normal">{item.title}</Label>
      </div>)}
      </div>
    </fieldset> : <p className="text-sm text-muted-foreground">Copies task details, assignments, and relative due dates. Work starts fresh with empty evidence, decisions, and blockers.</p>}
  </ActionDialog>;
}

function DueDatePicker({ initial }: { initial: string }) {
  const [open, setOpen] = useState(false);
  const [due, setDue] = useState(initial);
  const selected = new Date(due + "T00:00:00Z");
  return <div className="grid gap-2">
    <Label htmlFor="task-due">Due date (UTC)</Label>
    <input type="hidden" name="due" value={due} />
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" id="task-due" className="w-full justify-between px-3 font-normal">
          {selected.toLocaleDateString("en-GB", { timeZone: "UTC", dateStyle: "medium" })}
          <CalendarDays aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={10} aria-label="Choose due date"
        className="w-auto max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-0">
        <Calendar mode="single" required autoFocus timeZone="UTC" captionLayout="dropdown"
          startMonth={new Date("2000-01-01T00:00:00Z")} endMonth={new Date("2099-12-01T00:00:00Z")}
          disabled={{ before: new Date("2000-01-01T00:00:00Z"), after: new Date("2099-12-31T00:00:00Z") }}
          defaultMonth={selected} selected={selected}
          onSelect={date => { setDue(date.toISOString().slice(0, 10)); setOpen(false); }}
          className="close-calendar" />
      </PopoverContent>
    </Popover>
  </div>;
}

export function TaskForm({ task, people, periodMonth, save, ...dialog }: FormProps & {
  task?: Task; people: AssignmentPerson[]; periodMonth: string;
  save: (value: { due: string; owner: string | null; reviewer: string | null; title: string; description: string; area: string }) => Promise<void>;
}) {
  const [owner, setOwner] = useState(task?.owner_id ?? "unassigned");
  const [reviewer, setReviewer] = useState(task?.reviewer_id ?? "unassigned");
  const [area, setArea] = useState<string>(task?.area ?? areas[0]);
  const personOptions = (role: AssignmentPerson["role"]) => [
    { value: "unassigned", label: "Unassigned" },
    ...people.filter(person => person.role === role).map(person => ({
      value: person.uid, label: `${person.name} (${person.email})`,
    })),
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
    <DueDatePicker initial={task?.due_on ?? periodMonth} />
    <Pick label="Preparer" id="task-preparer" items={personOptions("preparer")} value={owner} onChange={setOwner} wrapLabels />
    <Pick label="Reviewer" id="task-reviewer" items={personOptions("reviewer")} value={reviewer} onChange={setReviewer} wrapLabels />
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
