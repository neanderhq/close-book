create table reminder_rotation (
  singleton boolean primary key default true check (singleton),
  workspace_id uuid
);
--> statement-breakpoint
insert into reminder_rotation default values;
