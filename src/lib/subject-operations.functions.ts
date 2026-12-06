import {createServerFn} from "@tanstack/react-start";
import {z} from "zod";
import {requireSupabaseAuth} from "@/integrations/supabase/auth-middleware";
import {csvRows,type AnalyticsReport,type MonitorReport,type TrashRow,type AuditRow} from "./subject-operations";
const id=z.string().uuid(),scope=z.object({workspaceId:id}),page=z.number().int().min(0).max(10000).default(0);
const trashKind=z.enum(["question","lesson","exam","media","topic","group","catalog","notification"]);
const monitorStatus=z.enum(["all","running","submitted","overdue","review"]);
export const getSubjectAnalytics=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({page,days:z.number().int().min(1).max(3650).default(30),groupId:id.optional()}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor}=await scopedWorkspace(context,data.workspaceId);
 const r=await db.rpc("subject_analytics",{p_workspace:data.workspaceId,p_student:actor.role==="student"?actor.studentId:null,p_group:actor.role==="student"?null:data.groupId??null,p_days:data.days,p_offset:data.page*40,p_limit:40});
 if(r.error)throw new Error(r.error.message);return r.data as AnalyticsReport;
});
export const getSubjectMonitor=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({page,status:monitorStatus.default("all")}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const finalized=await db.rpc("subject_exam_finalize_overdue",{p_workspace:data.workspaceId});
 if(finalized.error)throw new Error(finalized.error.message);
 const r=await db.rpc("subject_monitor_page",{p_workspace:data.workspaceId,p_status:data.status,p_offset:data.page*40,p_limit:40});
 if(r.error)throw new Error(r.error.message);return r.data as MonitorReport;
});
export const archiveSubjectExam=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({examId:id}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_exams").update({active:false}).is("self_student_id",null).eq("workspace_id",data.workspaceId).eq("id",data.examId).select("id").single();
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const listSubjectTrash=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({page,kind:z.union([trashKind,z.literal("all")]).default("all")}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.rpc("subject_trash_page",{p_workspace:data.workspaceId,p_kind:data.kind,p_offset:data.page*40,p_limit:40});
 if(r.error)throw new Error(r.error.message);return r.data as {rows:TrashRow[];total:number};
});
export const restoreSubjectTrash=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({kind:trashKind,entityId:id}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 if(data.kind==="question"||data.kind==="lesson"||data.kind==="exam"){
 const r=await db.rpc("subject_restore_content",{p_workspace:data.workspaceId,p_actor:context.userId,p_kind:data.kind,p_id:data.entityId});
 if(r.error)throw new Error(r.error.message);return {restoredId:String(r.data)};
 }
 const table={media:"subject_media",topic:"subject_topics",group:"subject_groups",catalog:"subject_catalogs",notification:"subject_notifications"}[data.kind];
 const r=await db.from(table).update({archived_at:null}).eq("workspace_id",data.workspaceId).eq("id",data.entityId).not("archived_at","is",null).select("id").single();
 if(r.error||!r.data)throw new Error("Archived item unavailable.");return {restoredId:data.entityId};
});
export const listSubjectAudit=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({page,entity:z.string().regex(/^[a-z_]*$/).max(80).default("")}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 let q=db.from("subject_audit").select("id,entity_type,entity_id,action,created_at",{count:"exact"}).eq("workspace_id",data.workspaceId).order("id",{ascending:false}).range(data.page*50,(data.page+1)*50-1);
 if(data.entity)q=q.eq("entity_type",data.entity);
 const r=await q;if(r.error)throw new Error(r.error.message);return {rows:(r.data??[]) as AuditRow[],total:r.count??0};
});
export const updateSubjectWorkspaceSettings=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({title:z.string().trim().min(1).max(100),curriculumYear:z.number().int().min(2020).max(2100)}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_workspaces").update({title:data.title,curriculum_year:data.curriculumYear}).eq("id",data.workspaceId).select("id").single();
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
const exportType=z.enum(["questions","students","practice","exams","lessons","audit"]);
const exportSpec={
 questions:{table:"subject_questions",fields:"id,strand,topic,kind,prompt,options,source_text,source_reference,answer_key,explanation,exam_only,active,media_id,created_at"},
 students:{table:"subject_enrollments",fields:"student_id,active,created_at,students!inner(username,first_name,last_name,subject_only,status)"},
 practice:{table:"subject_attempts",fields:"id,student_id,question_id,submitted_answer,score,feedback,created_at,reviewed_at"},
 exams:{table:"subject_exam_attempts",fields:"id,student_id,exam_id,started_at,deadline_at,submitted_at,answers,grades,feedback"},
 lessons:{table:"subject_lessons",fields:"id,strand,topic,title,body,reference,timeline,material_kind,active,attachment_name,created_at"},
 audit:{table:"subject_audit",fields:"id,entity_type,entity_id,action,created_at"}
} as const;
export const exportSubjectReport=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({type:exportType,format:z.enum(["csv","json"]).default("csv")}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,workspace}=await scopedWorkspace(context,data.workspaceId,true);
 const spec=exportSpec[data.type],rows:Record<string,unknown>[]=[];
 const maximum=20000;
 for(let offset=0;offset<=maximum;offset+=500){
 let query=db.from(spec.table).select(spec.fields).eq("workspace_id",data.workspaceId).order(data.type==="students"?"student_id":"id").range(offset,offset+499);
 if(data.type==="students")query=query.eq("students.subject_only",true);
 const r=await query;if(r.error)throw new Error(r.error.message);
 const batch=(r.data??[]) as unknown as Record<string,unknown>[];
 if(data.type==="students"){for(const row of batch){const student=row.students as Record<string,unknown>|null;delete row.students;Object.assign(row,{username:student?.username,first_name:student?.first_name,last_name:student?.last_name,status:student?.status});}}
 rows.push(...batch);
 if(rows.length>maximum)throw new Error("Report exceeds 20,000 rows. Export a smaller dataset or ask the administrator for a database backup.");
 if(batch.length<500)break;
 }
 const keys=data.type==="students"?["student_id","active","created_at","username","first_name","last_name","status"]:spec.fields.split(",");
 const content=data.format==="csv"?csvRows(keys,rows.map(r=>keys.map(k=>r[k]))):JSON.stringify({subject:workspace.subject,workspace:workspace.title,exportedAt:new Date().toISOString(),type:data.type,rows},null,2);
 if(Buffer.byteLength(content,"utf8")>25*1024*1024)throw new Error("Report exceeds 25 MiB.");
 return {filename:"fluentforge-"+workspace.subject+"-"+data.type+"-"+new Date().toISOString().slice(0,10)+"."+data.format,content,count:rows.length};
});
