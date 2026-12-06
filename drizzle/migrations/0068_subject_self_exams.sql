-- Personal exams use the existing immutable timed exam engine, with a private owner.
alter table public.subject_exams add column self_student_id uuid;
alter table public.subject_exams add constraint subject_self_exam_enrollment_fk foreign key(workspace_id,self_student_id) references public.subject_enrollments(workspace_id,student_id);
create index subject_self_exams_student_idx on public.subject_exams(workspace_id,self_student_id,created_at desc) where self_student_id is not null;
create or replace function public.subject_exam_guard() returns trigger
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
  where workspace_id = new.workspace_id and id = any(new.question_ids) and active and exam_only=(new.self_student_id is null);
  if new.self_student_id is not null and new.mode<>'custom' then raise exception 'Self exams use the custom model' using errcode='23514'; end if;
  if n <> cardinality(new.question_ids) then
    raise exception 'Exam questions must be unique, active, in the correct bank and in the same workspace' using errcode = '23514';
  end if;
  if new.mode = 'dim_2027' and (n <> 30 or closed_count <> 22 or coded_count <> 5 or written_count <> 3 or source_count <> 1) then
    raise exception 'DIM model requires 22 closed, 5 coded and 3 written questions sharing a source' using errcode = '23514';
  end if;
  return new;
end;
$$;
create or replace function public.subject_exam_start(p_workspace uuid, p_exam uuid, p_student uuid)
returns public.subject_exam_attempts
language plpgsql security definer set search_path = '' as $$
declare
  ex public.subject_exams;
  a public.subject_exam_attempts;
begin
  perform public.subject_exam_check_member(p_workspace,p_student);
  select * into ex from public.subject_exams where id=p_exam and workspace_id=p_workspace and active and (self_student_id is null or self_student_id=p_student) for share;
  if not found then raise exception 'Exam is unavailable'; end if;
  insert into public.subject_exam_attempts(workspace_id,exam_id,student_id,started_at,deadline_at)
    values(p_workspace,p_exam,p_student,now(),now()+make_interval(mins=>ex.duration_minutes))
    on conflict(exam_id,student_id) do nothing;
  select * into a from public.subject_exam_attempts where exam_id=p_exam and student_id=p_student;
  return a;
end;
$$;


create function public.generate_subject_self_exam(p_workspace uuid,p_student uuid,p_actor uuid,p_exam uuid,p_count integer,p_duration integer,p_strand text,p_topic text,p_kinds text[],p_history text) returns uuid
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
  and (p_topic='' or position(lower(p_topic) in lower(q.topic))>0)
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
revoke all on function public.generate_subject_self_exam(uuid,uuid,uuid,uuid,integer,integer,text,text,text[],text) from public,anon,authenticated;
grant execute on function public.generate_subject_self_exam(uuid,uuid,uuid,uuid,integer,integer,text,text,text[],text) to service_role;
create or replace function public.subject_backup_snapshot(p_workspace uuid,p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare answer jsonb; tbl text; rows jsonb; w public.subject_workspaces; total integer:=0;
begin
 if not public.subject_communication_actor(p_workspace,p_actor,null) then raise exception 'Forbidden';end if;
 select * into w from public.subject_workspaces where id=p_workspace;
 if not found then raise exception 'Workspace unavailable';end if;
 answer:=jsonb_build_object('workspace_id',w.id,'subject',w.subject,'tables','{}'::jsonb);
 foreach tbl in array array['subject_topics','subject_media','subject_questions','subject_lessons','subject_exams','subject_groups','subject_catalogs','subject_catalog_items'] loop
 execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x.id),''[]''::jsonb) from (select * from public.%I where workspace_id=$1 %s order by id limit 10001)x',tbl,case when tbl='subject_media' then 'and status=''ready''' when tbl='subject_exams' then 'and self_student_id is null' else '' end) into rows using p_workspace;
 total:=total+jsonb_array_length(rows);
 if total>10000 then raise exception 'Content snapshot exceeds 10000 records';end if;
 answer:=jsonb_set(answer,array['tables',tbl],rows,true);
 end loop;
 return answer;
end;
$$;
create or replace function public.subject_backup_restore(p_workspace uuid,p_actor uuid,p_snapshot jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare tbl text; r jsonb; rows jsonb; w public.subject_workspaces; count_rows integer; inserted integer:=0;
 original_workspace uuid; new_topics uuid[]:='{}'; new_media uuid[]:='{}'; new_questions uuid[]:='{}'; new_lessons uuid[]:='{}'; new_exams uuid[]:='{}';
 existing_workspace uuid; current_id uuid; changed integer; total integer:=0;
begin
 select * into w from public.subject_workspaces where id=p_workspace for update;
 if not found or not public.subject_communication_actor(p_workspace,p_actor,null) then raise exception 'Forbidden';end if;
 original_workspace:=(p_snapshot->>'workspace_id')::uuid;
 if original_workspace is distinct from p_workspace or p_snapshot->>'subject' is distinct from w.subject or jsonb_typeof(p_snapshot->'tables')<>'object' then raise exception 'Backup belongs to a different workspace';end if;
 foreach tbl in array array['subject_topics','subject_media','subject_questions','subject_lessons','subject_exams','subject_groups','subject_catalogs','subject_catalog_items'] loop
 rows:=p_snapshot->'tables'->tbl;
 if rows is null or jsonb_typeof(rows)<>'array' then raise exception 'Invalid backup table';end if;
 total:=total+jsonb_array_length(rows);if total>10000 then raise exception 'Backup too large';end if;
 if exists(select 1 from jsonb_array_elements(rows) x where (x->>'workspace_id')::uuid is distinct from p_workspace or x->>'id' is null) then raise exception 'Foreign backup row';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'tables'->'subject_exams') x where x->>'self_student_id' is not null) then raise exception 'Learner exam sessions are not content backups'; end if;
 -- Topic hierarchy is inserted root-first, even when timestamps are equal.
 rows:=p_snapshot->'tables'->'subject_topics';
 count_rows:=0;
 for r in with recursive nodes as(select value as node_data from jsonb_array_elements(rows)), tree as(
 select node_data,0 depth from nodes where node_data->>'parent_id' is null
 union all select n.node_data,t.depth+1 from nodes n join tree t on n.node_data->>'parent_id'=t.node_data->>'id' where t.depth<100
 ) select node_data from tree order by depth,node_data->>'id'
 loop
 count_rows:=count_rows+1;current_id:=(r->>'id')::uuid;
 select workspace_id into existing_workspace from public.subject_topics where id=current_id;
 if found then if existing_workspace<>p_workspace then raise exception 'Foreign topic identifier';end if;continue;end if;
 insert into public.subject_topics select (jsonb_populate_record(null::public.subject_topics,r||jsonb_build_object('archived_at',null))).*;
 new_topics:=array_append(new_topics,current_id);inserted:=inserted+1;
 end loop;
 if count_rows<>jsonb_array_length(rows) then raise exception 'Invalid topic hierarchy';end if;
 foreach tbl in array array['subject_media','subject_questions','subject_lessons','subject_exams','subject_groups','subject_catalogs','subject_catalog_items'] loop
 for r in select value from jsonb_array_elements(p_snapshot->'tables'->tbl) loop
 current_id:=(r->>'id')::uuid;existing_workspace:=null;
 execute format('select workspace_id from public.%I where id=$1',tbl) into existing_workspace using current_id;
 if existing_workspace is not null then if existing_workspace<>p_workspace then raise exception 'Foreign content identifier';end if;continue;end if;
 if tbl='subject_media' then
 if r->>'status'<>'ready' then raise exception 'Invalid media state';end if;
 r:=r||jsonb_build_object('archived_at',null);new_media:=array_append(new_media,current_id);
 elsif tbl='subject_questions' then r:=r||jsonb_build_object('active',true);new_questions:=array_append(new_questions,current_id);
 elsif tbl='subject_lessons' then r:=r||jsonb_build_object('active',true);new_lessons:=array_append(new_lessons,current_id);
 elsif tbl='subject_exams' then r:=r||jsonb_build_object('active',true);new_exams:=array_append(new_exams,current_id);
 end if;
 execute format('insert into public.%I select (jsonb_populate_record(null::public.%I,$1)).*',tbl,tbl) using r;
 get diagnostics changed=row_count;inserted:=inserted+changed;
 end loop;
 end loop;
 -- Only newly inserted rows may be archived. Existing rows are never overwritten.
 update public.subject_exams t set active=false from jsonb_array_elements(p_snapshot->'tables'->'subject_exams') as entry(value) where t.id=any(new_exams) and t.id=(entry.value->>'id')::uuid and (entry.value->>'active')::boolean=false;
 update public.subject_questions t set active=false from jsonb_array_elements(p_snapshot->'tables'->'subject_questions') as entry(value) where t.id=any(new_questions) and t.id=(entry.value->>'id')::uuid and (entry.value->>'active')::boolean=false;
 update public.subject_lessons t set active=false from jsonb_array_elements(p_snapshot->'tables'->'subject_lessons') as entry(value) where t.id=any(new_lessons) and t.id=(entry.value->>'id')::uuid and (entry.value->>'active')::boolean=false;
 update public.subject_media t set archived_at=(entry.value->>'archived_at')::timestamptz from jsonb_array_elements(p_snapshot->'tables'->'subject_media') as entry(value) where t.id=any(new_media) and t.id=(entry.value->>'id')::uuid and entry.value->>'archived_at' is not null;
 update public.subject_topics t set archived_at=(entry.value->>'archived_at')::timestamptz from jsonb_array_elements(p_snapshot->'tables'->'subject_topics') as entry(value) where t.id=any(new_topics) and t.id=(entry.value->>'id')::uuid and entry.value->>'archived_at' is not null;
 return jsonb_build_object('inserted',inserted,'existing',total-inserted);
end;
$$;
