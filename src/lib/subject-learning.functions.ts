import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { lessonSchema,MAX_SUBJECT_PDF_BYTES,type SubjectLesson,type TopicProgress } from "./subject-learning";

const id=z.string().uuid();
const workspace=z.object({workspaceId:id});
export const getSubjectLearning=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspace.parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db,actor}=await scopedWorkspace(context,data.workspaceId);
    let lessons=db.from("subject_lessons").select("id,workspace_id,strand,topic,title,body,reference,timeline,position,material_kind,attachment_name,active").eq("workspace_id",data.workspaceId).order("position").order("created_at").limit(500);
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
    let attachmentPath:string|null=null;
    if(data.attachment){
      if(data.materialKind!=="library")throw new Error("PDFs can only be attached to library materials.");
      const bytes=Buffer.from(data.attachment.base64,"base64");
      if(bytes.length>MAX_SUBJECT_PDF_BYTES||bytes.length<8||bytes.subarray(0,5).toString("ascii")!=="%PDF-")throw new Error("Choose a valid PDF up to 5 MiB.");
      attachmentPath="subjects/"+data.workspaceId+"/"+crypto.randomUUID()+".pdf";
      const stored=await db.storage.from("sources").upload(attachmentPath,bytes,{contentType:"application/pdf",upsert:false});
      if(stored.error)throw new Error(stored.error.message);
    }
    const r=await db.from("subject_lessons").insert({workspace_id:data.workspaceId,strand:data.strand,topic:data.topic,title:data.title,body:data.body,reference:data.reference,position:data.position,timeline:data.timeline,material_kind:data.materialKind,attachment_name:data.attachment?.name??null,attachment_path:attachmentPath});
    if(r.error){
      if(attachmentPath)await db.storage.from("sources").remove([attachmentPath]);
      throw new Error(r.error.message);
    }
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

export const getSubjectLessonFile=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
  .inputValidator(d=>workspace.extend({lessonId:id}).parse(d))
  .handler(async({context,data})=>{
    const {scopedWorkspace}=await import("./subjects.server");
    const {db,actor}=await scopedWorkspace(context,data.workspaceId);
    let query=db.from("subject_lessons").select("attachment_path,attachment_name").eq("workspace_id",data.workspaceId).eq("id",data.lessonId);
    if(actor.role==="student")query=query.eq("active",true);
    const r=await query.maybeSingle();
    if(r.error||!r.data?.attachment_path)throw new Error("Document unavailable.");
    const signed=await db.storage.from("sources").createSignedUrl(r.data.attachment_path as string,120,{download:r.data.attachment_name as string});
    if(signed.error||!signed.data?.signedUrl)throw new Error("Document unavailable.");
    return {url:signed.data.signedUrl};
  });
