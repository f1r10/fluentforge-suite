-- Non-mutating readiness check exposed only to the application service role.
-- This verifies both the new schema and its presence in PostgREST's RPC cache.
create function public.subject_runtime_ready() returns boolean
language sql stable security definer set search_path='' as $$
 select to_regprocedure('public.provision_subject_teacher(uuid,uuid,text,text,text,text,integer)') is not null
 and to_regprocedure('public.subject_backup_restore(uuid,uuid,jsonb)') is not null
 and to_regclass('public.subject_audit') is not null
 and to_regclass('public.subject_teacher_sessions') is not null
 and to_regclass('public.subject_import_jobs') is not null
 and exists(select 1 from pg_attribute where attrelid='public.subject_teachers'::regclass and attname='credential_epoch' and not attisdropped)
 and exists(select 1 from pg_attribute where attrelid='public.students'::regclass and attname='subject_only' and not attisdropped)
$$;
revoke all on function public.subject_runtime_ready() from public,anon,authenticated;
grant execute on function public.subject_runtime_ready() to service_role;
notify pgrst, 'reload schema';
