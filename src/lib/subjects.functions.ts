import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { answerSchema, subjectQuestionSchema, gradeSubjectAnswer, type TeacherQuestion, type SubjectQuestion, type SubjectAttempt, type SubjectEnrollment } from "./subjects";

const id = z.string().uuid();
const workspaceInput = z.object({ workspaceId: id });
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/);
const publicQuestionFields = "id,workspace_id,strand,topic,kind,prompt,source_text,source_reference,options,active,exam_only";

export const getSubjectHome = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { subjectHome } = await import("./subjects.server");
  return subjectHome(context);
});

export const createSubjectTeacher = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ username, displayName: z.string().trim().min(1).max(100), password: z.string().min(12).max(200) }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireSubjectOwner, subjectDb } = await import("./subjects.server");
    await requireSubjectOwner(context);
    const { adminClient, randomToken } = await import("./security.server");
    const admin = await adminClient();
    const db = await subjectDb();
    const { data: created, error } = await admin.auth.admin.createUser({ email: "subject-" + randomToken(24).toLowerCase() + "@accounts.local", password: data.password, email_confirm: true });
    if (error || !created.user) throw new Error("Could not create teacher account.");
    const result = await db.from("subject_teachers").insert({ auth_user_id: created.user.id, username: data.username, display_name: data.displayName });
    if (result.error) {
      await admin.auth.admin.deleteUser(created.user.id);
      throw new Error("Could not save teacher (username may already exist).");
    }
    return { ok: true };
  });

export const setSubjectTeacherEnabled = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ teacherId: id, enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireSubjectOwner, subjectDb } = await import("./subjects.server");
    await requireSubjectOwner(context);
    const result = await (await subjectDb()).from("subject_teachers").update({ enabled: data.enabled }).eq("id", data.teacherId).select("id").single();
    if (result.error) throw new Error(result.error.message);
    return { ok: true };
  });

export const subjectTeacherLogin = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ username, password: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data }) => {
    const { subjectDb } = await import("./subjects.server");
    const { adminClient, publicClient, checkRateLimit, recordAttempt } = await import("./security.server");
    const admin = await adminClient();
    const ip = getRequest()?.headers.get("cf-connecting-ip") ?? getRequest()?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    await checkRateLimit(admin, "teacher", "subject:" + data.username, ip);
    const fail = async () => {
      await recordAttempt(admin, "teacher", "subject:" + data.username, ip, false);
      throw new Error("Wrong username or password.");
    };
    const row = await (await subjectDb()).from("subject_teachers").select("auth_user_id,enabled").eq("username", data.username).maybeSingle();
    if (row.error || !row.data?.enabled) return fail();
    const { data: user } = await admin.auth.admin.getUserById(row.data.auth_user_id as string);
    if (!user.user?.email) return fail();
    const { data: auth, error } = await publicClient().auth.signInWithPassword({ email: user.user.email, password: data.password });
    if (error || !auth.session) return fail();
    await recordAttempt(admin, "teacher", "subject:" + data.username, ip, true);
    return { access_token: auth.session.access_token, refresh_token: auth.session.refresh_token };
  });

export const createSubjectWorkspace = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ teacherId: id, subject: z.literal("history"), title: z.string().trim().min(1).max(100), curriculumYear: z.number().int().min(2020).max(2100) }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireSubjectOwner, subjectDb } = await import("./subjects.server");
    await requireSubjectOwner(context);
    const result = await (await subjectDb()).from("subject_workspaces").insert({ teacher_id: data.teacherId, subject: data.subject, title: data.title, curriculum_year: data.curriculumYear });
    if (result.error) throw new Error(result.error.message);
    return { ok: true };
  });

export const enrollSubjectStudent = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => workspaceInput.extend({ username, active: z.boolean() }).parse(d))
  .handler(async ({ context, data }) => {
    const { requireSubjectOwner, scopedWorkspace } = await import("./subjects.server");
    await requireSubjectOwner(context);
    const { db } = await scopedWorkspace(context, data.workspaceId, true);
    const student = await db.from("students").select("id").eq("username", data.username).is("deleted_at", null).maybeSingle();
    if (student.error || !student.data) throw new Error("Student not found.");
    const result = await db.from("subject_enrollments").upsert({ workspace_id: data.workspaceId, student_id: student.data.id, active: data.active }, { onConflict: "workspace_id,student_id" });
    if (result.error) throw new Error(result.error.message);
    return { ok: true };
  });

export const getSubjectWorkspace = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => workspaceInput.parse(d))
  .handler(async ({ context, data }) => {
    const { scopedWorkspace } = await import("./subjects.server");
    const { db, actor } = await scopedWorkspace(context, data.workspaceId);
    let questionsQuery = db.from("subject_questions").select(actor.role === "student" ? publicQuestionFields : "*").eq("workspace_id", data.workspaceId).order("created_at", { ascending: false }).limit(200);
    let attemptsQuery = db.from("subject_attempts").select("id,question_id,student_id,submitted_answer,score,feedback,created_at").eq("workspace_id", data.workspaceId).order("created_at", { ascending: false }).limit(200);
    if (actor.role === "student") {
      questionsQuery = questionsQuery.eq("active", true).eq("exam_only", false);
      attemptsQuery = attemptsQuery.eq("student_id", actor.studentId);
    }
    const [questions, attempts] = await Promise.all([questionsQuery, attemptsQuery]);
    if (questions.error || attempts.error) throw new Error("Could not load workspace.");
    const roster = actor.role === "student" ? null : await db.from("subject_enrollments").select("student_id,active,students(username,first_name,last_name)").eq("workspace_id", data.workspaceId).limit(200);
    if (roster?.error) throw new Error(roster.error.message);
    return { role: actor.role, questions: (questions.data ?? []) as unknown as (SubjectQuestion | TeacherQuestion)[], attempts: (attempts.data ?? []) as SubjectAttempt[], roster: (roster?.data ?? []) as unknown as SubjectEnrollment[] };
  });

export const publishSubjectQuestion = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => subjectQuestionSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { scopedWorkspace } = await import("./subjects.server");
    const { db } = await scopedWorkspace(context, data.workspaceId, true);
    const result = await db.from("subject_questions").insert({ workspace_id: data.workspaceId, strand: data.strand, topic: data.topic, kind: data.kind, prompt: data.prompt, source_text: data.sourceText, source_reference: data.sourceReference, options: data.options, answer_key: data.answer, explanation: data.explanation, exam_only: data.examOnly });
    if (result.error) throw new Error(result.error.message);
    return { ok: true };
  });

export const archiveSubjectQuestion = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => workspaceInput.extend({ questionId: id }).parse(d))
  .handler(async ({ context, data }) => {
    const { scopedWorkspace } = await import("./subjects.server");
    const { db } = await scopedWorkspace(context, data.workspaceId, true);
    const result = await db.from("subject_questions").update({ active: false }).eq("workspace_id", data.workspaceId).eq("id", data.questionId).select("id").single();
    if (result.error) throw new Error(result.error.message);
    return { ok: true };
  });

export const submitSubjectAnswer = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => workspaceInput.extend({ questionId: id, answer: answerSchema }).parse(d))
  .handler(async ({ context, data }) => {
    const { scopedWorkspace } = await import("./subjects.server");
    const { db, actor } = await scopedWorkspace(context, data.workspaceId);
    if (actor.role !== "student") throw new Error("Forbidden");
    const question = await db.from("subject_questions").select("*").eq("id", data.questionId).eq("workspace_id", data.workspaceId).eq("active", true).eq("exam_only", false).maybeSingle();
    if (question.error || !question.data) throw new Error("Question unavailable.");
    const q = question.data as TeacherQuestion;
    const score = gradeSubjectAnswer(q, data.answer);
    const feedback = score === null ? null : q.explanation;
    const attempt = await db.from("subject_attempts").insert({ workspace_id: data.workspaceId, student_id: actor.studentId, question_id: data.questionId, submitted_answer: data.answer, score, feedback }).select("id").single();
    if (attempt.error) throw new Error(attempt.error.message);
    return { score, feedback };
  });

export const reviewSubjectAnswer = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => workspaceInput.extend({ attemptId: id, score: z.union([z.literal(0), z.literal(0.5), z.literal(1)]), feedback: z.string().trim().min(1).max(5000) }).parse(d))
  .handler(async ({ context, data }) => {
    const { scopedWorkspace } = await import("./subjects.server");
    const { db } = await scopedWorkspace(context, data.workspaceId, true);
    const result = await db.from("subject_attempts").update({ score: data.score, feedback: data.feedback, reviewed_at: new Date().toISOString() }).eq("workspace_id", data.workspaceId).eq("id", data.attemptId).is("score", null).select("id").single();
    if (result.error) throw new Error("Attempt unavailable or already reviewed.");
    return { ok: true };
  });
