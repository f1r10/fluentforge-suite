-- Preserve legacy access for existing students; newly provisioned subject accounts
-- have no global student role and are excluded from legacy learning endpoints.
alter table public.students add column subject_only boolean not null default false;

create function public.current_subject_student_id() returns uuid
language sql stable security definer set search_path='' as $$
  select s.id from public.students s
  join public.student_sessions ss on ss.student_id=s.id
  where s.auth_user_id=auth.uid() and s.status='active' and s.deleted_at is null
    and ss.revoked_at is null
    and ss.auth_session_id=nullif(auth.jwt()->>'session_id','')::uuid
  limit 1
$$;
revoke execute on function public.current_subject_student_id() from public,anon;
grant execute on function public.current_subject_student_id() to authenticated,service_role;

create or replace function public.current_student_id() returns uuid
language sql stable security definer set search_path='' as $$
  select s.id from public.students s
  where s.id=public.current_subject_student_id() and not s.subject_only
$$;

-- Authentication-provider user creation is compensated by the caller if this
-- transaction fails. Profile, key and enrollment are atomic within PostgreSQL.
create function public.create_subject_student(
  p_workspace uuid,p_actor uuid,p_auth_user uuid,p_first text,p_last text,p_username text,p_key_hash text,p_key_hint text
) returns uuid language plpgsql security definer set search_path='' as $$
declare student uuid;
begin
  perform 1 from public.subject_workspaces w
    join public.subject_teachers t on t.id=w.teacher_id
    where w.id=p_workspace and (
      exists(select 1 from public.user_roles where user_id=p_actor and role='teacher')
      or (t.auth_user_id=p_actor and t.enabled)
    ) for share of w,t;
  if not found then raise exception 'Forbidden'; end if;
  if p_username is null or p_username !~ '^[a-z0-9._-]{3,40}$'
    or p_first is null or length(btrim(p_first)) not between 1 and 80
    or p_last is null or length(btrim(p_last)) not between 1 and 80
    or p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$'
    or p_key_hint is null or length(p_key_hint)<>4
    or p_auth_user is null then raise exception 'Invalid student data'; end if;
  if exists(select 1 from public.user_roles where user_id=p_auth_user)
    or exists(select 1 from public.subject_teachers where auth_user_id=p_auth_user)
    or exists(select 1 from public.admin_users where auth_user_id=p_auth_user) then
    raise exception 'Authentication identity already has another role';
  end if;
  insert into public.students(auth_user_id,first_name,last_name,username,subject_only,interface_language)
  values(p_auth_user,btrim(p_first),btrim(p_last),p_username,true,'az') returning id into student;
  insert into public.student_access_keys(student_id,key_hash,key_hint)
  values(student,p_key_hash,p_key_hint);
  insert into public.subject_enrollments(workspace_id,student_id)
  values(p_workspace,student);
  return student;
end;
$$;
revoke execute on function public.create_subject_student(uuid,uuid,uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.create_subject_student(uuid,uuid,uuid,text,text,text,text,text) to service_role;
