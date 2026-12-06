-- Full-workspace analytics and exam status, without relying on capped UI samples.
create function public.subject_analytics(p_workspace uuid,p_student uuid,p_group uuid,p_days integer,p_offset integer,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare answer jsonb;
begin
 if p_days not between 1 and 3650 or p_offset<0 or p_limit not between 1 and 100 then raise exception 'Invalid report parameters'; end if;
 with learners as (
 select e.student_id,s.username,s.first_name,s.last_name,e.active
 from public.subject_enrollments e join public.students s on s.id=e.student_id
 where e.workspace_id=p_workspace and s.subject_only and s.deleted_at is null
 and (p_student is null or e.student_id=p_student)
 and (p_group is null or exists(select 1 from public.subject_group_members m join public.subject_groups g on g.id=m.group_id and g.workspace_id=m.workspace_id where m.workspace_id=p_workspace and m.group_id=p_group and m.student_id=e.student_id and g.archived_at is null))
 ), attempts as (
 select a.* from public.subject_attempts a join learners l on l.student_id=a.student_id
 where a.workspace_id=p_workspace and a.created_at>=now()-make_interval(days=>p_days)
 ), latest as (
 select distinct on(student_id,question_id) student_id,question_id,score from attempts
 where score is not null order by student_id,question_id,created_at desc,id desc
 ), practice as (
 select a.student_id,count(*) as responses,count(*) filter(where a.score is null) as pending
 from attempts a group by a.student_id
 ), mastery as (
 select student_id,count(*) as graded_questions,avg(score) as mastery from latest group by student_id
 ), ex as (
 select a.student_id,count(*) filter(where a.submitted_at is not null) as submitted_exams,
 count(*) filter(where a.submitted_at is null and a.deadline_at>now()) as running_exams
 from public.subject_exam_attempts a join learners l on l.student_id=a.student_id
 where a.workspace_id=p_workspace and a.started_at>=now()-make_interval(days=>p_days) group by a.student_id
 ), completion as (
 select c.student_id,count(*) as completed_lessons from public.subject_lesson_completion c join learners l on l.student_id=c.student_id
 where c.workspace_id=p_workspace and c.completed_at>=now()-make_interval(days=>p_days) group by c.student_id
 ), report as (
 select l.student_id,l.username,l.first_name,l.last_name,l.active,coalesce(p.responses,0) as responses,coalesce(p.pending,0) as pending,
 coalesce(m.graded_questions,0) as graded_questions,m.mastery,coalesce(ex.submitted_exams,0) as submitted_exams,
 coalesce(ex.running_exams,0) as running_exams,coalesce(c.completed_lessons,0) as completed_lessons
 from learners l left join practice p using(student_id) left join mastery m using(student_id) left join ex using(student_id) left join completion c using(student_id)
 ), page as (select * from report order by username,student_id offset p_offset limit p_limit),
 daily as (select date_trunc('day',created_at at time zone 'UTC')::date as day,count(*) as responses,avg(score) as mean_score from attempts group by 1 order by 1)
 select jsonb_build_object('total',(select count(*) from report),'active_students',(select count(*) from report where active),
 'responses',(select count(*) from attempts),'pending',(select count(*) from attempts where score is null),'mastery',(select avg(score) from latest),
 'graded_questions',(select count(*) from latest),'completed_lessons',(select coalesce(sum(completed_lessons),0) from report),
 'submitted_exams',(select coalesce(sum(submitted_exams),0) from report),'rows',coalesce((select jsonb_agg(to_jsonb(page) order by username,student_id) from page),'[]'::jsonb),
 'daily',coalesce((select jsonb_agg(to_jsonb(daily) order by day) from daily),'[]'::jsonb)) into answer;
 return answer;
end;
$$;
create function public.subject_monitor_page(p_workspace uuid,p_status text,p_offset integer,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare answer jsonb;
begin
 if p_status not in ('all','running','submitted','overdue','review') or p_offset<0 or p_limit not between 1 and 100 then raise exception 'Invalid monitor parameters';end if;
 with sessions as (
 select a.id,a.student_id,a.exam_id,e.title,s.username,s.first_name,s.last_name,a.started_at,a.deadline_at,a.submitted_at,
 cardinality(e.question_ids) as question_count,(select count(*) from jsonb_object_keys(a.answers)) as answered,
 (select count(*) from jsonb_each(a.grades) v where v.value='null'::jsonb) as pending,
 (select coalesce(sum((v.value#>>'{}')::numeric),0) from jsonb_each(a.grades) v where jsonb_typeof(v.value)='number') as score,
 case when a.submitted_at is null and a.deadline_at<=now() then 'overdue' when a.submitted_at is null then 'running'
 when exists(select 1 from jsonb_each(a.grades) v where v.value='null'::jsonb) then 'review' else 'submitted' end as status
 from public.subject_exam_attempts a join public.subject_exams e on e.id=a.exam_id and e.workspace_id=a.workspace_id
 join public.students s on s.id=a.student_id where a.workspace_id=p_workspace
 ), filtered as(select * from sessions where p_status='all' or status=p_status),
 page as(select * from filtered order by started_at desc,id offset p_offset limit p_limit)
 select jsonb_build_object('total',(select count(*) from filtered),'running',(select count(*) from sessions where status='running'),
 'overdue',(select count(*) from sessions where status='overdue'),'review',(select count(*) from sessions where status='review'),
 'submitted',(select count(*) from sessions where status='submitted'),'server_time',now(),
 'rows',coalesce((select jsonb_agg(to_jsonb(page) order by started_at desc,id) from page),'[]'::jsonb)) into answer;
 return answer;
end;
$$;
-- Archive restore creates a fresh immutable content record, preserving all historical attempts.
create table public.subject_restore_records(
 workspace_id uuid not null references public.subject_workspaces(id),entity_type text not null check(entity_type in ('question','lesson','exam')),
 original_id uuid not null,restored_id uuid not null,created_at timestamptz not null default now(),
 primary key(workspace_id,entity_type,original_id)
);
alter table public.subject_restore_records enable row level security;
revoke all on public.subject_restore_records from public,anon,authenticated;
grant select on public.subject_restore_records to service_role;
create function public.subject_restore_content(p_workspace uuid,p_actor uuid,p_kind text,p_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare restored uuid; q public.subject_questions; l public.subject_lessons; e public.subject_exams;
begin
 perform 1 from public.subject_workspaces w join public.subject_teachers t on t.id=w.teacher_id
 where w.id=p_workspace and (t.enabled and t.auth_user_id=p_actor or exists(select 1 from public.user_roles where user_id=p_actor and role='teacher')) for update of w;
 if not found then raise exception 'Forbidden';end if;
 select restored_id into restored from public.subject_restore_records where workspace_id=p_workspace and entity_type=p_kind and original_id=p_id;
 if found then return restored;end if;
 if p_kind='question' then
 select * into q from public.subject_questions where workspace_id=p_workspace and id=p_id and not active;
 if not found then raise exception 'Archived question unavailable';end if;
 insert into public.subject_questions(workspace_id,strand,topic,topic_id,kind,prompt,source_text,source_reference,options,answer_key,explanation,exam_only,media_id)
 values(p_workspace,q.strand,q.topic,q.topic_id,q.kind,q.prompt,q.source_text,q.source_reference,q.options,q.answer_key,q.explanation,q.exam_only,q.media_id) returning id into restored;
 elsif p_kind='lesson' then
 select * into l from public.subject_lessons where workspace_id=p_workspace and id=p_id and not active;
 if not found then raise exception 'Archived lesson unavailable';end if;
 insert into public.subject_lessons(workspace_id,strand,topic,topic_id,title,body,reference,timeline,position,material_kind,attachment_name,attachment_path)
 values(p_workspace,l.strand,l.topic,l.topic_id,l.title,l.body,l.reference,l.timeline,l.position,l.material_kind,l.attachment_name,l.attachment_path) returning id into restored;
 elsif p_kind='exam' then
 select * into e from public.subject_exams where workspace_id=p_workspace and id=p_id and not active;
 if not found then raise exception 'Archived exam unavailable';end if;
 insert into public.subject_exams(workspace_id,title,mode,duration_minutes,question_ids) values(p_workspace,e.title,e.mode,e.duration_minutes,e.question_ids) returning id into restored;
 else raise exception 'Invalid restore type';end if;
 insert into public.subject_restore_records(workspace_id,entity_type,original_id,restored_id) values(p_workspace,p_kind,p_id,restored);
 return restored;
end;
$$;
create function public.subject_trash_page(p_workspace uuid,p_kind text,p_offset integer,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare answer jsonb;
begin
 if p_offset<0 or p_limit not between 1 and 100 or p_kind not in ('all','question','lesson','exam','media','topic','group','catalog','notification') then raise exception 'Invalid trash parameters';end if;
 with records as (
 select id,'question'::text as kind,prompt as title,created_at as date from public.subject_questions where workspace_id=p_workspace and not active
 union all select id,'lesson',title,created_at from public.subject_lessons where workspace_id=p_workspace and not active
 union all select id,'exam',title,created_at from public.subject_exams where workspace_id=p_workspace and not active
 union all select id,'media',title,archived_at from public.subject_media where workspace_id=p_workspace and archived_at is not null and status='ready'
 union all select id,'topic',name,archived_at from public.subject_topics where workspace_id=p_workspace and archived_at is not null
 union all select id,'group',name,archived_at from public.subject_groups where workspace_id=p_workspace and archived_at is not null
 union all select id,'catalog',title,archived_at from public.subject_catalogs where workspace_id=p_workspace and archived_at is not null
 union all select id,'notification',title,archived_at from public.subject_notifications where workspace_id=p_workspace and archived_at is not null
 ), filtered as(select r.*,s.restored_id from records r left join public.subject_restore_records s on s.workspace_id=p_workspace and s.entity_type=r.kind and s.original_id=r.id where p_kind='all' or r.kind=p_kind),
 page as(select * from filtered order by date desc,id offset p_offset limit p_limit)
 select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce((select jsonb_agg(to_jsonb(page) order by date desc,id) from page),'[]'::jsonb)) into answer;
 return answer;
end;
$$;
create function public.subject_record_workspace_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.subject_audit(workspace_id,entity_type,entity_id,action) values(new.id,'subject_workspaces',new.id::text,'update');
 return new;
end;
$$;
create trigger subject_workspace_audit after update on public.subject_workspaces for each row execute function public.subject_record_workspace_change();
revoke execute on function public.subject_record_workspace_change(),public.subject_analytics(uuid,uuid,uuid,integer,integer,integer),public.subject_monitor_page(uuid,text,integer,integer),public.subject_restore_content(uuid,uuid,text,uuid),public.subject_trash_page(uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.subject_analytics(uuid,uuid,uuid,integer,integer,integer),public.subject_monitor_page(uuid,text,integer,integer),public.subject_restore_content(uuid,uuid,text,uuid),public.subject_trash_page(uuid,text,integer,integer) to service_role;
