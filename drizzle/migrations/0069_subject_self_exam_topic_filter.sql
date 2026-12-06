-- Match the selected canonical topic name, not unrelated topics containing the same substring.
create or replace function public.generate_subject_self_exam(p_workspace uuid,p_student uuid,p_actor uuid,p_exam uuid,p_count integer,p_duration integer,p_strand text,p_topic text,p_kinds text[],p_history text) returns uuid
language plpgsql security definer set search_path='' as $$
declare chosen uuid[]; existing public.subject_exams; attempt public.subject_exam_attempts; pending public.subject_exam_attempts;
begin
 if p_student is null or not public.subject_communication_actor(p_workspace,p_actor,p_student) then raise exception 'Forbidden'; end if;
 if p_count is null or p_count not between 1 and 60 or p_duration is null or p_duration not between 1 and 180
 or p_strand not in ('','english','az_history','world_history') or length(p_topic)>150
 or cardinality(p_kinds) not between 1 and 4 or not p_kinds <@ array['single','multi_select','chronology','source_written']::text[]
 or p_history not in ('all','unanswered','incorrect') then raise exception 'Invalid exam filters';end if;
 -- Serialize generation per learner; a retry of the same request resumes the same attempt.
 perform 1 from public.subject_enrollments where workspace_id=p_workspace and student_id=p_student and active for update;
 if not found then raise exception 'Enrollment inactive';end if;
 select * into existing from public.subject_exams where id=p_exam;
 if found then
  if existing.workspace_id<>p_workspace or existing.self_student_id is distinct from p_student then raise exception 'Exam unavailable';end if;
  attempt:=public.subject_exam_start(p_workspace,p_exam,p_student);return attempt.id;
 end if;
 for pending in select a.* from public.subject_exam_attempts a join public.subject_exams e on e.id=a.exam_id and e.workspace_id=a.workspace_id
 where a.workspace_id=p_workspace and a.student_id=p_student and e.self_student_id=p_student and a.submitted_at is null
 loop
  if pending.deadline_at>clock_timestamp() then raise exception 'Finish or resume the existing personal exam first'; end if;
  perform public.subject_exam_finish(p_workspace,pending.id,p_student,true);
 end loop;
 -- Only the student's own accessible practice bank; never sample teacher-protected questions.
 select array_agg(id order by ordering) into chosen from (
  select q.id,random() as ordering from public.subject_questions q
  where q.workspace_id=p_workspace and q.active and not q.exam_only and q.kind=any(p_kinds)
  and (p_strand='' or q.strand=p_strand)
  and (p_topic='' or lower(btrim(q.topic))=lower(btrim(p_topic)))
  and (p_history='all' or p_history='unanswered' and not exists(
    select 1 from public.subject_attempts a where a.workspace_id=p_workspace and a.student_id=p_student and a.question_id=q.id
  ) and not exists(
    select 1 from public.subject_exam_attempts a join public.subject_exams e on e.id=a.exam_id and e.workspace_id=a.workspace_id
    where a.workspace_id=p_workspace and a.student_id=p_student and e.self_student_id=p_student and a.answers ? q.id::text
  ) or p_history='incorrect' and (
    select score from (
     select a.score,a.created_at as at from public.subject_attempts a where a.workspace_id=p_workspace and a.student_id=p_student and a.question_id=q.id and a.score is not null
     union all
     select (a.grades->>q.id::text)::numeric,a.submitted_at from public.subject_exam_attempts a join public.subject_exams e on e.id=a.exam_id and e.workspace_id=a.workspace_id
     where a.workspace_id=p_workspace and a.student_id=p_student and e.self_student_id=p_student and a.submitted_at is not null and jsonb_typeof(a.grades->q.id::text)='number' and a.answers ? q.id::text
    ) history order by at desc limit 1
  )<1)
  order by ordering limit p_count
 ) sampled;
 if coalesce(cardinality(chosen),0)<>p_count then raise exception 'Only % matching practice questions available; reduce the question count or change filters',coalesce(cardinality(chosen),0);end if;
 insert into public.subject_exams(id,workspace_id,title,mode,duration_minutes,question_ids,self_student_id)
 values(p_exam,p_workspace,'Personal practice exam','custom',p_duration,chosen,p_student);
 attempt:=public.subject_exam_start(p_workspace,p_exam,p_student);
 return attempt.id;
end;
$$;
