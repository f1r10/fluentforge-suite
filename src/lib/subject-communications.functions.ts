import {createServerFn} from "@tanstack/react-start";
import {z} from "zod";
import {requireSupabaseAuth} from "@/integrations/supabase/auth-middleware";
const id=z.string().uuid(),scope=z.object({workspaceId:id}),page=z.number().int().min(0).max(10000).default(0);
const title=z.string().trim().min(1).max(200),body=z.string().trim().min(1).max(8000);
export type SubjectThread={id:string;student_id:string;title:string;status:"open"|"closed";updated_at:string;student?:string};
export type SubjectMessage={id:string;author_role:"teacher"|"student";body:string;created_at:string};
export type SubjectNotification={id:string;title:string;body:string;student_id:string|null;group_id:string|null;created_at:string;archived_at:string|null;read:boolean};
export const listSubjectThreads=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({page}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor}=await scopedWorkspace(context,data.workspaceId);
 let q=db.from("subject_threads").select("id,student_id,title,status,updated_at",{count:"exact"}).eq("workspace_id",data.workspaceId).order("updated_at",{ascending:false}).order("id").range(data.page*30,(data.page+1)*30-1);
 if(actor.role==="student")q=q.eq("student_id",actor.studentId);
 const r=await q;if(r.error)throw new Error(r.error.message);
 const rows=(r.data??[]) as SubjectThread[];
 if(actor.role!=="student"&&rows.length){
  const roster=await db.from("subject_enrollments").select("student_id,students!inner(first_name,last_name,username)").eq("workspace_id",data.workspaceId).in("student_id",[...new Set(rows.map(r=>r.student_id))]);
  if(roster.error)throw new Error(roster.error.message);
  for(const row of rows){const s=roster.data?.find(x=>x.student_id===row.student_id)?.students as unknown as {first_name:string;last_name:string;username:string}|undefined;row.student=s?s.first_name+" "+s.last_name+" @"+s.username:undefined;}
 }
 return {rows,total:r.count??0};
});
export const getSubjectThread=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({threadId:id,page}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor}=await scopedWorkspace(context,data.workspaceId);
 let q=db.from("subject_threads").select("id,student_id,title,status,updated_at").eq("workspace_id",data.workspaceId).eq("id",data.threadId);
 if(actor.role==="student")q=q.eq("student_id",actor.studentId);
 const thread=await q.single();if(thread.error||!thread.data)throw new Error("Thread unavailable.");
 const r=await db.from("subject_messages").select("id,author_role,body,created_at",{count:"exact"}).eq("workspace_id",data.workspaceId).eq("thread_id",data.threadId).order("created_at",{ascending:false}).order("id").range(data.page*50,(data.page+1)*50-1);
 if(r.error)throw new Error(r.error.message);return {thread:thread.data as SubjectThread,messages:(r.data??[]).reverse() as SubjectMessage[],total:r.count??0};
});
export const sendSubjectMessage=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({threadId:id.optional(),title:title.optional(),body}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor}=await scopedWorkspace(context,data.workspaceId);
 if(!data.threadId&&!data.title)throw new Error("Title required.");
 const r=await db.rpc("subject_send_message",{p_workspace:data.workspaceId,p_actor:context.userId,p_student:actor.role==="student"?actor.studentId:null,p_thread:data.threadId??null,p_title:data.title??"",p_body:data.body});
 if(r.error)throw new Error(r.error.message);return {threadId:String(r.data)};
});
export const closeSubjectThread=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({threadId:id,closed:z.boolean()}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_threads").update({status:data.closed?"closed":"open",updated_at:new Date().toISOString()}).eq("workspace_id",data.workspaceId).eq("id",data.threadId).select("id").single();
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const listSubjectNotifications=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({page}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor}=await scopedWorkspace(context,data.workspaceId);
 const r=await db.rpc("subject_notification_page",{p_workspace:data.workspaceId,p_student:actor.role==="student"?actor.studentId:null,p_offset:data.page*30,p_limit:30});
 if(r.error)throw new Error(r.error.message);return r.data as {rows:SubjectNotification[];total:number;unread:number};
});
export const publishSubjectNotification=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({title,body,target:z.enum(["all","student","group"]),targetId:id.optional()}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 if(data.target!=="all"&&!data.targetId)throw new Error("Choose recipient.");
 if(data.target==="student"){const r=await db.from("subject_enrollments").select("student_id").eq("workspace_id",data.workspaceId).eq("student_id",data.targetId!).eq("active",true).single();if(r.error||!r.data)throw new Error("Student unavailable.");}
 if(data.target==="group"){const r=await db.from("subject_groups").select("id").eq("workspace_id",data.workspaceId).eq("id",data.targetId!).is("archived_at",null).single();if(r.error||!r.data)throw new Error("Group unavailable.");}
 const r=await db.from("subject_notifications").insert({workspace_id:data.workspaceId,title:data.title,body:data.body,student_id:data.target==="student"?data.targetId:null,group_id:data.target==="group"?data.targetId:null});
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const markSubjectNotificationRead=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({notificationId:id}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,actor}=await scopedWorkspace(context,data.workspaceId);
 if(actor.role!=="student")throw new Error("Forbidden");
 const visible=await db.rpc("subject_notification_visible",{p_workspace:data.workspaceId,p_notification:data.notificationId,p_student:actor.studentId});
 if(visible.error||visible.data!==true)throw new Error("Notification unavailable.");
 const r=await db.from("subject_notification_reads").upsert({workspace_id:data.workspaceId,notification_id:data.notificationId,student_id:actor.studentId},{onConflict:"notification_id,student_id",ignoreDuplicates:true});
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const archiveSubjectNotification=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({notificationId:id,archived:z.boolean()}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_notifications").update({archived_at:data.archived?new Date().toISOString():null}).eq("workspace_id",data.workspaceId).eq("id",data.notificationId).select("id").single();
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
