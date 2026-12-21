export const areas = ["Cash", "Revenue", "Expenses", "Reporting"] as const;
export const statusLabels = {
  open: "To prepare", review: "In review", changes: "Changes requested", signed_off: "Signed off",
} as const;
export type Status = keyof typeof statusLabels;

export const recurring = [
  { key: "cash-balance", area: "Cash", title: "Confirm operating cash balances", description: "Compare the month-end cash balance to the account statement and attach the support for review.", offset: 2 },
  { key: "cash-clearing", area: "Cash", title: "Review outstanding cash items", description: "Summarize unresolved cash items and record any blocker the controller should know about.", offset: 3 },
  { key: "revenue-cutoff", area: "Revenue", title: "Review revenue cut-off", description: "Collect the close support for revenue recorded around month-end.", offset: 3 },
  { key: "receivables", area: "Revenue", title: "Review receivables aging", description: "Document material changes and provide the aging report for sign-off.", offset: 4 },
  { key: "expenses", area: "Expenses", title: "Confirm expense completeness", description: "Check for missing expense reports and collect the supporting schedule.", offset: 4 },
  { key: "accruals", area: "Expenses", title: "Review accrual support", description: "Collect the source support for the month's outstanding expenses.", offset: 5 },
  { key: "variance", area: "Reporting", title: "Document material variances", description: "Record explanations for significant changes from the prior month.", offset: 6 },
  { key: "reporting", area: "Reporting", title: "Review the close package", description: "Confirm the final reports and review notes are ready for the controller.", offset: 7 },
] as const;

export type Person = { uid: string; name: string; role: "controller" | "preparer" | "reviewer" };
export type AssignmentPerson = Person & { email: string };
export type Period = {
  id: string; month: string; closed_at: string | null; total: number; signed: number; blocked: number; review: number;
};
export type Task = {
  id: string; period_id: string; title: string; description: string; area: string; due_on: string; status: Status;
  blocker: string | null; owner_id: string | null; owner: string | null; reviewer_id: string | null;
  reviewer: string | null; signed_at: string | null; signed_by: string | null; updated_at: string;
  submission_id: string | null;
};
export type Event = { id: string; actor_name: string; action: string; detail: string | null; happened_at: string; task_id: string | null };
export type Evidence = { id: string; name: string; size: number; uploaded_at: string };
export type TaskDetail = Task & { month: string; closed_at: string | null; events: Event[]; files: Evidence[] };
export type PeriodDetail = Period & { tasks: Task[]; events: Event[] };

export function monthLabel(date: string) {
  return new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(date));
}

export function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(date));
}
