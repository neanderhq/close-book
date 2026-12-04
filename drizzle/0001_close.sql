create table periods (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id),
  month date not null check (extract(day from month)=1),
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  closed_by text references members(uid),
  unique (workspace_id, month),
  unique (workspace_id, id),
  check ((closed_at is null) = (closed_by is null))
);
--> statement-breakpoint
create table tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  period_id uuid not null,
  title text not null,
  description text not null default '',
  area text not null,
  position integer not null,
  due_on date not null,
  owner_id text,
  reviewer_id text,
  status text not null default 'open' check (status in ('open','review','changes','signed_off')),
  blocker text,
  signed_by text references members(uid),
  signed_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  foreign key (workspace_id, period_id) references periods(workspace_id,id),
  foreign key (workspace_id, owner_id) references members(workspace_id,uid),
  foreign key (workspace_id, reviewer_id) references members(workspace_id,uid),
  check (owner_id is null or reviewer_id is null or owner_id<>reviewer_id),
  check ((status='signed_off') = (signed_at is not null and signed_by is not null))
);
--> statement-breakpoint
create index tasks_period_position on tasks(period_id, position);
--> statement-breakpoint
create index tasks_due on tasks(due_on) where status <> 'signed_off';
--> statement-breakpoint
create table evidence (
  id uuid primary key,
  task_id uuid not null references tasks(id),
  name text not null,
  size integer not null check (size between 1 and 5242880),
  uploaded_by text not null references members(uid),
  uploaded_at timestamptz not null default clock_timestamp()
);
--> statement-breakpoint
create index evidence_task on evidence(task_id, uploaded_at);
--> statement-breakpoint
create table activity (
  id bigint generated always as identity primary key,
  period_id uuid not null references periods(id),
  task_id uuid references tasks(id),
  actor_id text references members(uid),
  actor_name text not null,
  action text not null,
  detail text,
  happened_at timestamptz not null default clock_timestamp()
);
--> statement-breakpoint
create index activity_period on activity(period_id,id desc);
--> statement-breakpoint
create index activity_task on activity(task_id,id desc);
--> statement-breakpoint
create table invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id),
  email text not null,
  role text not null check (role in ('preparer','reviewer')),
  token_hash bytea not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  superseded_at timestamptz,
  delivery text not null default 'sending' check (delivery in ('sending','accepted','uncertain'))
);
--> statement-breakpoint
create index invites_workspace on invites(workspace_id,email);
--> statement-breakpoint
create table reminders (
  task_id uuid not null references tasks(id),
  due_on date not null,
  stage text not null check (stage in ('prepare','review')),
  recipient_id text not null references members(uid),
  delivery text not null check (delivery in ('sending','accepted','uncertain')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (task_id,due_on,stage,recipient_id)
);
