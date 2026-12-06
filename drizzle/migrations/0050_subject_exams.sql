-- Separate protected exam bank; old questions remain practice questions.
alter table public.subject_questions add column exam_only boolean not null default false;
alter table public.subject_questions drop constraint subject_questions_kind_check;
alter table public.subject_questions add constraint subject_questions_kind_check
  check (kind in ('single','chronology','multi_select','source_written'));

create table public.subject_exams (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.subject_workspaces(id),
  title text not null check (length(btrim(title)) between 1 and 150),
  mode text not null check (mode in ('dim_2027','custom')),
  duration_minutes integer not null check (duration_minutes between 1 and 180),
  question_ids uuid[] not null check (cardinality(question_ids) between 1 and 60),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create table public.subject_exam_attempts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  exam_id uuid not null,
  student_id uuid not null,
  started_at timestamptz not null default now(),
  deadline_at timestamptz not null,
  submitted_at timestamptz,
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  grades jsonb not null default '{}'::jsonb check (jsonb_typeof(grades) = 'object'),
  feedback jsonb not null default '{}'::jsonb check (jsonb_typeof(feedback) = 'object'),
  foreign key (workspace_id, exam_id) references public.subject_exams(workspace_id, id),
  foreign key (workspace_id, student_id) references public.subject_enrollments(workspace_id, student_id),
  unique (exam_id, student_id),
  check (deadline_at > started_at)
);
create index subject_exams_workspace_idx on public.subject_exams(workspace_id, created_at desc);
create index subject_exam_attempts_workspace_idx on public.subject_exam_attempts(workspace_id, started_at desc);
alter table public.subject_exams enable row level security;
alter table public.subject_exam_attempts enable row level security;
revoke all on public.subject_exams, public.subject_exam_attempts from public, anon, authenticated;
grant select on public.subject_exams, public.subject_exam_attempts to service_role;
grant insert, update on public.subject_exams to service_role;
-- Attempts can only be modified by the RPCs below.
create function public.subject_exam_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  n integer;
  closed_count integer;
  coded_count integer;
  written_count integer;
  source_count integer;
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active')
       or (not old.active and new.active) then
      raise exception 'Published exams are immutable' using errcode = '23514';
    end if;
    return new;
  end if;
  select count(*), count(*) filter (where kind = 'single'),
    count(*) filter (where kind in ('chronology','multi_select')),
    count(*) filter (where kind = 'source_written'),
    count(distinct source_text) filter (where kind = 'source_written')
  into n, closed_count, coded_count, written_count, source_count
  from public.subject_questions
  where workspace_id = new.workspace_id and id = any(new.question_ids) and active and exam_only;
  if n <> cardinality(new.question_ids) then
    raise exception 'Exam questions must be unique, active, protected and in the same workspace' using errcode = '23514';
  end if;
  if new.mode = 'dim_2027' and (n <> 30 or closed_count <> 22 or coded_count <> 5 or written_count <> 3 or source_count <> 1) then
    raise exception 'DIM model requires 22 closed, 5 coded and 3 written questions sharing a source' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger subject_exam_guard before insert or update on public.subject_exams
for each row execute function public.subject_exam_guard();

create function public.subject_exam_check_member(p_workspace uuid, p_student uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.subject_enrollments e join public.students s on s.id=e.student_id
  where e.workspace_id=p_workspace and e.student_id=p_student and e.active
    and s.status='active' and s.deleted_at is null for share of e,s;
  if not found then raise exception 'Enrollment is not active'; end if;
end;
$$;

create function public.subject_exam_start(p_workspace uuid, p_exam uuid, p_student uuid)
returns public.subject_exam_attempts
language plpgsql security definer set search_path = '' as $$
declare
  ex public.subject_exams;
  a public.subject_exam_attempts;
begin
  perform public.subject_exam_check_member(p_workspace,p_student);
  select * into ex from public.subject_exams where id=p_exam and workspace_id=p_workspace and active for share;
  if not found then raise exception 'Exam is unavailable'; end if;
  insert into public.subject_exam_attempts(workspace_id,exam_id,student_id,started_at,deadline_at)
    values(p_workspace,p_exam,p_student,now(),now()+make_interval(mins=>ex.duration_minutes))
    on conflict(exam_id,student_id) do nothing;
  select * into a from public.subject_exam_attempts where exam_id=p_exam and student_id=p_student;
  return a;
end;
$$;

-- Validate the JSON answer before accepting a save. Written work can be edited until deadline.
create function public.subject_exam_valid_answer(p_kind text, p_options jsonb, p_answer jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare v integer; n integer; distinct_n integer; option_count integer;
begin
  if p_answer is null or p_answer = 'null'::jsonb then return false; end if;
  if p_kind = 'source_written' then
    return jsonb_typeof(p_answer)='string' and length(btrim(p_answer #>> '{}')) between 1 and 5000;
  end if;
  option_count := jsonb_array_length(p_options);
  if p_kind='single' then
    if jsonb_typeof(p_answer)<>'number' or (p_answer #>> '{}') !~ '^[0-9]$' then return false; end if;
    return (p_answer #>> '{}')::integer < option_count;
  end if;
  if jsonb_typeof(p_answer)<>'array' then return false; end if;
  n := jsonb_array_length(p_answer);
  if n < 2 or n > option_count or (p_kind='chronology' and n<>option_count) then return false; end if;
  if exists(select 1 from jsonb_array_elements(p_answer) x where jsonb_typeof(x)<>'number' or (x #>> '{}') !~ '^[0-9]$') then return false; end if;
  select count(distinct x) into distinct_n from jsonb_array_elements(p_answer) x;
  if distinct_n<>n then return false; end if;
  for v in select (x #>> '{}')::integer from jsonb_array_elements(p_answer) x loop
    if v>=option_count then return false; end if;
  end loop;
  return true;
end;
$$;

create function public.subject_exam_save(p_workspace uuid,p_attempt uuid,p_student uuid,p_question uuid,p_answer jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.subject_exam_attempts;
  ex public.subject_exams;
  q public.subject_questions;
begin
  perform public.subject_exam_check_member(p_workspace,p_student);
  select * into a from public.subject_exam_attempts where id=p_attempt and workspace_id=p_workspace and student_id=p_student for update;
  if not found or a.submitted_at is not null or clock_timestamp()>=a.deadline_at then raise exception 'Exam has ended'; end if;
  select * into ex from public.subject_exams where id=a.exam_id;
  if not p_question=any(ex.question_ids) then raise exception 'Invalid exam question'; end if;
  select * into q from public.subject_questions where id=p_question and workspace_id=p_workspace;
  if not found or not public.subject_exam_valid_answer(q.kind,q.options,p_answer) then raise exception 'Invalid answer'; end if;
  update public.subject_exam_attempts set answers=jsonb_set(answers,array[p_question::text],p_answer,true) where id=a.id;
end;
$$;

create function public.subject_exam_finish(p_workspace uuid,p_attempt uuid,p_student uuid,p_only_expired boolean default false)
returns public.subject_exam_attempts language plpgsql security definer set search_path = '' as $$
declare
  a public.subject_exam_attempts;
  ex public.subject_exams;
  q public.subject_questions;
  answer jsonb;
  score jsonb;
  result jsonb := '{}'::jsonb;
begin
  perform public.subject_exam_check_member(p_workspace,p_student);
  select * into a from public.subject_exam_attempts where id=p_attempt and workspace_id=p_workspace and student_id=p_student for update;
  if not found then raise exception 'Attempt unavailable'; end if;
  if a.submitted_at is not null or (p_only_expired and clock_timestamp()<a.deadline_at) then return a; end if;
  select * into ex from public.subject_exams where id=a.exam_id;
  for q in select * from public.subject_questions where workspace_id=p_workspace and id=any(ex.question_ids) loop
    answer := a.answers -> q.id::text;
    if answer is null then score := '0'::jsonb;
    elsif q.kind='source_written' then score := 'null'::jsonb;
    elsif q.kind='multi_select' then
      score := to_jsonb(case when answer @> q.answer_key and q.answer_key @> answer then 1 else 0 end);
    else score := to_jsonb(case when answer=q.answer_key then 1 else 0 end);
    end if;
    result := jsonb_set(result,array[q.id::text],score,true);
  end loop;
  update public.subject_exam_attempts set submitted_at=clock_timestamp(), grades=result where id=a.id returning * into a;
  return a;
end;
$$;

create function public.subject_exam_review(p_workspace uuid,p_attempt uuid,p_question uuid,p_score numeric,p_feedback text)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.subject_exam_attempts;
begin
  if p_score is null or p_score not in(0,0.5,1) or p_feedback is null or length(btrim(p_feedback)) not between 1 and 5000 then raise exception 'Invalid review'; end if;
  select * into a from public.subject_exam_attempts where id=p_attempt and workspace_id=p_workspace for update;
  if not found or a.submitted_at is null or (a.grades -> p_question::text) is distinct from 'null'::jsonb then raise exception 'No pending response'; end if;
  update public.subject_exam_attempts set grades=jsonb_set(grades,array[p_question::text],to_jsonb(p_score)),
    feedback=jsonb_set(feedback,array[p_question::text],to_jsonb(p_feedback),true) where id=a.id;
end;
$$;

revoke execute on function public.subject_exam_guard() from public,anon,authenticated;
revoke execute on function public.subject_exam_check_member(uuid,uuid) from public,anon,authenticated;
revoke execute on function public.subject_exam_valid_answer(text,jsonb,jsonb) from public,anon,authenticated;
revoke execute on function public.subject_exam_start(uuid,uuid,uuid) from public,anon,authenticated;
revoke execute on function public.subject_exam_save(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
revoke execute on function public.subject_exam_finish(uuid,uuid,uuid,boolean) from public,anon,authenticated;
revoke execute on function public.subject_exam_review(uuid,uuid,uuid,numeric,text) from public,anon,authenticated;
grant execute on function public.subject_exam_start(uuid,uuid,uuid) to service_role;
grant execute on function public.subject_exam_save(uuid,uuid,uuid,uuid,jsonb) to service_role;
grant execute on function public.subject_exam_finish(uuid,uuid,uuid,boolean) to service_role;
grant execute on function public.subject_exam_review(uuid,uuid,uuid,numeric,text) to service_role;
