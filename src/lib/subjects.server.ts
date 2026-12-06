import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { adminClient } from "./security.server";
import { canAccessSubjectWorkspace, type SubjectActor, type SubjectTeacher, type Workspace } from "./subjects";
type AuthContext = { userId: string; supabase: SupabaseClient<Database>; claims?: unknown };

// The adapter stays compatible with both existing PostgREST runtimes.
// These new tables are service-only and intentionally unavailable to browser clients.
export async function subjectDb(): Promise<SupabaseClient> {
  return (await adminClient()) as unknown as SupabaseClient;
}

export async function subjectActor(context: AuthContext): Promise<SubjectActor> {
  const db = await subjectDb();
  const role = await db.from("user_roles").select("role").eq("user_id", context.userId).eq("role", "teacher").maybeSingle();
  if (role.error) throw new Error("Authorization unavailable.");
  if (role.data) return { role: "owner" };
  const teacher = await db.from("subject_teachers").select("id,enabled,subject,credential_epoch").eq("auth_user_id", context.userId).maybeSingle();
  if (teacher.error) throw new Error("Authorization unavailable.");
  if (teacher.data) {
    if (!teacher.data.enabled) throw new Error("Forbidden");
    const sessionId=(context.claims as {session_id?:string}|undefined)?.session_id;
    if(!sessionId)throw new Error("Teacher session unavailable. Sign in again.");
    const session=await db.from("subject_teacher_sessions").select("auth_session_id").eq("teacher_id",teacher.data.id).eq("auth_session_id",sessionId).eq("credential_epoch",teacher.data.credential_epoch).is("revoked_at",null).maybeSingle();
    if(session.error||!session.data)throw new Error("Teacher session unavailable. Sign in again.");
    return { role: "teacher", teacherId: teacher.data.id as string, subject: teacher.data.subject === "english" ? "english" : "history" };
  }
  const student = await (context.supabase as unknown as SupabaseClient).rpc("current_subject_student_id");
  if (student.error || !student.data || typeof student.data !== "string") throw new Error("Forbidden");
  const profile = await db.from("students").select("subject_only").eq("id",student.data).single();
  if(profile.error || !profile.data) throw new Error("Forbidden");
  return { role: "student", studentId: student.data, legacyAccess: profile.data.subject_only === false };
}

export async function requireSubjectOwner(context: AuthContext) {
  const actor = await subjectActor(context);
  if (actor.role !== "owner") throw new Error("Forbidden");
  return actor;
}

export async function scopedWorkspace(context: AuthContext, id: string, write = false) {
  const actor = await subjectActor(context);
  if (write && actor.role === "student") throw new Error("Forbidden");
  const db = await subjectDb();
  const row = await db.from("subject_workspaces").select("*").eq("id", id).maybeSingle();
  if (row.error || !row.data) throw new Error("Workspace unavailable.");
  const workspace = row.data as Workspace;
  let activeEnrollment = false;
  if (actor.role === "student") {
    const member = await db.from("subject_enrollments").select("student_id").eq("workspace_id", id).eq("student_id", actor.studentId).eq("active", true).maybeSingle();
    if (member.error) throw new Error("Authorization unavailable.");
    activeEnrollment = !!member.data;
  }
  if (!canAccessSubjectWorkspace(actor, workspace, activeEnrollment, write)) throw new Error("Forbidden");
  return { db, actor, workspace };
}

export async function subjectHome(context: AuthContext) {
  const actor = await subjectActor(context);
  const db = await subjectDb();
  let subject: "english"|"history"|null = actor.role==="teacher" ? actor.subject??null : null;
  let query = db.from("subject_workspaces").select("*").order("title");
  if (actor.role === "teacher") query = query.eq("teacher_id", actor.teacherId).eq("subject",subject);
  if (actor.role === "student") {
    if(actor.legacyAccess) return {role:actor.role,legacyAccess:true,subject:null,workspaces:[] as Workspace[],teachers:[] as SubjectTeacher[]};
    const members = await db.from("subject_enrollments").select("workspace_id,active,subject_workspaces(subject)").eq("student_id", actor.studentId);
    if (members.error) throw new Error(members.error.message);
    const first=members.data?.[0]?.subject_workspaces as unknown as {subject?:string}|null;
    subject=first?.subject==="english"?"english":first?.subject==="history"?"history":null;
    const ids = (members.data ?? []).filter(r=>r.active).map((r) => r.workspace_id as string);
    if (!ids.length) return { role: actor.role, legacyAccess:false,subject,workspaces: [] as Workspace[], teachers: [] as SubjectTeacher[] };
    query = query.in("id", ids).eq("subject",subject);
  }
  const rows = await query;
  if (rows.error) throw new Error(rows.error.message);
  const teachers = actor.role === "owner" ? await db.from("subject_teachers").select("id,username,display_name,enabled,subject").order("display_name") : null;
  if (teachers?.error) throw new Error(teachers.error.message);
  return { role: actor.role, subject, legacyAccess: actor.role === "student" && actor.legacyAccess === true, workspaces: (rows.data ?? []) as Workspace[], teachers: (teachers?.data ?? []) as SubjectTeacher[] };
}
