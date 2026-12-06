-- Protect published assessments and close revocation/archive races at the write boundary.
create function public.protect_subject_question() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active')
     or (not old.active and new.active) then
    raise exception 'Published subject questions are immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger subject_question_immutable before update on public.subject_questions
for each row execute function public.protect_subject_question();

create function public.validate_subject_attempt() returns trigger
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
    where id = new.question_id and workspace_id = new.workspace_id and active
    for share;
  if not found then
    raise exception 'Question is not active in this workspace' using errcode = '23514';
  end if;
  if new.reviewed_at is not null
     or (q_kind = 'source_written' and (new.score is not null or jsonb_typeof(new.submitted_answer) <> 'string'))
     or (q_kind = 'single' and (new.score is null or new.score not in (0,1) or jsonb_typeof(new.submitted_answer) <> 'number'))
     or (q_kind = 'chronology' and (new.score is null or new.score not in (0,1) or jsonb_typeof(new.submitted_answer) <> 'array')) then
    raise exception 'Invalid subject attempt state' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger subject_attempt_integrity before insert or update on public.subject_attempts
for each row execute function public.validate_subject_attempt();

revoke execute on function public.protect_subject_question() from public, anon, authenticated;
revoke execute on function public.validate_subject_attempt() from public, anon, authenticated;
grant execute on function public.protect_subject_question() to service_role;
grant execute on function public.validate_subject_attempt() to service_role;
