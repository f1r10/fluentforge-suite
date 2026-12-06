import {createServerFn} from "@tanstack/react-start";
import {z} from "zod";
import {requireSupabaseAuth} from "@/integrations/supabase/auth-middleware";
import type {SubjectTopic,SubjectGroup,SubjectGroupMember} from "./subject-organization";
import type {SubjectEnrollment} from "./subjects";
const id=z.string().uuid(),scope=z.object({workspaceId:id});
const strand=z.enum(["english","az_history","world_history"]);
const metadata=z.object({grade:z.number().int().min(1).max(12).nullable().default(null),period:z.string().trim().max(100).default(""),description:z.string().trim().max(2000).default("")});
const searchSchema=z.string().trim().max(200).default("");
const pageSchema=z.number().int().min(0).max(10000).default(0);
const sanitize=(s:string)=>s.replace(/[%_*(),."\\]/g," ").replace(/\s+/g," ").trim();
const topicFields="id,strand,name,parent_id,grade,period,description,archived_at,created_at";
const groupFields="id,name,description,archived_at,created_at";
export const listSubjectTopics=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({search:searchSchema,strand:z.enum(["","english","az_history","world_history"]).default(""),archived:z.boolean().default(false),page:pageSchema}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 let q=db.from("subject_topics").select(topicFields,{count:"exact"}).eq("workspace_id",data.workspaceId).order("name").order("id").range(data.page*40,(data.page+1)*40-1);
 q=data.archived?q.not("archived_at","is",null):q.is("archived_at",null);
 if(data.strand)q=q.eq("strand",data.strand);
 const search=sanitize(data.search);if(search)q=q.or("name.ilike.*"+search+"*,period.ilike.*"+search+"*");
 const r=await q;if(r.error)throw new Error(r.error.message);
 // Parent names are only metadata from this same workspace.
 const rows=(r.data??[]) as unknown as SubjectTopic[];
 const parents:SubjectTopic[]=[];
 let ids=[...new Set(rows.map(t=>t.parent_id).filter((x):x is string=>!!x))];
 for(let depth=0;ids.length&&depth<20;depth++){
  const result=await db.from("subject_topics").select(topicFields).eq("workspace_id",data.workspaceId).in("id",ids);
  if(result.error)throw new Error(result.error.message);
  const added=(result.data??[]) as unknown as SubjectTopic[];parents.push(...added);
  ids=[...new Set(added.map(t=>t.parent_id).filter((x):x is string=>!!x))].filter(x=>!parents.some(p=>p.id===x));
 }
 return {rows,parents,total:r.count??0,pageSize:40};
});
export const createSubjectTopic=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.merge(metadata).extend({name:z.string().trim().min(1).max(150),strand,parentId:id.nullable().default(null)}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,workspace}=await scopedWorkspace(context,data.workspaceId,true);
 if((workspace.subject==="english")!==(data.strand==="english"))throw new Error("Wrong subject.");
 const r=await db.from("subject_topics").insert({workspace_id:workspace.id,strand:data.strand,name:data.name,parent_id:data.parentId,grade:data.grade,period:data.period,description:data.description}).select("id").single();
 if(r.error||!r.data)throw new Error(r.error?.message??"Topic not created.");
 return {id:r.data.id as string};
});
export const updateSubjectTopic=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.merge(metadata).extend({topicId:id}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_topics").update({grade:data.grade,period:data.period,description:data.description}).eq("workspace_id",data.workspaceId).eq("id",data.topicId).select("id").single();
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const setSubjectTopicArchived=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({topicId:id,archived:z.boolean()}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_topics").update({archived_at:data.archived?new Date().toISOString():null}).eq("workspace_id",data.workspaceId).eq("id",data.topicId).select("id").single();
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const listSubjectGroups=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({search:searchSchema,archived:z.boolean().default(false),page:pageSchema}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 let q=db.from("subject_groups").select(groupFields,{count:"exact"}).eq("workspace_id",data.workspaceId).order("name").order("id").range(data.page*30,(data.page+1)*30-1);
 q=data.archived?q.not("archived_at","is",null):q.is("archived_at",null);
 const search=sanitize(data.search);if(search)q=q.ilike("name","%"+search+"%");
 const r=await q;if(r.error)throw new Error(r.error.message);
 return {rows:(r.data??[]) as unknown as SubjectGroup[],total:r.count??0,pageSize:30};
});
export const saveSubjectGroup=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({groupId:id.optional(),name:z.string().trim().min(1).max(120),description:z.string().trim().max(2000).default("")}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const row={name:data.name,description:data.description};
 const r=data.groupId?await db.from("subject_groups").update(row).eq("workspace_id",data.workspaceId).eq("id",data.groupId).select("id").single():await db.from("subject_groups").insert({...row,workspace_id:data.workspaceId}).select("id").single();
 if(r.error||!r.data)throw new Error(r.error?.message??"Group unavailable.");
 return {id:r.data.id as string};
});
export const setSubjectGroupArchived=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({groupId:id,archived:z.boolean()}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_groups").update({archived_at:data.archived?new Date().toISOString():null}).eq("workspace_id",data.workspaceId).eq("id",data.groupId).select("id").single();
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
export const listSubjectRoster=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({search:searchSchema,page:pageSchema,activeOnly:z.boolean().default(true)}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 let q=db.from("subject_enrollments").select("student_id,active,students!inner(username,first_name,last_name,subject_only,status,deleted_at)",{count:"exact"}).eq("workspace_id",data.workspaceId).eq("students.subject_only",true).is("students.deleted_at",null).order("student_id").range(data.page*40,(data.page+1)*40-1);
 if(data.activeOnly)q=q.eq("active",true).eq("students.status","active");
 const search=sanitize(data.search);if(search)q=q.or("username.ilike.*"+search+"*,first_name.ilike.*"+search+"*,last_name.ilike.*"+search+"*",{referencedTable:"students"});
 const r=await q;if(r.error)throw new Error(r.error.message);
 return {rows:(r.data??[]) as unknown as SubjectEnrollment[],total:r.count??0,pageSize:40};
});
export const getSubjectGroupMembers=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({groupId:id,page:pageSchema}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const group=await db.from("subject_groups").select(groupFields).eq("workspace_id",data.workspaceId).eq("id",data.groupId).single();
 if(group.error||!group.data)throw new Error("Group unavailable.");
 const rows=await db.from("subject_group_members").select("student_id,subject_enrollments!inner(active,students!inner(username,first_name,last_name,status))",{count:"exact"}).eq("workspace_id",data.workspaceId).eq("group_id",data.groupId).order("student_id").range(data.page*40,(data.page+1)*40-1);
 if(rows.error)throw new Error(rows.error.message);
 const members=(rows.data??[]).map(r=>{const enrollment=r.subject_enrollments as unknown as {active:boolean;students:SubjectGroupMember["students"]};return {student_id:r.student_id,active:enrollment.active,students:enrollment.students};}) as SubjectGroupMember[];
 return {group:group.data as SubjectGroup,members,total:rows.count??0,pageSize:40};
});
export const setSubjectGroupMember=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({groupId:id,studentId:id,member:z.boolean()}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=data.member?await db.from("subject_group_members").upsert({workspace_id:data.workspaceId,group_id:data.groupId,student_id:data.studentId},{onConflict:"group_id,student_id",ignoreDuplicates:true}):await db.from("subject_group_members").delete().eq("workspace_id",data.workspaceId).eq("group_id",data.groupId).eq("student_id",data.studentId);
 if(r.error)throw new Error(r.error.message);return {ok:true};
});
