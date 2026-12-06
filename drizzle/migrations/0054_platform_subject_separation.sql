-- Every restricted teacher belongs to exactly one subject. The legacy global
-- English installation remains accessible only to the platform administrator.
alter table public.subject_teachers add column subject text not null default 'history'
  check(subject in ('english','history'));
alter table public.subject_workspaces add constraint subject_workspace_registered_subject
  check(subject in ('english','history'));
create function public.subject_workspace_subject_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and (new.subject<>old.subject or new.teacher_id<>old.teacher_id) then
    raise exception 'Workspace ownership and subject are immutable' using errcode='23514';
  end if;
  perform 1 from public.subject_teachers where id=new.teacher_id and subject=new.subject for share;
  if not found then raise exception 'Teacher belongs to a different subject' using errcode='23514'; end if;
  return new;
end;
$$;
create trigger subject_workspace_subject_guard before insert or update on public.subject_workspaces
for each row execute function public.subject_workspace_subject_guard();
create function public.subject_teacher_subject_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.subject<>old.subject or new.auth_user_id<>old.auth_user_id then
    raise exception 'Teacher subject and identity are immutable' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger subject_teacher_subject_guard before update on public.subject_teachers
for each row execute function public.subject_teacher_subject_guard();

create function public.provision_subject_teacher(p_actor uuid,p_auth_user uuid,p_username text,p_name text,p_subject text,p_title text,p_year integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare teacher uuid;
begin
  if not exists(select 1 from public.user_roles where user_id=p_actor and role='teacher') then raise exception 'Forbidden'; end if;
  if exists(select 1 from public.user_roles where user_id=p_auth_user)
     or exists(select 1 from public.students where auth_user_id=p_auth_user)
     or exists(select 1 from public.admin_users where auth_user_id=p_auth_user) then
    raise exception 'Authentication identity already used';
  end if;
  insert into public.subject_teachers(auth_user_id,username,display_name,subject)
  values(p_auth_user,p_username,p_name,p_subject) returning id into teacher;
  insert into public.subject_workspaces(teacher_id,subject,title,curriculum_year)
  values(teacher,p_subject,p_title,p_year);
  return teacher;
end;
$$;
-- Scoped pupils cannot move between workspaces or be shared with another
-- teacher. Existing experimental cross-enrolments are preserved for review,
-- never silently deleted; legacy pupils cannot enter scoped learning routes.
create function public.subject_enrollment_owner_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and (new.student_id<>old.student_id or new.workspace_id<>old.workspace_id) then
    raise exception 'Enrollment identity is immutable' using errcode='23514';
  end if;
  perform 1 from public.students where id=new.student_id for update;
  if exists(select 1 from public.students where id=new.student_id and subject_only)
    and exists(select 1 from public.subject_enrollments where student_id=new.student_id and workspace_id<>new.workspace_id) then
    raise exception 'Student already belongs to another workspace' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger subject_enrollment_owner_guard before insert or update on public.subject_enrollments
for each row execute function public.subject_enrollment_owner_guard();

create function public.subject_content_strand_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  perform 1 from public.subject_workspaces w where w.id=new.workspace_id and
    ((w.subject='history' and new.strand in ('az_history','world_history')) or (w.subject='english' and new.strand='english')) for share;
  if not found then raise exception 'Content belongs to a different subject' using errcode='23514'; end if;
  return new;
end;
$$;
create trigger subject_question_strand_guard before insert on public.subject_questions for each row execute function public.subject_content_strand_guard();
alter table public.subject_lessons drop constraint subject_lessons_strand_check;
alter table public.subject_lessons add constraint subject_lessons_strand_check check(strand in ('az_history','world_history','english'));
alter table public.subject_lessons add column material_kind text not null default 'library' check(material_kind in ('library','reading','listening','vocabulary'));
create trigger subject_lesson_strand_guard before insert on public.subject_lessons for each row execute function public.subject_content_strand_guard();
create function public.subject_material_kind_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if new.material_kind<>'library' and new.strand<>'english' then raise exception 'Language materials are English only' using errcode='23514'; end if;
  return new;
end;
$$;
create trigger subject_material_kind_guard before insert on public.subject_lessons for each row execute function public.subject_material_kind_guard();
create function public.subject_exam_mode_guard() returns trigger language plpgsql set search_path='' as $$
begin
  if new.mode='dim_2027' and not exists(select 1 from public.subject_workspaces where id=new.workspace_id and subject='history') then
    raise exception 'History examination template is not valid for this subject' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger subject_exam_mode_guard before insert on public.subject_exams for each row execute function public.subject_exam_mode_guard();
revoke execute on function public.provision_subject_teacher(uuid,uuid,text,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.provision_subject_teacher(uuid,uuid,text,text,text,text,integer) to service_role;
revoke execute on function public.subject_workspace_subject_guard(),public.subject_teacher_subject_guard(),public.subject_enrollment_owner_guard(),public.subject_content_strand_guard(),public.subject_material_kind_guard(),public.subject_exam_mode_guard() from public,anon,authenticated;
