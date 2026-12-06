import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { answerSchema, type SubjectQuestion, type TeacherQuestion } from "./subjects";
import { examSchema, type SubjectExam, type SubjectExamAttempt, type ExamSession } from "./subject-exams";

const id = z.string().uuid();
const workspace = z.object({ workspaceId: id });
const attemptInput = workspace.extend({ attemptId: id });
function attemptRow(data: unknown): SubjectExamAttempt {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object" || !("id" in row)) throw new Error("Attempt unavailable");
  return row as SubjectExamAttempt;
}
const publicQuestions = "id,workspace_id,strand,topic,kind,prompt,source_text,source_reference,options,active,exam_only,media_id";

export const listSubjectExams = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => workspace.parse(d))
  .handler(async ({ context, data }) => {
    const { scopedWorkspace } = await import("./subjects.server");
    const { db, actor } = await scopedWorkspace(context, data.workspaceId);
    let exams = db.from("subject_exams").select("*").eq("workspace_id",data.workspaceId).order("created_at",{ascending:false}).limit(100);
    let attempts = db.from("subject_exam_attempts").select("*").eq("workspace_id",data.workspaceId).order("started_at",{ascending:false}).limit(200);
    if(actor.role !== "student") {
      const expired = await db.rpc("subject_exam_finalize_overdue", {p_workspace:data.workspaceId});
      if(expired.error) throw new Error(expired.error.message);
    }
    if(actor.role === "student") {
      exams = exams.eq("active",true);
      attempts = attempts.eq("student_id",actor.studentId);
    }
    const [e,a] = await Promise.all([exams,attempts]);
    if(e.error || a.error) throw new Error("Could not load exams");
    const examRows=(e.data??[]) as SubjectExam[];
    const attemptRows=(a.data??[]) as SubjectExamAttempt[];
    const reviewQuestions:TeacherQuestion[]=[];
    if(actor.role!=="student"){
      const used=new Set(attemptRows.map(a=>a.exam_id));
      const ids=[...new Set(examRows.filter(ex=>used.has(ex.id)).flatMap(ex=>ex.question_ids))];
      for(let i=0;i<ids.length;i+=40){
        const q=await db.from("subject_questions").select("*").eq("workspace_id",data.workspaceId).in("id",ids.slice(i,i+40));
        if(q.error)throw new Error(q.error.message);
        reviewQuestions.push(...(q.data??[]) as TeacherQuestion[]);
      }
    }
    return {exams:examRows,attempts:attemptRows,reviewQuestions};
  });

export const publishSubjectExam = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => examSchema.parse(d))
  .handler(async ({ context,data }) => {
    const { scopedWorkspace } = await import("./subjects.server");
    const { db } = await scopedWorkspace(context,data.workspaceId,true);
    const r = await db.from("subject_exams").insert({ workspace_id:data.workspaceId,title:data.title,mode:data.mode,duration_minutes:data.duration,question_ids:data.questionIds });
    if(r.error) throw new Error(r.error.message);
    return {ok:true};
  });

export const startSubjectExam = createServerFn({ method:"POST" }).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspace.extend({examId:id}).parse(d))
  .handler(async ({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db,actor}=await scopedWorkspace(context,data.workspaceId);
    if(actor.role!=="student") throw new Error("Forbidden");
    const r=await db.rpc("subject_exam_start",{p_workspace:data.workspaceId,p_exam:data.examId,p_student:actor.studentId});
    if(r.error || !r.data) throw new Error(r.error?.message ?? "Could not start exam");
    return {attemptId:attemptRow(r.data).id};
  });

export const getSubjectExamSession = createServerFn({ method:"POST" }).middleware([requireSupabaseAuth])
  .inputValidator(d=>attemptInput.parse(d))
  .handler(async ({context,data}):Promise<ExamSession>=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db,actor}=await scopedWorkspace(context,data.workspaceId);
    if(actor.role!=="student") throw new Error("Forbidden");
    const r=await db.rpc("subject_exam_finish",{p_workspace:data.workspaceId,p_attempt:data.attemptId,p_student:actor.studentId,p_only_expired:true});
    if(r.error || !r.data) throw new Error("Attempt unavailable");
    const attempt=attemptRow(r.data);
    const ex=await db.from("subject_exams").select("*").eq("workspace_id",data.workspaceId).eq("id",attempt.exam_id).single();
    if(ex.error || !ex.data) throw new Error("Exam unavailable");
    const exam=ex.data as SubjectExam;
    const q=await db.from("subject_questions").select(publicQuestions).eq("workspace_id",data.workspaceId).in("id",exam.question_ids);
    if(q.error) throw new Error(q.error.message);
    const byId=new Map((q.data ?? []).map(row=>[row.id,row as SubjectQuestion]));
    const questions=exam.question_ids.map(questionId=>byId.get(questionId));
    if(questions.some(row=>!row)) throw new Error("Exam question unavailable");
    const {hydrateSubjectQuestionMedia}=await import("./subject-media.server");
    return {attempt,exam,questions:await hydrateSubjectQuestionMedia(db,data.workspaceId,questions as SubjectQuestion[]),serverTime:new Date().toISOString()};
  });

export const saveSubjectExamAnswer = createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>attemptInput.extend({questionId:id,answer:answerSchema}).parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db,actor}=await scopedWorkspace(context,data.workspaceId);
    if(actor.role!=="student") throw new Error("Forbidden");
    const r=await db.rpc("subject_exam_save",{p_workspace:data.workspaceId,p_attempt:data.attemptId,p_student:actor.studentId,p_question:data.questionId,p_answer:data.answer});
    if(r.error) throw new Error(r.error.message);
    return {ok:true};
  });

export const finishSubjectExam = createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>attemptInput.parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db,actor}=await scopedWorkspace(context,data.workspaceId);
    if(actor.role!=="student") throw new Error("Forbidden");
    const r=await db.rpc("subject_exam_finish",{p_workspace:data.workspaceId,p_attempt:data.attemptId,p_student:actor.studentId,p_only_expired:false});
    if(r.error) throw new Error(r.error.message);
    return {ok:true};
  });

export const reviewSubjectExamAnswer = createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>attemptInput.extend({questionId:id,score:z.union([z.literal(0),z.literal(0.5),z.literal(1)]),feedback:z.string().trim().min(1).max(5000)}).parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db}=await scopedWorkspace(context,data.workspaceId,true);
    const r=await db.rpc("subject_exam_review",{p_workspace:data.workspaceId,p_attempt:data.attemptId,p_question:data.questionId,p_score:data.score,p_feedback:data.feedback});
    if(r.error) throw new Error(r.error.message);
    return {ok:true};
  });
