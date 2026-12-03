create table workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  reminders boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
--> statement-breakpoint
create table members (
  uid text primary key,
  workspace_id uuid not null references workspaces(id),
  email text not null,
  name text not null,
  role text not null check (role in ('controller','preparer','reviewer')),
  unique (workspace_id, email),
  unique (workspace_id, uid)
);
--> statement-breakpoint
create table mail_rate_limits (
  rate_key text primary key,
  requested_at timestamptz not null default now(),
  attempts integer not null default 1
);
