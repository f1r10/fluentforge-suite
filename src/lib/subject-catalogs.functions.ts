import {createServerFn} from "@tanstack/react-start";
import {z} from "zod";
import {requireSupabaseAuth} from "@/integrations/supabase/auth-middleware";
import type {SubjectCatalog,CatalogItem} from "./subject-catalogs";
import type {SubjectQuestion} from "./subjects";
import type {SubjectLesson} from "./subject-learning";
const id=z.string().uuid(),scope=z.object({workspaceId:id}),catalog=scope.extend({catalogId:id});
const page=z.number().int().min(0).max(10000).default(0);
const search=z.string().trim().max(200).default("");
const visibility=z.enum(["draft","assigned","all"]);
const lessonFields="id,workspace_id,strand,topic,title,body,reference,timeline,position,material_kind,attachment_name,active";
const questionFields="id,workspace_id,strand,topic,topic_id,kind,prompt,source_text,source_reference,options,active,exam_only,media_id";
export const listSubjectCatalogs=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({page,search,archived:z.boolean().default(false)}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor}=await scopedWorkspace(context,data.workspaceId);
 const r=await db.rpc("subject_catalog_list",{p_workspace:data.workspaceId,p_student:actor.role==="student"?actor.studentId:null,p_search:data.search,p_archived:data.archived,p_offset:data.page*30,p_limit:30});
 if(r.error)throw new Error(r.error.message);return {...r.data,pageSize:30} as {rows:SubjectCatalog[];total:number;pageSize:number};
});
export const saveSubjectCatalog=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({catalogId:id.optional(),title:z.string().trim().min(1).max(150),description:z.string().trim().max(5000).default(""),visibility:visibility.default("draft")}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const row={title:data.title,description:data.description,visibility:data.visibility};
 const r=data.catalogId?await db.from("subject_catalogs").update(row).eq("workspace_id",data.workspaceId).eq("id",data.catalogId).select("id").single():await db.from("subject_catalogs").insert({...row,workspace_id:data.workspaceId}).select("id").single();
 if(r.error||!r.data)throw new Error(r.error?.message??"Catalog unavailable.");return {id:r.data.id as string};
});
export const archiveSubjectCatalog=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>catalog.extend({archived:z.boolean()}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_catalogs").update({archived_at:data.archived?new Date().toISOString():null}).eq("workspace_id",data.workspaceId).eq("id",data.catalogId).select("id").single();
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const getSubjectCatalog=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>catalog.extend({page}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor}=await scopedWorkspace(context,data.workspaceId);
 const r=await db.rpc("subject_catalog_page",{p_workspace:data.workspaceId,p_catalog:data.catalogId,p_student:actor.role==="student"?actor.studentId:null,p_offset:data.page*30,p_limit:30});
 if(r.error||!r.data)throw new Error(r.error?.message??"Catalog unavailable.");
 const rows=r.data.items as CatalogItem[];
 const meta=await db.from("subject_catalogs").select("id,title,description,visibility,archived_at,created_at").eq("workspace_id",data.workspaceId).eq("id",data.catalogId).single();
 if(meta.error||!meta.data)throw new Error("Catalog unavailable.");
 const qIds=rows.flatMap(i=>i.question_id?[i.question_id]:[]),lIds=rows.flatMap(i=>i.lesson_id?[i.lesson_id]:[]);
 let questions:SubjectQuestion[]=[],lessons:SubjectLesson[]=[];
 if(qIds.length){
  let q=db.from("subject_questions").select(questionFields).eq("workspace_id",data.workspaceId).in("id",qIds);
  if(actor.role==="student")q=q.eq("active",true).eq("exam_only",false);
  const x=await q;if(x.error)throw new Error(x.error.message);
  const {hydrateSubjectQuestionMedia}=await import("./subject-media.server");
  questions=await hydrateSubjectQuestionMedia(db,data.workspaceId,(x.data??[]) as unknown as SubjectQuestion[]);
 }
 if(lIds.length){
  let q=db.from("subject_lessons").select(lessonFields).eq("workspace_id",data.workspaceId).in("id",lIds);
  if(actor.role==="student")q=q.eq("active",true);
  const x=await q;if(x.error)throw new Error(x.error.message);lessons=(x.data??[]) as unknown as SubjectLesson[];
 }
 let completedLessonIds:string[]=[];
 if(actor.role==="student"&&lIds.length){
  const completion=await db.from("subject_lesson_completion").select("lesson_id").eq("workspace_id",data.workspaceId).eq("student_id",actor.studentId).in("lesson_id",lIds);
  if(completion.error)throw new Error(completion.error.message);completedLessonIds=(completion.data??[]).map(r=>String(r.lesson_id));
 }
 return {completedLessonIds,catalog:meta.data as SubjectCatalog,items:rows.map(i=>({...i,question:questions.find(q=>q.id===i.question_id),lesson:lessons.find(l=>l.id===i.lesson_id)})).filter(i=>actor.role!=="student"||i.question||i.lesson),total:Number(r.data.total??0),pageSize:30};
});
export const listSubjectCatalogLessons=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({page,search}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 let q=db.from("subject_lessons").select("id,title,topic,strand,material_kind",{count:"exact"}).eq("workspace_id",data.workspaceId).eq("active",true).order("created_at",{ascending:false}).order("id").range(data.page*30,(data.page+1)*30-1);
 const safe=data.search.replace(/[%_*(),."\\]/g," ").trim();if(safe)q=q.or("title.ilike.*"+safe+"*,topic.ilike.*"+safe+"*");
 const r=await q;if(r.error)throw new Error(r.error.message);return {rows:(r.data??[]) as {id:string;title:string;topic:string;strand:string;material_kind:string}[],total:r.count??0,pageSize:30};
});
export const addSubjectCatalogItem=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>catalog.extend({kind:z.enum(["question","lesson"]),contentId:id}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.rpc("subject_catalog_add_item",{p_workspace:data.workspaceId,p_catalog:data.catalogId,p_actor:context.userId,p_kind:data.kind,p_content:data.contentId});
 if(r.error)throw new Error(r.error.message);return {id:String(r.data)};
});
export const removeSubjectCatalogItem=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>catalog.extend({itemId:id}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_catalog_items").delete().eq("workspace_id",data.workspaceId).eq("catalog_id",data.catalogId).eq("id",data.itemId);
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const moveSubjectCatalogItem=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>catalog.extend({itemId:id,direction:z.union([z.literal(-1),z.literal(1)])}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.rpc("subject_catalog_move_item",{p_workspace:data.workspaceId,p_catalog:data.catalogId,p_actor:context.userId,p_item:data.itemId,p_direction:data.direction});
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const getSubjectCatalogAssignments=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>catalog.extend({studentIds:z.array(id).max(40),groupIds:z.array(id).max(40)}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const [s,g]=await Promise.all([
  data.studentIds.length?db.from("subject_catalog_students").select("student_id").eq("workspace_id",data.workspaceId).eq("catalog_id",data.catalogId).in("student_id",data.studentIds):Promise.resolve({data:[],error:null}),
  data.groupIds.length?db.from("subject_catalog_groups").select("group_id").eq("workspace_id",data.workspaceId).eq("catalog_id",data.catalogId).in("group_id",data.groupIds):Promise.resolve({data:[],error:null})
 ]);
 if(s.error||g.error)throw new Error("Could not load assignments.");
 return {studentIds:(s.data??[]).map(r=>String(r.student_id)),groupIds:(g.data??[]).map(r=>String(r.group_id))};
});
export const setSubjectCatalogAssignment=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>catalog.extend({target:z.enum(["student","group"]),targetId:id,assigned:z.boolean()}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const c=await db.from("subject_catalogs").select("id").eq("workspace_id",data.workspaceId).eq("id",data.catalogId).is("archived_at",null).single();
 if(c.error||!c.data)throw new Error("Catalog unavailable.");
 const table=data.target==="student"?"subject_catalog_students":"subject_catalog_groups",column=data.target==="student"?"student_id":"group_id";
 if(data.assigned){
  const valid=data.target==="student"?await db.from("subject_enrollments").select("student_id,students!inner(subject_only,status,deleted_at)").eq("workspace_id",data.workspaceId).eq("student_id",data.targetId).eq("active",true).eq("students.subject_only",true).eq("students.status","active").is("students.deleted_at",null).maybeSingle():await db.from("subject_groups").select("id").eq("workspace_id",data.workspaceId).eq("id",data.targetId).is("archived_at",null).maybeSingle();
  if(valid.error||!valid.data)throw new Error("Assignment target unavailable.");
  const r=await db.from(table).upsert({workspace_id:data.workspaceId,catalog_id:data.catalogId,[column]:data.targetId},{onConflict:"catalog_id,"+column,ignoreDuplicates:true});
  if(r.error)throw new Error(r.error.message);
 }else{
  const r=await db.from(table).delete().eq("workspace_id",data.workspaceId).eq("catalog_id",data.catalogId).eq(column,data.targetId);
  if(r.error)throw new Error(r.error.message);
 }
 return {ok:true};
});
