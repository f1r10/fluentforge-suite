import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { subjectType, answerSchema, subjectQuestionSchema, gradeSubjectAnswer, type TeacherQuestion, type SubjectQuestion, type SubjectAttempt, type SubjectEnrollment } from "./subjects";

const id = z.string().uuid();
const workspaceInput = z.object({ workspaceId: id });
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/);
const publicQuestionFields = "id,workspace_id,strand,topic,topic_id,kind,prompt,source_text,source_reference,options,active,exam_only,media_id";

export const getSubjectHome = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { subjectHome } = await import("./subjects.server");
  return subjectHome(context);
});

export const createSubjectTeacher = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ username, displayName: z.string().trim().min(1).max(100), password: z.string().min(12).max(200), subject: subjectType, title: z.string().trim().min(1).max(100), curriculumYear: z.number().int().min(2020).max(2100) }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireSubjectOwner, subjectDb } = await import("./subjects.server");
    await requireSubjectOwner(context);
    const { adminClient, randomToken } = await import("./security.server");
    const admin = await adminClient();
    const db = await subjectDb();
    const existing = await db.from("subject_teachers").select("id,subject,enabled").eq("username",data.username).maybeSingle();
    if(existing.error){
      console.error("[subject teacher provisioning] username lookup failed",existing.error.code);
      throw new Error("Teacher account database is unavailable. Check database migrations and server logs.");
    }
    if(existing.data)throw new Error("This teacher username already exists. Use the existing account or choose a different username.");
    const { data: created, error } = await admin.auth.admin.createUser({ email: "subject-" + randomToken(24).toLowerCase() + "@accounts.local", password: data.password, email_confirm: true });
    if (error || !created.user) {
      console.error("[subject teacher provisioning] authentication creation failed",error?.code ?? "missing_user");
      throw new Error("Could not create teacher login. Check server logs.");
    }
    const result = await db.rpc("provision_subject_teacher",{p_actor:context.userId,p_auth_user:created.user.id,p_username:data.username,p_name:data.displayName,p_subject:data.subject,p_title:data.title,p_year:data.curriculumYear});
    if (result.error) {
      const failure=result.error;
      // Never delete a login if the atomic RPC has already committed.
      const check=await db.from("subject_teachers").select("id").eq("auth_user_id",created.user.id).maybeSingle();
      if(!check.error&&check.data)return {ok:true};
      if(!check.error){
        const cleanup=await admin.auth.admin.deleteUser(created.user.id);
        if(cleanup.error)console.error("[subject teacher provisioning] authentication cleanup failed",cleanup.error.code);
      }
      const ref=crypto.randomUUID().slice(0,8);
      console.error("[subject teacher provisioning]",{ref,code:failure.code,message:failure.message});
      if(failure.code==="23505")throw new Error("This teacher username already exists. Choose another username.");
      if(failure.code==="PGRST202"||failure.code==="42883"||failure.code==="42P01"||failure.code==="42703")throw new Error("Teacher database schema is not ready. Apply migrations and restart PostgREST. Reference: "+ref);
      if(failure.code==="23514")throw new Error("Teacher or workspace settings violate a database constraint. Reference: "+ref);
      throw new Error("Could not save teacher. Database error "+(failure.code||"unknown")+". Reference: "+ref);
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
    const { adminClient, publicClient, checkRateLimit, recordAttempt, decodeJwt } = await import("./security.server");
    const admin = await adminClient();
    const ip = getRequest()?.headers.get("cf-connecting-ip") ?? getRequest()?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    await checkRateLimit(admin, "teacher", "subject:" + data.username, ip);
    const fail = async () => {
      await recordAttempt(admin, "teacher", "subject:" + data.username, ip, false);
      throw new Error("Wrong username or password.");
    };
    const row = await (await subjectDb()).from("subject_teachers").select("id,auth_user_id,enabled,subject,credential_epoch").eq("username", data.username).maybeSingle();
    if (row.error || !row.data?.enabled) return fail();
    const { data: user } = await admin.auth.admin.getUserById(row.data.auth_user_id as string);
    if (!user.user?.email) return fail();
    const { data: auth, error } = await publicClient().auth.signInWithPassword({ email: user.user.email, password: data.password });
    if (error || !auth.session) return fail();
    const claims=decodeJwt(auth.session.access_token);
    const registered=await (await subjectDb()).rpc("register_subject_teacher_session",{p_teacher:row.data.id,p_epoch:row.data.credential_epoch,p_session:String(claims["session_id"])});
    if(registered.error)return fail();
    await recordAttempt(admin, "teacher", "subject:" + data.username, ip, true);
    return { access_token: auth.session.access_token, refresh_token: auth.session.refresh_token, subject: row.data.subject === "english" ? "english" as const : "history" as const };
  });

export const createSubjectWorkspace = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ teacherId: id, subject: subjectType, title: z.string().trim().min(1).max(100), curriculumYear: z.number().int().min(2020).max(2100) }).parse(d))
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
    const student = await db.from("students").select("id").eq("username", data.username).eq("subject_only",true).is("deleted_at", null).maybeSingle();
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
    const byId=new Map((questions.data??[]).map(q=>[q.id,q]));
    const missing=[...new Set((attempts.data??[]).map(a=>a.question_id as string))].filter(id=>!byId.has(id));
    for(let i=0;i<missing.length;i+=40){
      const ids=missing.slice(i,i+40);
      const extra=await db.from("subject_questions").select(actor.role==="student"?publicQuestionFields:"*").eq("workspace_id",data.workspaceId).in("id",ids);
      if(extra.error)throw new Error(extra.error.message);
      for(const row of extra.data??[])byId.set(row.id,row);
    }
    const roster = actor.role === "student" ? null : await db.from("subject_enrollments").select("student_id,active,students!inner(username,first_name,last_name,subject_only)").eq("workspace_id", data.workspaceId).eq("students.subject_only",true).limit(200);
    if (roster?.error) throw new Error(roster.error.message);
    return { role: actor.role, questions: [...byId.values()] as unknown as (SubjectQuestion | TeacherQuestion)[], attempts: (attempts.data ?? []) as SubjectAttempt[], roster: (roster?.data ?? []) as unknown as SubjectEnrollment[] };
  });

export const publishSubjectQuestion = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => subjectQuestionSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { scopedWorkspace } = await import("./subjects.server");
    const { db,workspace } = await scopedWorkspace(context, data.workspaceId, true);
    if ((workspace.subject === "english") !== (data.strand === "english")) throw new Error("Wrong subject");
    const result = await db.from("subject_questions").insert({ workspace_id: data.workspaceId, strand: data.strand, topic: data.topic, kind: data.kind, prompt: data.prompt, source_text: data.sourceText, source_reference: data.sourceReference, options: data.options, answer_key: data.answer, explanation: data.explanation, exam_only: data.examOnly, media_id:data.mediaId??null });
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

export const createSubjectStudent = createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspaceInput.extend({username,firstName:z.string().trim().min(1).max(80),lastName:z.string().trim().min(1).max(80)}).parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db}=await scopedWorkspace(context,data.workspaceId,true);
    const {adminClient,randomPassword,randomToken,sha256,audit}=await import("./security.server");
    const admin=await adminClient();
    const existing=await db.from("students").select("id").eq("username",data.username).maybeSingle();
    if(existing.error)throw new Error("Could not check username.");
    if(existing.data)throw new Error("Username already exists. Choose another username.");
    const {data:auth,error}=await admin.auth.admin.createUser({email:"subject-student-"+randomToken(24).toLowerCase()+"@accounts.local",password:randomPassword(),email_confirm:true});
    if(error||!auth.user)throw new Error("Could not create student.");
    const key=data.username+"@"+randomToken(40);
    const result=await db.rpc("create_subject_student",{p_workspace:data.workspaceId,p_actor:context.userId,p_auth_user:auth.user.id,p_first:data.firstName,p_last:data.lastName,p_username:data.username,p_key_hash:sha256(key),p_key_hint:key.slice(-4)});
    if(result.error||!result.data){
      await admin.auth.admin.deleteUser(auth.user.id);
      throw new Error(result.error?.message??"Could not save student.");
    }
    await audit(admin,{actor_type:"teacher",actor_id:context.userId,action:"subject_student_created",entity_type:"student",entity_id:String(result.data),summary:"Created a subject-only student"});
    return {key};
  });

export const setSubjectEnrollmentActive=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspaceInput.extend({studentId:id,active:z.boolean()}).parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db}=await scopedWorkspace(context,data.workspaceId,true);
    // Restricted teachers can change an existing enrollment in their own
    // workspace, not search or add another teacher's students.
    const r=await db.from("subject_enrollments").update({active:data.active}).eq("workspace_id",data.workspaceId).eq("student_id",data.studentId).select("student_id").single();
    if(r.error)throw new Error("Enrollment unavailable.");
    return {ok:true};
  });

export const endSubjectSession=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .handler(async({context})=>{
    const {subjectActor,subjectDb}=await import("./subjects.server");
    const actor=await subjectActor(context);
    if(actor.role==="owner")return {ok:true};
    const claims=context.claims as Record<string,unknown>;
    const sessionId=claims["session_id"];
    if(typeof sessionId!=="string")throw new Error("Session unavailable.");
    if(actor.role==="teacher"){
      const result=await (await subjectDb()).from("subject_teacher_sessions").update({revoked_at:new Date().toISOString()}).eq("teacher_id",actor.teacherId).eq("auth_session_id",sessionId).is("revoked_at",null);
      if(result.error)throw new Error(result.error.message);
      return {ok:true};
    }
    const r=await (await subjectDb()).from("student_sessions").update({revoked_at:new Date().toISOString(),last_seen_at:new Date().toISOString()}).eq("student_id",actor.studentId).eq("auth_session_id",sessionId).is("revoked_at",null);
    if(r.error)throw new Error(r.error.message);
    return {ok:true};
  });

export const rotateSubjectStudentKey=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspaceInput.extend({studentId:id}).parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db}=await scopedWorkspace(context,data.workspaceId,true);
    const member=await db.from("subject_enrollments").select("student_id,students!inner(username,subject_only)").eq("workspace_id",data.workspaceId).eq("student_id",data.studentId).eq("active",true).eq("students.subject_only",true).maybeSingle();
    const profile=member.data?.students as unknown as {username:string}|null;
    if(member.error||!profile?.username)throw new Error("Student unavailable.");
    const {randomToken,sha256}=await import("./security.server");
    const key=profile.username+"@"+randomToken(40);
    const result=await db.rpc("rotate_subject_student_key",{p_workspace:data.workspaceId,p_actor:context.userId,p_student:data.studentId,p_key_hash:sha256(key),p_key_hint:key.slice(-4)});
    if(result.error)throw new Error(result.error.message);
    return {key};
  });

export const resetSubjectTeacherPassword=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>z.object({teacherId:id,password:z.string().min(12).max(200)}).parse(d))
  .handler(async({context,data})=>{
    const {requireSubjectOwner,subjectDb}=await import("./subjects.server");
    await requireSubjectOwner(context);
    const db=await subjectDb();
    const reset=await db.rpc("begin_subject_teacher_reset",{p_actor:context.userId,p_teacher:data.teacherId});
    const row=Array.isArray(reset.data)?reset.data[0]:reset.data;
    if(reset.error||!row?.auth_user_id)throw new Error("Teacher unavailable.");
    const {adminClient,audit}=await import("./security.server");
    const admin=await adminClient();
    const changed=await admin.auth.admin.updateUserById(row.auth_user_id,{password:data.password});
    if(changed.error)throw new Error("Password reset failed. Account remains disabled; retry from administration.");
    if(row.previously_enabled){
      const restored=await db.from("subject_teachers").update({enabled:true}).eq("id",data.teacherId).eq("credential_epoch",row.credential_epoch).select("id").single();
      if(restored.error)throw new Error("Password changed, but account must be re-enabled manually.");
    }
    await audit(admin,{actor_type:"teacher",actor_id:context.userId,action:"subject_teacher_password_reset",entity_type:"subject_teacher",entity_id:data.teacherId,summary:"Reset scoped teacher password and revoked sessions"});
    return {ok:true};
  });

export const listSubjectQuestions=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>workspaceInput.extend({page:z.number().int().min(0).max(10000).default(0),search:z.string().max(200).default(""),strand:z.enum(["","az_history","world_history","english"]).default(""),section:z.enum(["all","questions","situations","exam_pool","practice_pool"]).default("all"),grade:z.number().int().min(1).max(12).optional(),period:z.string().max(100).default(""),status:z.enum(["all","active","archived"]).default("active")}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor,workspace}=await scopedWorkspace(context,data.workspaceId);
 const teacher=actor.role!=="student";const size=30;
 let q=db.from("subject_questions").select((teacher?"*":publicQuestionFields)+",subject_topics!inner(id,grade,period)",{count:"exact"}).eq("workspace_id",workspace.id).order("created_at",{ascending:false}).order("id",{ascending:false}).range(data.page*size,(data.page+1)*size-1);
 if(!teacher){if(data.section==="exam_pool")throw new Error("Forbidden");q=q.eq("active",true).eq("exam_only",false);}
 else if(data.section==="exam_pool")q=q.eq("active",true).eq("exam_only",true);
 else if(data.section==="practice_pool")q=q.eq("active",true).eq("exam_only",false);
 else if(data.status!=="all")q=q.eq("active",data.status==="active");
 if(data.strand)q=q.eq("strand",data.strand);
 if(data.grade)q=q.eq("subject_topics.grade",data.grade);
 const period=data.period.trim().replace(/[%_*(),."\\]/g," ").trim();if(period)q=q.ilike("subject_topics.period","%"+period+"%");
 if(workspace.subject==="history"){if(data.section==="questions")q=q.neq("kind","source_written");if(data.section==="situations")q=q.eq("kind","source_written");}
 if(data.search.trim()){
   // PostgREST logical-filter syntax: remove structural and wildcard characters
   // before interpolating user-controlled search text.
   const safe=data.search.trim().replace(/[%_*(),."\\]/g," ").replace(/\s+/g," ").trim();
   if(safe)q=q.or("prompt.ilike.*"+safe+"*,topic.ilike.*"+safe+"*");
 }
 const r=await q;if(r.error)throw new Error(r.error.message);
 const {hydrateSubjectQuestionMedia}=await import("./subject-media.server");
 return {rows:await hydrateSubjectQuestionMedia(db,workspace.id,(r.data??[]) as unknown as (SubjectQuestion|TeacherQuestion)[]),total:r.count??0,pageSize:size};
});
