-- Keep protected exam questions inaccessible to ordinary practice at the database boundary.
create or replace function public.validate_subject_attempt() returns trigger
language plpgsql set search_path = '' as $$
declare q_kind text;
begin
  if tg_op = 'UPDATE' then
    if old.score is not null or new.score is null or new.reviewed_at is null
       or nullif(btrim(new.feedback), '') is null
       or (to_jsonb(new) - array['score','feedback','reviewed_at']) is distinct from (to_jsonb(old) - array['score','feedback','reviewed_at']) then
      raise exception 'Only pending subject attempts may be graded once' using errcode = '23514';
    end if;
    return new;
  end if;

  perform 1 from public.subject_enrollments
    where workspace_id = new.workspace_id and student_id = new.student_id and active
    for share;
  if not found then
    raise exception 'Enrollment is not active' using errcode = '23514';
  end if;
  perform 1 from public.students
    where id = new.student_id and status = 'active' and deleted_at is null
    for share;
  if not found then
    raise exception 'Student is not active' using errcode = '23514';
  end if;
  select kind into q_kind from public.subject_questions
    where id = new.question_id and workspace_id = new.workspace_id and active and not exam_only
    for share;
  if not found then
    raise exception 'Question is not active in this workspace' using errcode = '23514';
  end if;
  if new.reviewed_at is not null
     or (q_kind = 'source_written' and (new.score is not null or jsonb_typeof(new.submitted_answer) <> 'string'))
     or (q_kind = 'single' and (new.score is null or new.score not in (0,1) or jsonb_typeof(new.submitted_answer) <> 'number'))
     or (q_kind in ('chronology','multi_select') and (new.score is null or new.score not in (0,1) or jsonb_typeof(new.submitted_answer) <> 'array')) then
    raise exception 'Invalid subject attempt state' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.subject_exam_finish(p_workspace uuid,p_attempt uuid,p_student uuid,p_only_expired boolean default false)
returns public.subject_exam_attempts language plpgsql security definer set search_path = '' as $$
declare
  a public.subject_exam_attempts;
  ex public.subject_exams;
  q public.subject_questions;
  answer jsonb;
  score jsonb;
  result jsonb := '{}'::jsonb;
begin
  if not p_only_expired then perform public.subject_exam_check_member(p_workspace,p_student); end if;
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


-- Overdue attempts become reviewable even if a student does not reopen the exam.
create function public.subject_exam_finalize_overdue(p_workspace uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare a public.subject_exam_attempts; n integer := 0;
begin
  for a in select * from public.subject_exam_attempts
    where workspace_id=p_workspace and submitted_at is null and deadline_at<=clock_timestamp()
    order by deadline_at limit 200 for update skip locked
  loop
    perform public.subject_exam_finish(p_workspace,a.id,a.student_id,true);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.subject_exam_finalize_overdue(uuid) from public,anon,authenticated;
grant execute on function public.subject_exam_finalize_overdue(uuid) to service_role;
