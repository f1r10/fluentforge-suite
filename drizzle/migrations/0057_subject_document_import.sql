-- Reuse the existing OCR/processing service without granting the legacy teacher role.
create table public.subject_import_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.subject_workspaces(id),
  original_filename text not null check(length(original_filename) between 1 and 255),
  storage_path text not null unique,
  size_bytes bigint not null check(size_bytes between 1 and 104857600),
  strand text not null check(strand in ('english','az_history','world_history')),
  topic text not null check(length(topic) between 1 and 150),
  status text not null default 'uploading' check(status in ('uploading','starting','queued','processing','review','committed','failed')),
  processor_job_id text unique,
  progress integer not null default 0 check(progress between 0 and 100),
  extraction_method text,
  error text,
  candidates jsonb not null default '[]'::jsonb check(jsonb_typeof(candidates)='array'),
  review jsonb,
  revision integer not null default 0,
  imported_count integer not null default 0,
  duplicate_count integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '30 minutes',
  constraint subject_import_path check(storage_path like 'subject-imports/'||workspace_id::text||'/%')
);
create index subject_import_workspace_idx on public.subject_import_jobs(workspace_id,created_at desc);
alter table public.subject_import_jobs enable row level security;
revoke all on public.subject_import_jobs from public,anon,authenticated;
grant select,insert,update on public.subject_import_jobs to service_role;
-- A successful commit publishes the entire reviewed batch in one transaction.
-- Retry after a lost response returns the existing result, never duplicates it.
create function public.commit_subject_import(p_workspace uuid,p_job uuid,p_actor uuid,p_revision integer,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.subject_import_jobs; w public.subject_workspaces; r jsonb; inserted integer:=0; skipped integer:=0;
begin
  select * into w from public.subject_workspaces where id=p_workspace for update;
  if not found or not (exists(select 1 from public.user_roles where user_id=p_actor and role='teacher')
     or exists(select 1 from public.subject_teachers where id=w.teacher_id and enabled and auth_user_id=p_actor)) then
    raise exception 'Forbidden';
  end if;
  select * into j from public.subject_import_jobs where workspace_id=p_workspace and id=p_job for update;
  if not found then raise exception 'Import unavailable'; end if;
  if j.status='committed' then return jsonb_build_object('inserted',j.imported_count,'duplicates',j.duplicate_count); end if;
  if j.status<>'review' or j.revision<>p_revision then raise exception 'Review changed; reload before publishing'; end if;
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Invalid import batch'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    if (w.subject='english' and r->>'strand'<>'english') or (w.subject='history' and r->>'strand' not in ('az_history','world_history')) then raise exception 'Wrong subject'; end if;
    if exists(select 1 from public.subject_questions q where q.workspace_id=p_workspace and q.active
      and q.strand=r->>'strand' and q.kind=r->>'kind' and lower(btrim(q.prompt))=lower(btrim(r->>'prompt'))
      and q.options=r->'options' and q.source_text=coalesce(r->>'sourceText','')) then
      skipped:=skipped+1;
    else
      insert into public.subject_questions(workspace_id,strand,topic,kind,prompt,source_text,source_reference,options,answer_key,explanation,exam_only)
      values(p_workspace,r->>'strand',r->>'topic',r->>'kind',r->>'prompt',coalesce(r->>'sourceText',''),coalesce(r->>'sourceReference',''),r->'options',r->'answer',coalesce(r->>'explanation',''),coalesce((r->>'examOnly')::boolean,false));
      inserted:=inserted+1;
    end if;
  end loop;
  update public.subject_import_jobs set status='committed',imported_count=inserted,duplicate_count=skipped,review=null,progress=100 where id=p_job;
  return jsonb_build_object('inserted',inserted,'duplicates',skipped);
end;
$$;
revoke execute on function public.commit_subject_import(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.commit_subject_import(uuid,uuid,uuid,integer,jsonb) to service_role;
