create table public.subject_media (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.subject_workspaces(id),
 title text not null check(length(title) between 1 and 200),
 original_filename text not null check(length(original_filename) between 1 and 255),
 kind text not null check(kind in ('image','document')),
 mime_type text not null check(mime_type in ('image/png','image/jpeg','image/webp','application/pdf')),
 storage_path text not null unique,
 size_bytes bigint not null check(size_bytes between 1 and 20971520),
 status text not null default 'uploading' check(status in ('uploading','ready','failed')),
 source_reference text not null default '',
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '30 minutes',
 archived_at timestamptz,
 unique(workspace_id,id),
 check(storage_path like 'subject-media/'||workspace_id::text||'/%'),
 check((kind='document')=(mime_type='application/pdf'))
);
create index subject_media_workspace_idx on public.subject_media(workspace_id,status,archived_at,created_at desc);
alter table public.subject_media enable row level security;
revoke all on public.subject_media from public,anon,authenticated;
grant select,insert,update on public.subject_media to service_role;
alter table public.subject_questions add column media_id uuid;
alter table public.subject_questions add constraint subject_question_media_workspace_fk foreign key(workspace_id,media_id) references public.subject_media(workspace_id,id);
create function public.subject_question_media_guard() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.media_id is not null then
   perform 1 from public.subject_media where workspace_id=new.workspace_id and id=new.media_id and kind='image' and status='ready' and archived_at is null for share;
   if not found then raise exception 'Question image unavailable in this workspace' using errcode='23514'; end if;
 end if;
 return new;
end;
$$;
create trigger subject_question_media_guard before insert on public.subject_questions for each row execute function public.subject_question_media_guard();
revoke execute on function public.subject_question_media_guard() from public,anon,authenticated;
create or replace function public.commit_subject_import(p_workspace uuid,p_job uuid,p_actor uuid,p_revision integer,p_rows jsonb)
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
      and q.options=r->'options' and q.source_text=coalesce(r->>'sourceText','') and q.media_id is not distinct from nullif(r->>'mediaId','')::uuid) then
      skipped:=skipped+1;
    else
      insert into public.subject_questions(workspace_id,strand,topic,kind,prompt,source_text,source_reference,options,answer_key,explanation,exam_only,media_id)
      values(p_workspace,r->>'strand',r->>'topic',r->>'kind',r->>'prompt',coalesce(r->>'sourceText',''),coalesce(r->>'sourceReference',''),r->'options',r->'answer',coalesce(r->>'explanation',''),coalesce((r->>'examOnly')::boolean,false),nullif(r->>'mediaId','')::uuid);
      inserted:=inserted+1;
    end if;
  end loop;
  update public.subject_import_jobs set status='committed',imported_count=inserted,duplicate_count=skipped,review=null,progress=100 where id=p_job;
  return jsonb_build_object('inserted',inserted,'duplicates',skipped);
end;
$$;
revoke execute on function public.commit_subject_import(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.commit_subject_import(uuid,uuid,uuid,integer,jsonb) to service_role;
