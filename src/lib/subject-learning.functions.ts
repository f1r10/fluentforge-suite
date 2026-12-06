import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { lessonSchema,type SubjectLesson,type TopicProgress } from "./subject-learning";

const id=z.string().uuid();
const workspace=z.object({workspaceId:id});
export const getSubjectLearning=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspace.parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db,actor}=await scopedWorkspace(context,data.workspaceId);
    let lessons=db.from("subject_lessons").select("*").eq("workspace_id",data.workspaceId).order("position").order("created_at").limit(500);
    let completion=db.from("subject_lesson_completion").select("lesson_id,student_id").eq("workspace_id",data.workspaceId);
    if(actor.role==="student"){
      lessons=lessons.eq("active",true);
      completion=completion.eq("student_id",actor.studentId);
    }
    const [l,c,stats]=await Promise.all([lessons,completion.limit(1000),db.rpc("subject_topic_progress",{p_workspace:data.workspaceId,p_student:actor.role==="student"?actor.studentId:null})]);
    if(l.error||c.error||stats.error)throw new Error(l.error?.message??c.error?.message??stats.error?.message??"Could not load learning materials");
    return {lessons:(l.data??[]) as SubjectLesson[],completion:(c.data??[]) as {lesson_id:string;student_id:string}[],progress:(stats.data??[]) as TopicProgress[]};
  });
export const publishSubjectLesson=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>lessonSchema.parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db}=await scopedWorkspace(context,data.workspaceId,true);
    const r=await db.from("subject_lessons").insert({workspace_id:data.workspaceId,strand:data.strand,topic:data.topic,title:data.title,body:data.body,reference:data.reference,position:data.position,timeline:data.timeline,material_kind:data.materialKind});
    if(r.error)throw new Error(r.error.message);
    return {ok:true};
  });
export const archiveSubjectLesson=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspace.extend({lessonId:id}).parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db}=await scopedWorkspace(context,data.workspaceId,true);
    const r=await db.from("subject_lessons").update({active:false}).eq("workspace_id",data.workspaceId).eq("id",data.lessonId).select("id").single();
    if(r.error)throw new Error(r.error.message);
    return {ok:true};
  });
export const completeSubjectLesson=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspace.extend({lessonId:id}).parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db,actor}=await scopedWorkspace(context,data.workspaceId);
    if(actor.role!=="student")throw new Error("Forbidden");
    const r=await db.rpc("complete_subject_lesson",{p_workspace:data.workspaceId,p_lesson:data.lessonId,p_student:actor.studentId});
    if(r.error)throw new Error(r.error.message);
    return {ok:true};
  });
