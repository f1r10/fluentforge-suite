-- Workspace-local, non-destructive content backup and restore. Auth and learner
-- history are deliberately excluded; full disaster recovery is administrator-only.
create table public.subject_backups(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null references public.subject_workspaces(id),
 storage_path text not null unique,kind text not null check(kind in ('created','uploaded')),
 status text not null check(status in ('uploading','ready','failed')),
 size_bytes bigint not null check(size_bytes between 0 and 52428800),
 manifest jsonb,checksum text,error text,created_at timestamptz not null default now(),restored_at timestamptz,
 check(storage_path like 'subject-backups/'||workspace_id::text||'/%')
);
alter table public.subject_backups enable row level security;
revoke all on public.subject_backups from public,anon,authenticated;
grant select,insert,update on public.subject_backups to service_role;
create index subject_backups_workspace_idx on public.subject_backups(workspace_id,created_at desc,id);
create function public.subject_backup_snapshot(p_workspace uuid,p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare answer jsonb; tbl text; rows jsonb; w public.subject_workspaces; total integer:=0;
begin
 if not public.subject_communication_actor(p_workspace,p_actor,null) then raise exception 'Forbidden';end if;
 select * into w from public.subject_workspaces where id=p_workspace;
 if not found then raise exception 'Workspace unavailable';end if;
 answer:=jsonb_build_object('workspace_id',w.id,'subject',w.subject,'tables','{}'::jsonb);
 foreach tbl in array array['subject_topics','subject_media','subject_questions','subject_lessons','subject_exams','subject_groups','subject_catalogs','subject_catalog_items'] loop
 execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x.id),''[]''::jsonb) from (select * from public.%I where workspace_id=$1 %s order by id limit 10001)x',tbl,case when tbl='subject_media' then 'and status=''ready''' else '' end) into rows using p_workspace;
 total:=total+jsonb_array_length(rows);
 if total>10000 then raise exception 'Content snapshot exceeds 10000 records';end if;
 answer:=jsonb_set(answer,array['tables',tbl],rows,true);
 end loop;
 return answer;
end;
$$;
create function public.subject_backup_restore(p_workspace uuid,p_actor uuid,p_snapshot jsonb) returns jsonb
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
 update public.subject_exams t set active=false from jsonb_array_elements(p_snapshot->'tables'->'subject_exams') r where t.id=any(new_exams) and t.id=(r->>'id')::uuid and (r->>'active')::boolean=false;
 update public.subject_questions t set active=false from jsonb_array_elements(p_snapshot->'tables'->'subject_questions') r where t.id=any(new_questions) and t.id=(r->>'id')::uuid and (r->>'active')::boolean=false;
 update public.subject_lessons t set active=false from jsonb_array_elements(p_snapshot->'tables'->'subject_lessons') r where t.id=any(new_lessons) and t.id=(r->>'id')::uuid and (r->>'active')::boolean=false;
 update public.subject_media t set archived_at=(r->>'archived_at')::timestamptz from jsonb_array_elements(p_snapshot->'tables'->'subject_media') r where t.id=any(new_media) and t.id=(r->>'id')::uuid and r->>'archived_at' is not null;
 update public.subject_topics t set archived_at=(r->>'archived_at')::timestamptz from jsonb_array_elements(p_snapshot->'tables'->'subject_topics') r where t.id=any(new_topics) and t.id=(r->>'id')::uuid and r->>'archived_at' is not null;
 return jsonb_build_object('inserted',inserted,'existing',total-inserted);
end;
$$;
revoke execute on function public.subject_backup_snapshot(uuid,uuid),public.subject_backup_restore(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.subject_backup_snapshot(uuid,uuid),public.subject_backup_restore(uuid,uuid,jsonb) to service_role;
