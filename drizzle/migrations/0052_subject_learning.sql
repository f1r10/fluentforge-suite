-- Teacher-authored history study materials, ordered timelines and student completion.
create table public.subject_lessons (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.subject_workspaces(id),
  strand text not null check (strand in ('az_history','world_history')),
  topic text not null check (length(btrim(topic)) between 1 and 150),
  title text not null check (length(btrim(title)) between 1 and 150),
  body text not null check (length(btrim(body)) between 1 and 20000),
  reference text not null default '' check (length(reference)<=1000),
  timeline jsonb not null default '[]'::jsonb check (jsonb_typeof(timeline)='array' and jsonb_array_length(timeline)<=100),
  position integer not null default 0 check (position between 0 and 100000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (workspace_id,id)
);
create table public.subject_lesson_completion (
  workspace_id uuid not null,
  lesson_id uuid not null,
  student_id uuid not null,
  completed_at timestamptz not null default now(),
  primary key (lesson_id,student_id),
  foreign key (workspace_id,lesson_id) references public.subject_lessons(workspace_id,id),
  foreign key (workspace_id,student_id) references public.subject_enrollments(workspace_id,student_id)
);
create index subject_lessons_workspace_idx on public.subject_lessons(workspace_id,active,position,created_at);
create index subject_completion_workspace_idx on public.subject_lesson_completion(workspace_id,student_id);
alter table public.subject_lessons enable row level security;
alter table public.subject_lesson_completion enable row level security;
revoke all on public.subject_lessons,public.subject_lesson_completion from public,anon,authenticated;
grant select,insert,update on public.subject_lessons to service_role;
grant select on public.subject_lesson_completion to service_role;

create function public.subject_lesson_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if (to_jsonb(new)-'active') is distinct from (to_jsonb(old)-'active') or (not old.active and new.active) then
    raise exception 'Published lessons are immutable' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger subject_lesson_guard before update on public.subject_lessons for each row execute function public.subject_lesson_guard();

create function public.complete_subject_lesson(p_workspace uuid,p_lesson uuid,p_student uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.subject_exam_check_member(p_workspace,p_student);
  perform 1 from public.subject_lessons where id=p_lesson and workspace_id=p_workspace and active for share;
  if not found then raise exception 'Lesson unavailable'; end if;
  insert into public.subject_lesson_completion(workspace_id,lesson_id,student_id)
  values(p_workspace,p_lesson,p_student) on conflict(lesson_id,student_id) do nothing;
end;
$$;

-- Mastery uses the most recent *graded* practice response per student/question.
-- Pending manual reviews are not counted as failures and repeated easy answers cannot inflate coverage.
create function public.subject_topic_progress(p_workspace uuid,p_student uuid default null)
returns table(strand text,topic text,question_count bigint,graded_count bigint,mean_score numeric,student_count bigint)
language sql stable security definer set search_path='' as $$
  with learners as (
    select e.student_id from public.subject_enrollments e
    join public.students s on s.id=e.student_id
    where e.workspace_id=p_workspace and e.active and s.status='active' and s.deleted_at is null
      and (p_student is null or e.student_id=p_student)
  ), pool as (
    select q.id,q.strand,q.topic from public.subject_questions q
    where q.workspace_id=p_workspace and q.active and not q.exam_only
  ), latest as (
    select distinct on (a.student_id,a.question_id) a.student_id,a.question_id,a.score
    from public.subject_attempts a join learners l on l.student_id=a.student_id
    join pool q on q.id=a.question_id
    where a.workspace_id=p_workspace and a.score is not null
    order by a.student_id,a.question_id,a.created_at desc,a.id desc
  )
  select q.strand,q.topic,count(distinct q.id),count(g.score),avg(g.score),count(distinct g.student_id)
  from pool q left join latest g on g.question_id=q.id
  group by q.strand,q.topic order by q.strand,q.topic;
$$;
revoke execute on function public.subject_lesson_guard() from public,anon,authenticated;
revoke execute on function public.complete_subject_lesson(uuid,uuid,uuid) from public,anon,authenticated;
revoke execute on function public.subject_topic_progress(uuid,uuid) from public,anon,authenticated;
grant execute on function public.complete_subject_lesson(uuid,uuid,uuid) to service_role;
grant execute on function public.subject_topic_progress(uuid,uuid) to service_role;
