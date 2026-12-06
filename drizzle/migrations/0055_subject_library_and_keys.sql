-- Scoped private files and atomic access key rotation.
alter table public.subject_lessons add column attachment_name text;
alter table public.subject_lessons add column attachment_path text;
alter table public.subject_lessons add constraint subject_lesson_pdf_attachment check (
  (attachment_name is null and attachment_path is null) or
  (material_kind='library' and length(attachment_name) between 1 and 200
   and attachment_path ~ ('^subjects/'||workspace_id::text||'/[0-9a-f-]{36}\.pdf$'))
);
create function public.rotate_subject_student_key(p_workspace uuid,p_actor uuid,p_student uuid,p_key_hash text,p_key_hint text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.subject_workspaces w join public.subject_teachers t on t.id=w.teacher_id
    where w.id=p_workspace and (t.enabled and t.auth_user_id=p_actor or exists(select 1 from public.user_roles where user_id=p_actor and role='teacher')) for share of w,t;
  if not found then raise exception 'Forbidden'; end if;
  perform 1 from public.students s join public.subject_enrollments e on e.student_id=s.id
    where s.id=p_student and s.subject_only and s.deleted_at is null and e.workspace_id=p_workspace and e.active
    for update of s,e;
  if not found then raise exception 'Student unavailable'; end if;
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' or p_key_hint is null or length(p_key_hint)<>4 then raise exception 'Invalid key'; end if;
  update public.student_access_keys set revoked_at=now() where student_id=p_student and revoked_at is null;
  update public.student_sessions set revoked_at=now() where student_id=p_student and revoked_at is null;
  insert into public.student_access_keys(student_id,key_hash,key_hint) values(p_student,p_key_hash,p_key_hint);
end;
$$;
revoke execute on function public.rotate_subject_student_key(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.rotate_subject_student_key(uuid,uuid,uuid,text,text) to service_role;
-- Recheck the exact key inside the login write transaction, after minting tokens.
-- A simultaneous key rotation must not let an old key establish a new session.
create function public.establish_subject_session(p_student uuid,p_key_hash text,p_session uuid,p_agent text,p_ip text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.students s where s.id=p_student and s.subject_only and s.status='active' and s.deleted_at is null for update;
  if not found then raise exception 'Student unavailable'; end if;
  perform 1 from public.student_access_keys where student_id=p_student and key_hash=p_key_hash and revoked_at is null for share;
  if not found then raise exception 'Access key revoked'; end if;
  perform 1 from public.subject_enrollments e join public.subject_workspaces w on w.id=e.workspace_id
    join public.subject_teachers t on t.id=w.teacher_id
    where e.student_id=p_student and e.active and t.enabled for share of e,t;
  if not found then raise exception 'Enrollment unavailable'; end if;
  insert into public.student_sessions(student_id,auth_session_id,user_agent,ip)
  values(p_student,p_session,p_agent,p_ip);
end;
$$;
revoke execute on function public.establish_subject_session(uuid,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.establish_subject_session(uuid,text,uuid,text,text) to service_role;
