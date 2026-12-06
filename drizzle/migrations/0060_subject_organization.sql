-- Shared taxonomy and learner grouping, owned by the teacher workspace.
create table public.subject_topics (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.subject_workspaces(id),
 strand text not null check(strand in ('english','az_history','world_history')),
 name text not null check(length(btrim(name)) between 1 and 150),
 parent_id uuid,
 grade integer check(grade between 1 and 12),
 period text not null default '' check(length(period)<=100),
 description text not null default '' check(length(description)<=2000),
 archived_at timestamptz,
 created_at timestamptz not null default now(),
 unique(workspace_id,strand,id),
 foreign key(workspace_id,strand,parent_id) references public.subject_topics(workspace_id,strand,id),
 check(parent_id is distinct from id)
);
create unique index subject_topics_name_idx on public.subject_topics(workspace_id,strand,lower(name));
create function public.subject_topic_guard() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' and (new.workspace_id,new.strand,new.name,new.parent_id) is distinct from (old.workspace_id,old.strand,old.name,old.parent_id) then
   raise exception 'Topic identity and hierarchy are immutable' using errcode='23514';
 end if;
 perform 1 from public.subject_workspaces where id=new.workspace_id and ((subject='english' and new.strand='english') or(subject='history' and new.strand in ('az_history','world_history'))) for share;
 if not found then raise exception 'Topic subject mismatch' using errcode='23514'; end if;
 if tg_op='INSERT' and new.parent_id is not null then
   perform 1 from public.subject_topics where id=new.parent_id and workspace_id=new.workspace_id and strand=new.strand and archived_at is null for share;
   if not found then raise exception 'Parent topic unavailable' using errcode='23514'; end if;
 end if;
 return new;
end;
$$;
create trigger subject_topic_guard before insert or update on public.subject_topics for each row execute function public.subject_topic_guard();
-- Preserve historical content and its original topic text; attach a taxonomy ID.
insert into public.subject_topics(workspace_id,strand,name)
select distinct on(workspace_id,strand,lower(name)) workspace_id,strand,name
from (
 select workspace_id,strand,coalesce(nullif(btrim(topic),''),'Unclassified') name from public.subject_questions
 union all
 select workspace_id,strand,coalesce(nullif(btrim(topic),''),'Unclassified') name from public.subject_lessons
) t order by workspace_id,strand,lower(name),name;
alter table public.subject_questions add column topic_id uuid;
alter table public.subject_lessons add column topic_id uuid;
alter table public.subject_questions disable trigger subject_question_immutable;
update public.subject_questions q set topic_id=t.id from public.subject_topics t where t.workspace_id=q.workspace_id and t.strand=q.strand and lower(t.name)=lower(coalesce(nullif(btrim(q.topic),''),'Unclassified'));
alter table public.subject_questions enable trigger subject_question_immutable;
alter table public.subject_lessons disable trigger subject_lesson_guard;
update public.subject_lessons l set topic_id=t.id from public.subject_topics t where t.workspace_id=l.workspace_id and t.strand=l.strand and lower(t.name)=lower(coalesce(nullif(btrim(l.topic),''),'Unclassified'));
alter table public.subject_lessons enable trigger subject_lesson_guard;
alter table public.subject_questions alter column topic_id set not null;
alter table public.subject_lessons alter column topic_id set not null;
alter table public.subject_questions add constraint subject_question_topic_fk foreign key(workspace_id,strand,topic_id) references public.subject_topics(workspace_id,strand,id);
alter table public.subject_lessons add constraint subject_lesson_topic_fk foreign key(workspace_id,strand,topic_id) references public.subject_topics(workspace_id,strand,id);
create index subject_questions_topic_idx on public.subject_questions(workspace_id,topic_id,active,created_at desc);
create index subject_lessons_topic_idx on public.subject_lessons(workspace_id,topic_id,active);
create function public.assign_subject_content_topic() returns trigger
language plpgsql set search_path='' as $$
declare t public.subject_topics;
begin
 if new.topic_id is null then
   insert into public.subject_topics(workspace_id,strand,name) values(new.workspace_id,new.strand,btrim(new.topic))
   on conflict(workspace_id,strand,(lower(name))) do nothing;
   select * into t from public.subject_topics where workspace_id=new.workspace_id and strand=new.strand and lower(name)=lower(btrim(new.topic)) for share;
 else
   select * into t from public.subject_topics where workspace_id=new.workspace_id and strand=new.strand and id=new.topic_id for share;
 end if;
 if not found or t.archived_at is not null then raise exception 'Topic unavailable' using errcode='23514'; end if;
 new.topic_id:=t.id;
 new.topic:=t.name;
 return new;
end;
$$;
create trigger subject_question_topic_assign before insert on public.subject_questions for each row execute function public.assign_subject_content_topic();
create trigger subject_lesson_topic_assign before insert on public.subject_lessons for each row execute function public.assign_subject_content_topic();

create table public.subject_groups(
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.subject_workspaces(id),
 name text not null check(length(btrim(name)) between 1 and 120),
 description text not null default '' check(length(description)<=2000),
 archived_at timestamptz,
 created_at timestamptz not null default now(),
 unique(workspace_id,id)
);
create unique index subject_groups_name_idx on public.subject_groups(workspace_id,lower(name));
create table public.subject_group_members(
 workspace_id uuid not null,
 group_id uuid not null,
 student_id uuid not null,
 created_at timestamptz not null default now(),
 primary key(group_id,student_id),
 foreign key(workspace_id,group_id) references public.subject_groups(workspace_id,id),
 foreign key(workspace_id,student_id) references public.subject_enrollments(workspace_id,student_id)
);
create index subject_group_member_student_idx on public.subject_group_members(workspace_id,student_id);
create function public.subject_group_member_guard() returns trigger
language plpgsql set search_path='' as $$
begin
 perform 1 from public.subject_groups g join public.subject_enrollments e on e.workspace_id=g.workspace_id
 join public.students s on s.id=e.student_id
 where g.workspace_id=new.workspace_id and g.id=new.group_id and g.archived_at is null
 and e.student_id=new.student_id and e.active and s.subject_only and s.deleted_at is null and s.status='active' for share of g,e,s;
 if not found then raise exception 'Group or student unavailable in workspace' using errcode='23514'; end if;
 return new;
end;
$$;
create trigger subject_group_member_guard before insert on public.subject_group_members for each row execute function public.subject_group_member_guard();
alter table public.subject_topics enable row level security;
alter table public.subject_groups enable row level security;
alter table public.subject_group_members enable row level security;
revoke all on public.subject_topics,public.subject_groups,public.subject_group_members from public,anon,authenticated;
grant select,insert,update on public.subject_topics,public.subject_groups to service_role;
grant select,insert,delete on public.subject_group_members to service_role;
revoke execute on function public.subject_topic_guard(),public.assign_subject_content_topic(),public.subject_group_member_guard() from public,anon,authenticated;
