"use client";

import { type MouseEvent, type ReactNode } from "react";
import { ArrowRight, CheckCircle2, Clock3, FileDown, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { dateLabel, statusLabels, type Event, type PeriodDetail, type Task } from "@/lib/close";

export function TaskStatus({ task }: { task: Task }) {
  const status = task.blocker ? "Blocked" : statusLabels[task.status];
  const Icon = task.blocker ? TriangleAlert : task.status === "signed_off" ? CheckCircle2 : Clock3;
  return <Badge variant={task.blocker ? "destructive" : task.status === "open" ? "outline" : "secondary"}>
    <Icon aria-hidden="true" />{status}
  </Badge>;
}

export function Stats({ period }: { period: PeriodDetail }) {
  const progress = period.total ? Math.round(period.signed * 100 / period.total) : 0;
  const values = [
    ["Signed off", `${period.signed} / ${period.total}`],
    ["In review", period.review],
    ["Blocked", period.blocked],
  ];
  return <section aria-labelledby="progress-label" className="grid gap-4 rounded-xl border bg-card p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="progress-label" className="text-base font-semibold tracking-tight">Close progress</h2>
      <span className="text-sm font-medium tabular-nums">{progress}% complete</span>
    </div>
    <progress className="close-progress h-2 w-full" max={100} value={progress} aria-labelledby="progress-label" />
    <dl className="grid grid-cols-3 gap-2">
      {values.map(([label, value]) => <div key={label} className="grid gap-1">
        <dt className="text-xs text-muted-foreground break-words">{label}</dt><dd className="text-lg font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
  </section>;
}

export function TaskRows({ tasks, open, empty }: { tasks: Task[]; open: (id: string, click: MouseEvent<HTMLButtonElement>) => void; empty: string }) {
  const groups = Map.groupBy(tasks, task => task.area);
  if (!tasks.length) return <p className="rounded-xl border p-4 text-sm text-muted-foreground sm:p-6">{empty}</p>;
  return <div className="grid gap-4">
    {[...groups.entries()].map(([area, items]) => <section key={area} className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <header className="flex items-center gap-2 border-b bg-muted/60 px-4 py-2.5">
        <h3 className="text-sm font-semibold">{area}</h3><span className="text-xs tabular-nums">{items.length}</span>
      </header>
      <ul className="divide-y">{items.map(task => <li key={task.id} className="grid min-w-0 gap-2 p-3 lg:grid-cols-[minmax(0,1.8fr)_minmax(8rem,1fr)_minmax(7rem,0.65fr)_9.5rem] lg:items-center">
        <Button variant="ghost" className="h-auto min-h-11 min-w-0 justify-start gap-2 whitespace-normal text-left sm:min-h-9"
          onClick={click => open(task.id, click)}>
          <span className="min-w-0 break-words">{task.title}</span>
          <ArrowRight className="ml-auto size-4 shrink-0 lg:hidden" aria-hidden="true" />
        </Button>
        <dl className="grid min-w-0 gap-1 px-3 text-xs sm:grid-cols-2 lg:block lg:px-0">
          <div className="min-w-0 break-words"><dt className="inline text-muted-foreground">Preparer </dt><dd className="inline font-medium">{task.owner ?? "Unassigned"}</dd></div>
          <div className="min-w-0 break-words"><dt className="inline text-muted-foreground">Reviewer </dt><dd className="inline font-medium">{task.reviewer ?? "Unassigned"}</dd></div>
        </dl>
        <div className="px-3 text-xs text-muted-foreground lg:px-0"><span>Due </span><time dateTime={task.due_on}>{dateLabel(task.due_on)}</time></div>
        <div className="px-3 lg:justify-self-end lg:px-0"><TaskStatus task={task} /></div>
      </li>)}</ul>
    </section>)}
  </div>;
}

export function Activity({ events, empty = "No activity yet.", taskNames }: {
  events: Event[]; empty?: string; taskNames?: ReadonlyMap<string, string>;
}) {
  if (!events.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return <ol className="grid gap-3">
    {events.map(item => <li key={item.id} className="grid gap-1 border-l-2 pl-3">
      <div className="flex flex-wrap gap-x-2 gap-y-1 text-sm">
        <strong className="font-medium">{item.action}</strong><span className="break-words text-muted-foreground">{item.actor_name}</span>
      </div>
      {item.task_id && taskNames?.has(item.task_id) && <p className="break-words text-sm font-medium">{taskNames.get(item.task_id)}</p>}
      {item.detail && <p className="whitespace-pre-wrap break-words text-sm">{item.detail}</p>}
      <time className="text-xs text-muted-foreground" dateTime={item.happened_at}>
        {new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.happened_at))}
      </time>
    </li>)}
  </ol>;
}

export function SettingsSection({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <section className="min-w-0 rounded-xl border bg-card">
    <div className="grid gap-1 p-4 sm:p-6">
      <h2 className="text-base font-semibold">{title}</h2>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
    <Separator />
    <div className="grid gap-3 p-4 sm:p-6">{children}</div>
  </section>;
}

export function EvidenceLink({ name, size, onClick, disabled }: { name: string; size: number; onClick: () => void; disabled?: boolean }) {
  return <Button className="h-auto min-h-11 min-w-0 justify-start gap-2 whitespace-normal text-left sm:min-h-9" type="button" variant="outline"
    onClick={onClick} disabled={disabled}>
    <FileDown aria-hidden="true" /><span className="min-w-0 break-words">{name}</span>
    <span className="ml-auto shrink-0 text-xs text-muted-foreground">{Math.max(1, Math.ceil(size / 1024))} KB</span>
  </Button>;
}
