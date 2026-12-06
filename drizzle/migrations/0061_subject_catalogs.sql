create table public.subject_catalogs(
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.subject_workspaces(id),
 title text not null check(length(btrim(title)) between 1 and 150),
 description text not null default '' check(length(description)<=5000),
 visibility text not null default 'draft' check(visibility in ('draft','assigned','all')),
 archived_at timestamptz,
 created_at timestamptz not null default now(),
 unique(workspace_id,id)
);
create unique index subject_catalog_title_idx on public.subject_catalogs(workspace_id,lower(title));
create table public.subject_catalog_items(
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null,
 catalog_id uuid not null,
 kind text not null check(kind in ('question','lesson')),
 question_id uuid,
 lesson_id uuid,
 position integer not null check(position>=0),
 created_at timestamptz not null default now(),
 foreign key(workspace_id,catalog_id) references public.subject_catalogs(workspace_id,id),
 foreign key(workspace_id,question_id) references public.subject_questions(workspace_id,id),
 foreign key(workspace_id,lesson_id) references public.subject_lessons(workspace_id,id),
 check((kind='question' and question_id is not null and lesson_id is null) or(kind='lesson' and lesson_id is not null and question_id is null))
);
create unique index subject_catalog_question_unique on public.subject_catalog_items(catalog_id,question_id) where question_id is not null;
create unique index subject_catalog_lesson_unique on public.subject_catalog_items(catalog_id,lesson_id) where lesson_id is not null;
create index subject_catalog_item_position_idx on public.subject_catalog_items(workspace_id,catalog_id,position,id);
create table public.subject_catalog_students(
 workspace_id uuid not null,catalog_id uuid not null,student_id uuid not null,
 primary key(catalog_id,student_id),
 foreign key(workspace_id,catalog_id) references public.subject_catalogs(workspace_id,id),
 foreign key(workspace_id,student_id) references public.subject_enrollments(workspace_id,student_id)
);
create table public.subject_catalog_groups(
 workspace_id uuid not null,catalog_id uuid not null,group_id uuid not null,
 primary key(catalog_id,group_id),
 foreign key(workspace_id,catalog_id) references public.subject_catalogs(workspace_id,id),
 foreign key(workspace_id,group_id) references public.subject_groups(workspace_id,id)
);
-- Student visibility is independent of the teacher UI and requires membership.
create function public.subject_catalog_visible(p_workspace uuid,p_catalog uuid,p_student uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from public.subject_catalogs c join public.subject_enrollments e on e.workspace_id=c.workspace_id
  join public.students s on s.id=e.student_id
  join public.subject_workspaces w on w.id=c.workspace_id
  join public.subject_teachers t on t.id=w.teacher_id
  where c.id=p_catalog and c.workspace_id=p_workspace and c.archived_at is null and c.visibility<>'draft'
  and e.student_id=p_student and e.active and s.subject_only and s.deleted_at is null and s.status='active' and t.enabled
  and (c.visibility='all' or exists(select 1 from public.subject_catalog_students a where a.workspace_id=p_workspace and a.catalog_id=c.id and a.student_id=p_student)
  or exists(select 1 from public.subject_catalog_groups a join public.subject_groups g on g.id=a.group_id and g.workspace_id=a.workspace_id
   join public.subject_group_members m on m.group_id=g.id and m.workspace_id=g.workspace_id
   where a.catalog_id=c.id and a.workspace_id=p_workspace and g.archived_at is null and m.student_id=p_student))
 );
$$;
create function public.subject_catalog_page(p_workspace uuid,p_catalog uuid,p_student uuid,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare answer jsonb;
begin
 if p_offset<0 or p_limit not between 1 and 100 then raise exception 'Invalid page'; end if;
 if not exists(select 1 from public.subject_catalogs where workspace_id=p_workspace and id=p_catalog)
  or(p_student is not null and not public.subject_catalog_visible(p_workspace,p_catalog,p_student)) then raise exception 'Catalog unavailable'; end if;
 with visible as (
  select i.id,i.kind,i.question_id,i.lesson_id,i.position
  from public.subject_catalog_items i
  left join public.subject_questions q on q.id=i.question_id and q.workspace_id=i.workspace_id
  left join public.subject_lessons l on l.id=i.lesson_id and l.workspace_id=i.workspace_id
  where i.workspace_id=p_workspace and i.catalog_id=p_catalog
  and(p_student is null or(q.active and not q.exam_only) or l.active)
 ), page as (select * from visible order by position,id offset p_offset limit p_limit)
 select jsonb_build_object('total',(select count(*) from visible),'items',coalesce((select jsonb_agg(to_jsonb(page) order by position,id) from page),'[]'::jsonb)) into answer;
 return answer;
end;
$$;
create function public.subject_catalog_add_item(p_workspace uuid,p_catalog uuid,p_actor uuid,p_kind text,p_content uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare existing uuid; result uuid; next_position integer;
begin
 perform 1 from public.subject_workspaces w join public.subject_teachers t on t.id=w.teacher_id
 where w.id=p_workspace and (t.enabled and t.auth_user_id=p_actor or exists(select 1 from public.user_roles where user_id=p_actor and role='teacher')) for share of w,t;
 if not found then raise exception 'Forbidden'; end if;
 perform 1 from public.subject_catalogs where workspace_id=p_workspace and id=p_catalog and archived_at is null for update;
 if not found then raise exception 'Catalog unavailable'; end if;
 if p_kind='question' then
  perform 1 from public.subject_questions where workspace_id=p_workspace and id=p_content and active and not exam_only for share;
  if not found then raise exception 'Only active practice questions may be added'; end if;
  select id into existing from public.subject_catalog_items where catalog_id=p_catalog and question_id=p_content;
 elsif p_kind='lesson' then
  perform 1 from public.subject_lessons where workspace_id=p_workspace and id=p_content and active for share;
  if not found then raise exception 'Lesson unavailable'; end if;
  select id into existing from public.subject_catalog_items where catalog_id=p_catalog and lesson_id=p_content;
 else raise exception 'Invalid catalog item';
 end if;
 if existing is not null then return existing; end if;
 if (select count(*) from public.subject_catalog_items where catalog_id=p_catalog)>=5000 then raise exception 'Catalog item limit reached'; end if;
 select coalesce(max(position),-1)+1 into next_position from public.subject_catalog_items where catalog_id=p_catalog;
 insert into public.subject_catalog_items(workspace_id,catalog_id,kind,question_id,lesson_id,position)
 values(p_workspace,p_catalog,p_kind,case when p_kind='question' then p_content end,case when p_kind='lesson' then p_content end,next_position) returning id into result;
 return result;
end;
$$;
create function public.subject_catalog_move_item(p_workspace uuid,p_catalog uuid,p_actor uuid,p_item uuid,p_direction integer)
returns void language plpgsql security definer set search_path='' as $$
declare a public.subject_catalog_items; b public.subject_catalog_items;
begin
 if p_direction not in (-1,1) then raise exception 'Invalid direction'; end if;
 perform 1 from public.subject_workspaces w join public.subject_teachers t on t.id=w.teacher_id
 where w.id=p_workspace and (t.enabled and t.auth_user_id=p_actor or exists(select 1 from public.user_roles where user_id=p_actor and role='teacher')) for share of w,t;
 if not found then raise exception 'Forbidden'; end if;
 perform 1 from public.subject_catalogs where workspace_id=p_workspace and id=p_catalog and archived_at is null for update;
 if not found then raise exception 'Catalog unavailable'; end if;
 select * into a from public.subject_catalog_items where workspace_id=p_workspace and catalog_id=p_catalog and id=p_item;
 if not found then raise exception 'Item unavailable'; end if;
 if p_direction=-1 then select * into b from public.subject_catalog_items where catalog_id=p_catalog and position<a.position order by position desc,id limit 1;
 else select * into b from public.subject_catalog_items where catalog_id=p_catalog and position>a.position order by position,id limit 1;
 end if;
 if b.id is null then return; end if;
 update public.subject_catalog_items set position=case when id=a.id then b.position else a.position end where id in(a.id,b.id);
end;
$$;
create function public.subject_catalog_list(p_workspace uuid,p_student uuid,p_search text,p_archived boolean,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare answer jsonb;
begin
 if p_offset<0 or p_limit not between 1 and 100 or length(p_search)>200 then raise exception 'Invalid page'; end if;
 with visible as (
 select c.id,c.title,c.description,c.visibility,c.archived_at,c.created_at
 from public.subject_catalogs c where c.workspace_id=p_workspace
 and (p_student is null and (c.archived_at is not null)=p_archived or p_student is not null and public.subject_catalog_visible(p_workspace,c.id,p_student))
 and (p_search='' or position(lower(p_search) in lower(c.title||' '||c.description))>0)
 ), page as(select * from visible order by created_at desc,id offset p_offset limit p_limit)
 select jsonb_build_object('total',(select count(*) from visible),'rows',coalesce((select jsonb_agg(to_jsonb(page) order by created_at desc,id) from page),'[]'::jsonb)) into answer;
 return answer;
end;
$$;
alter table public.subject_catalogs enable row level security;
alter table public.subject_catalog_items enable row level security;
alter table public.subject_catalog_students enable row level security;
alter table public.subject_catalog_groups enable row level security;
revoke all on public.subject_catalogs,public.subject_catalog_items,public.subject_catalog_students,public.subject_catalog_groups from public,anon,authenticated;
grant select,insert,update on public.subject_catalogs to service_role;
grant select,delete on public.subject_catalog_items to service_role;
grant select,insert,delete on public.subject_catalog_students,public.subject_catalog_groups to service_role;
revoke execute on function public.subject_catalog_visible(uuid,uuid,uuid),public.subject_catalog_page(uuid,uuid,uuid,integer,integer),public.subject_catalog_add_item(uuid,uuid,uuid,text,uuid),public.subject_catalog_move_item(uuid,uuid,uuid,uuid,integer),public.subject_catalog_list(uuid,uuid,text,boolean,integer,integer) from public,anon,authenticated;
grant execute on function public.subject_catalog_visible(uuid,uuid,uuid),public.subject_catalog_page(uuid,uuid,uuid,integer,integer),public.subject_catalog_add_item(uuid,uuid,uuid,text,uuid),public.subject_catalog_move_item(uuid,uuid,uuid,uuid,integer),public.subject_catalog_list(uuid,uuid,text,boolean,integer,integer) to service_role;
