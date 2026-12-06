-- Private teacher/student correspondence, targeted announcements and immutable activity history.
create table public.subject_threads(
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null,
 student_id uuid not null, title text not null check(length(btrim(title)) between 1 and 200),
 status text not null default 'open' check(status in ('open','closed')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,id), foreign key(workspace_id,student_id) references public.subject_enrollments(workspace_id,student_id)
);
create table public.subject_messages(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null,thread_id uuid not null,
 author_role text not null check(author_role in ('student','teacher')),
 body text not null check(length(btrim(body)) between 1 and 8000),created_at timestamptz not null default now(),
 foreign key(workspace_id,thread_id) references public.subject_threads(workspace_id,id)
);
create index subject_threads_workspace_idx on public.subject_threads(workspace_id,updated_at desc,id);
create index subject_messages_thread_idx on public.subject_messages(workspace_id,thread_id,created_at,id);
create table public.subject_notifications(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null references public.subject_workspaces(id),
 student_id uuid,group_id uuid,title text not null check(length(btrim(title)) between 1 and 200),
 body text not null check(length(btrim(body)) between 1 and 8000),created_at timestamptz not null default now(),
 archived_at timestamptz,unique(workspace_id,id),
 check(student_id is null or group_id is null),
 foreign key(workspace_id,student_id) references public.subject_enrollments(workspace_id,student_id),
 foreign key(workspace_id,group_id) references public.subject_groups(workspace_id,id)
);
create table public.subject_notification_reads(
 workspace_id uuid not null,notification_id uuid not null,student_id uuid not null,read_at timestamptz not null default now(),
 primary key(notification_id,student_id),
 foreign key(workspace_id,notification_id) references public.subject_notifications(workspace_id,id),
 foreign key(workspace_id,student_id) references public.subject_enrollments(workspace_id,student_id)
);
create index subject_notifications_workspace_idx on public.subject_notifications(workspace_id,created_at desc,id);
create function public.subject_notification_visible(p_workspace uuid,p_notification uuid,p_student uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.subject_notifications n join public.subject_enrollments e on e.workspace_id=n.workspace_id
 join public.students s on s.id=e.student_id join public.subject_workspaces w on w.id=e.workspace_id join public.subject_teachers t on t.id=w.teacher_id
 where n.workspace_id=p_workspace and n.id=p_notification and n.archived_at is null and e.student_id=p_student and e.active
 and s.subject_only and s.status='active' and s.deleted_at is null and t.enabled
 and ((n.student_id is null and n.group_id is null) or n.student_id=p_student or exists(
  select 1 from public.subject_group_members m join public.subject_groups g on g.id=m.group_id and g.workspace_id=m.workspace_id
  where m.workspace_id=p_workspace and m.group_id=n.group_id and m.student_id=p_student and g.archived_at is null)));
$$;
create function public.subject_communication_actor(p_workspace uuid,p_actor uuid,p_student uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.subject_workspaces w join public.subject_teachers t on t.id=w.teacher_id
 where w.id=p_workspace and (p_student is null and (t.enabled and t.auth_user_id=p_actor or exists(select 1 from public.user_roles where user_id=p_actor and role='teacher'))
 or p_student is not null and t.enabled and exists(select 1 from public.subject_enrollments e join public.students s on s.id=e.student_id
 where e.workspace_id=w.id and e.student_id=p_student and e.active and s.auth_user_id=p_actor and s.subject_only and s.status='active' and s.deleted_at is null)));
$$;
create function public.subject_send_message(p_workspace uuid,p_actor uuid,p_student uuid,p_thread uuid,p_title text,p_body text) returns uuid
language plpgsql security definer set search_path='' as $$
declare thread uuid; owner_student uuid; state text;
begin
 if not public.subject_communication_actor(p_workspace,p_actor,p_student) then raise exception 'Forbidden';end if;
 if p_thread is null then
  if p_student is null then raise exception 'Only a student may open a question';end if;
  insert into public.subject_threads(workspace_id,student_id,title) values(p_workspace,p_student,p_title) returning id into thread;
 else
  select id,student_id,status into thread,owner_student,state from public.subject_threads where id=p_thread and workspace_id=p_workspace for update;
  if not found or state<>'open' or (p_student is not null and owner_student<>p_student) then raise exception 'Thread unavailable';end if;
 end if;
 insert into public.subject_messages(workspace_id,thread_id,author_role,body) values(p_workspace,thread,case when p_student is null then 'teacher' else 'student' end,p_body);
 update public.subject_threads set updated_at=now() where id=thread;
 return thread;
end;
$$;
create function public.subject_notification_page(p_workspace uuid,p_student uuid,p_offset integer,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if p_offset<0 or p_limit not between 1 and 100 then raise exception 'Invalid page';end if;
 with visible as (
 select n.id,n.title,n.body,n.student_id,n.group_id,n.created_at,n.archived_at,
 exists(select 1 from public.subject_notification_reads r where r.notification_id=n.id and r.student_id=p_student) as read
 from public.subject_notifications n where n.workspace_id=p_workspace and (p_student is null or public.subject_notification_visible(p_workspace,n.id,p_student))
 ), page as(select * from visible order by created_at desc,id offset p_offset limit p_limit)
 select jsonb_build_object('total',(select count(*) from visible),'unread',(select count(*) from visible where not read and p_student is not null),
 'rows',coalesce((select jsonb_agg(to_jsonb(page) order by created_at desc,id) from page),'[]'::jsonb)) into result;
 return result;
end;
$$;
create table public.subject_audit(
 id bigint generated always as identity primary key,workspace_id uuid not null references public.subject_workspaces(id),
 entity_type text not null,entity_id text not null,action text not null,created_at timestamptz not null default now()
);
create index subject_audit_workspace_idx on public.subject_audit(workspace_id,created_at desc,id desc);
-- No answer keys, credentials, messages or document content in audit records.
create function public.subject_record_change() returns trigger language plpgsql security definer set search_path='' as $$
declare row_data jsonb; workspace uuid; entity text;
begin
 if tg_op='DELETE' then row_data:=to_jsonb(old);else row_data:=to_jsonb(new);end if;
 workspace:=(row_data->>'workspace_id')::uuid;
 entity:=coalesce(row_data->>'id',row_data->>'student_id',row_data->>'catalog_id','-');
 insert into public.subject_audit(workspace_id,entity_type,entity_id,action) values(workspace,tg_table_name,entity,lower(tg_op));
 if tg_op='DELETE' then return old;end if;return new;
end;
$$;
do $audit$
declare tbl text;
begin
 foreach tbl in array array['subject_questions','subject_lessons','subject_enrollments','subject_exams','subject_exam_attempts','subject_attempts','subject_media','subject_topics','subject_groups','subject_group_members','subject_catalogs','subject_catalog_items','subject_catalog_groups','subject_catalog_students','subject_notifications','subject_threads'] loop
 execute format('create trigger subject_audit_change after insert or update or delete on public.%I for each row execute function public.subject_record_change()',tbl);
 end loop;
end $audit$;
do $security$
declare tbl text;
begin
 foreach tbl in array array['subject_threads','subject_messages','subject_notifications','subject_notification_reads','subject_audit'] loop
 execute format('alter table public.%I enable row level security',tbl);
 execute format('revoke all on public.%I from public,anon,authenticated',tbl);
 end loop;
end $security$;
grant select,update on public.subject_threads to service_role;
grant select on public.subject_messages,public.subject_audit to service_role;
grant select,insert,update on public.subject_notifications to service_role;
grant select,insert on public.subject_notification_reads to service_role;
revoke execute on function public.subject_record_change(),public.subject_notification_visible(uuid,uuid,uuid),public.subject_communication_actor(uuid,uuid,uuid),public.subject_send_message(uuid,uuid,uuid,uuid,text,text),public.subject_notification_page(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.subject_notification_visible(uuid,uuid,uuid),public.subject_send_message(uuid,uuid,uuid,uuid,text,text),public.subject_notification_page(uuid,uuid,integer,integer) to service_role;
