-- Defense in depth: restricted identities may not use permissive legacy RLS
-- policies even when they bypass the browser route and call PostgREST directly.
create function public.is_scoped_identity() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.subject_teachers where auth_user_id=auth.uid())
 or exists(select 1 from public.students where auth_user_id=auth.uid() and subject_only);
$$;
revoke execute on function public.is_scoped_identity() from public,anon;
grant execute on function public.is_scoped_identity() to authenticated,service_role;
do $fence$
declare r record;
begin
 for r in select c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity
 and left(c.relname,8)<>'subject_' and c.relname not in ('languages','system_settings')
 loop
 execute format('create policy scoped_identity_legacy_guard on public.%I as restrictive for all to authenticated using (not (select public.is_scoped_identity())) with check (not (select public.is_scoped_identity()))',r.name);
 end loop;
 -- Supabase private object APIs: scoped users use server-issued signed URLs only.
 -- Plain PostgreSQL runtime does not have a Supabase storage.objects table.
 if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='storage' and c.relname='objects' and c.relrowsecurity) then
 execute 'create policy scoped_identity_legacy_guard on storage.objects as restrictive for all to authenticated using (not (select public.is_scoped_identity())) with check (not (select public.is_scoped_identity()))';
 end if;
end $fence$;
-- Also require an enabled teacher and active enrollment in the student
-- identity resolution itself. Legacy students retain the old behavior.
create or replace function public.current_subject_student_id() returns uuid
language sql stable security definer set search_path='' as $$
 select s.id from public.students s join public.student_sessions ss on ss.student_id=s.id
 where s.auth_user_id=auth.uid() and s.status='active' and s.deleted_at is null and ss.revoked_at is null
 and ss.auth_session_id=nullif(auth.jwt()->>'session_id','')::uuid
 and (not s.subject_only or exists(select 1 from public.subject_enrollments e join public.subject_workspaces w on w.id=e.workspace_id join public.subject_teachers t on t.id=w.teacher_id where e.student_id=s.id and e.active and t.enabled))
 limit 1
$$;
