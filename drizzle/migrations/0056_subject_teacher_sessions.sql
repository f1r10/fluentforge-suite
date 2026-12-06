-- Auth provider refresh tokens alone do not guarantee immediate access-token
-- revocation. Scoped teachers must additionally hold a registered session.
alter table public.subject_teachers add column credential_epoch integer not null default 1 check(credential_epoch>0);
create table public.subject_teacher_sessions(
  teacher_id uuid not null references public.subject_teachers(id),
  auth_session_id uuid not null unique,
  credential_epoch integer not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key(teacher_id,auth_session_id)
);
alter table public.subject_teacher_sessions enable row level security;
revoke all on public.subject_teacher_sessions from public,anon,authenticated;
grant select,update on public.subject_teacher_sessions to service_role;
create function public.register_subject_teacher_session(p_teacher uuid,p_epoch integer,p_session uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.subject_teachers where id=p_teacher and enabled and credential_epoch=p_epoch for share;
  if not found then raise exception 'Teacher session unavailable'; end if;
  insert into public.subject_teacher_sessions(teacher_id,auth_session_id,credential_epoch)
  values(p_teacher,p_session,p_epoch);
end;
$$;
create function public.revoke_subject_teacher_sessions() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if (old.enabled and not new.enabled) or old.credential_epoch<>new.credential_epoch then
    update public.subject_teacher_sessions set revoked_at=now() where teacher_id=new.id and revoked_at is null;
    update public.student_sessions ss set revoked_at=now()
      where ss.revoked_at is null and exists(
        select 1 from public.subject_workspaces w join public.subject_enrollments e on e.workspace_id=w.id
        join public.students s on s.id=e.student_id
        where w.teacher_id=new.id and s.subject_only and s.id=ss.student_id
      );
  end if;
  return new;
end;
$$;
create trigger subject_teacher_revoke_sessions after update of enabled,credential_epoch on public.subject_teachers
for each row execute function public.revoke_subject_teacher_sessions();
create function public.revoke_subject_enrollment_sessions() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.active and not new.active and exists(select 1 from public.students where id=new.student_id and subject_only) then
    update public.student_sessions set revoked_at=now() where student_id=new.student_id and revoked_at is null;
  end if;
  return new;
end;
$$;
create trigger subject_enrollment_revoke_sessions after update of active on public.subject_enrollments
for each row execute function public.revoke_subject_enrollment_sessions();

create function public.begin_subject_teacher_reset(p_actor uuid,p_teacher uuid)
returns table(auth_user_id uuid,credential_epoch integer,previously_enabled boolean)
language plpgsql security definer set search_path='' as $$
declare t public.subject_teachers;
begin
  if not exists(select 1 from public.user_roles where user_id=p_actor and role='teacher') then raise exception 'Forbidden'; end if;
  select * into t from public.subject_teachers where id=p_teacher for update;
  if not found then raise exception 'Teacher unavailable'; end if;
  update public.subject_teachers set enabled=false,credential_epoch=t.credential_epoch+1 where id=p_teacher;
  return query select t.auth_user_id,t.credential_epoch+1,t.enabled;
end;
$$;
revoke execute on function public.register_subject_teacher_session(uuid,integer,uuid),public.begin_subject_teacher_reset(uuid,uuid),public.revoke_subject_teacher_sessions(),public.revoke_subject_enrollment_sessions() from public,anon,authenticated;
grant execute on function public.register_subject_teacher_session(uuid,integer,uuid),public.begin_subject_teacher_reset(uuid,uuid) to service_role;
