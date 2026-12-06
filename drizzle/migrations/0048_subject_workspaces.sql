-- New subject workspaces are deliberately outside the legacy global teacher role.
create table public.subject_teachers (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,40}$'),
  display_name text not null check (length(display_name) between 1 and 100),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.subject_workspaces (
  id uuid primary key default gen_random_uuid(),
  subject text not null check (subject ~ '^[a-z][a-z0-9_-]{1,39}$'),
  title text not null check (length(title) between 1 and 100),
  teacher_id uuid not null references public.subject_teachers(id),
  curriculum_year integer not null check (curriculum_year between 2020 and 2100),
  created_at timestamptz not null default now()
);
create table public.subject_enrollments (
  workspace_id uuid not null references public.subject_workspaces(id),
  student_id uuid not null references public.students(id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (workspace_id, student_id)
);
create index subject_enrollments_student_idx on public.subject_enrollments(student_id, active);
create table public.subject_questions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.subject_workspaces(id),
  strand text not null,
  topic text not null check (length(topic) between 1 and 150),
  kind text not null check (kind in ('single','chronology','source_written')),
  prompt text not null check (length(prompt) between 1 and 5000),
  source_text text not null default '',
  source_reference text not null default '',
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  answer_key jsonb not null,
  explanation text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create index subject_questions_workspace_idx on public.subject_questions(workspace_id, active, created_at desc);
create table public.subject_attempts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  question_id uuid not null,
  student_id uuid not null,
  submitted_answer jsonb not null,
  score numeric(3,2) check (score between 0 and 1),
  feedback text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  foreign key (workspace_id, question_id) references public.subject_questions(workspace_id, id),
  foreign key (workspace_id, student_id) references public.subject_enrollments(workspace_id, student_id)
);
create index subject_attempts_workspace_idx on public.subject_attempts(workspace_id, created_at desc);
create index subject_attempts_student_idx on public.subject_attempts(student_id, workspace_id, created_at desc);

-- No direct authenticated access: all reads and writes go through scoped server functions.
alter table public.subject_teachers enable row level security;
alter table public.subject_workspaces enable row level security;
alter table public.subject_enrollments enable row level security;
alter table public.subject_questions enable row level security;
alter table public.subject_attempts enable row level security;
revoke all on public.subject_teachers, public.subject_workspaces, public.subject_enrollments, public.subject_questions, public.subject_attempts from public, anon, authenticated;
grant select, insert, update on public.subject_teachers, public.subject_workspaces, public.subject_enrollments, public.subject_questions, public.subject_attempts to service_role;
