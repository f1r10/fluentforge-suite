import {createServerFn} from "@tanstack/react-start";
import {z} from "zod";
import {requireSupabaseAuth} from "@/integrations/supabase/auth-middleware";
const id=z.string().uuid(),scope=z.object({workspaceId:id}),item=scope.extend({backupId:id});
const limit=50*1024*1024;
export type SubjectBackup={id:string;kind:"created"|"uploaded";status:"uploading"|"ready"|"failed";size_bytes:number;manifest:{rows:Record<string,number>;files:number;createdAt:string}|null;error:string|null;created_at:string;restored_at:string|null};
export const listSubjectBackups=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_backups").select("id,kind,status,size_bytes,manifest,error,created_at,restored_at").eq("workspace_id",data.workspaceId).order("created_at",{ascending:false}).limit(100);
 if(r.error)throw new Error(r.error.message);return (r.data??[]) as unknown as SubjectBackup[];
});
export const createSubjectBackup=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,workspace}=await scopedWorkspace(context,data.workspaceId,true);
 const {makeSubjectBackup}=await import("./subject-backup.server");
 const result=await makeSubjectBackup(db,workspace.id,context.userId,workspace.subject);
 const backupId=crypto.randomUUID(),path="subject-backups/"+workspace.id+"/"+backupId+".ffbackup.gz";
 const stored=await db.storage.from("backups").upload(path,result.bytes,{contentType:"application/gzip",upsert:false});if(stored.error)throw new Error(stored.error.message);
 const row=await db.from("subject_backups").insert({id:backupId,workspace_id:workspace.id,storage_path:path,kind:"created",status:"ready",size_bytes:result.bytes.length,manifest:result.manifest,checksum:result.checksum});
 if(row.error){await db.storage.from("backups").remove([path]);throw new Error(row.error.message);}
 return {backupId};
});
export const beginSubjectBackupUpload=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({sizeBytes:z.number().int().min(1).max(limit)}).parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const backupId=crypto.randomUUID(),path="subject-backups/"+data.workspaceId+"/"+backupId+".ffbackup.gz";
 const row=await db.from("subject_backups").insert({id:backupId,workspace_id:data.workspaceId,storage_path:path,kind:"uploaded",status:"uploading",size_bytes:data.sizeBytes});
 if(row.error)throw new Error(row.error.message);
 const signed=await db.storage.from("backups").createSignedUploadUrl(path);if(signed.error||!signed.data)throw new Error("Backup upload unavailable.");
 return {backupId,path,token:signed.data.token};
});
export const inspectSubjectBackup=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>item.parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,workspace}=await scopedWorkspace(context,data.workspaceId,true);
 const {readSubjectBackup,backupManifest,digest}=await import("./subject-backup.server");
 const r=await db.from("subject_backups").select("*").eq("workspace_id",workspace.id).eq("id",data.backupId).single();if(r.error||!r.data)throw new Error("Backup unavailable.");
 const object=await db.storage.from("backups").download(r.data.storage_path);if(object.error||!object.data||object.data.size!==Number(r.data.size_bytes)||object.data.size>limit)throw new Error("Backup file missing or size mismatch.");
 const bytes=Buffer.from(await object.data.arrayBuffer());
 const checksum=digest(bytes);if(r.data.checksum&&checksum!==r.data.checksum)throw new Error("Backup checksum mismatch.");
 const pkg=readSubjectBackup(bytes,workspace.id,workspace.subject);
 const manifest=backupManifest(pkg);
 const saved=await db.from("subject_backups").update({status:"ready",manifest,checksum}).eq("workspace_id",workspace.id).eq("id",data.backupId);if(saved.error)throw new Error(saved.error.message);
 return {manifest};
});
export const downloadSubjectBackup=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>item.parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_backups").select("storage_path").eq("workspace_id",data.workspaceId).eq("id",data.backupId).eq("status","ready").single();if(r.error||!r.data)throw new Error("Backup unavailable.");
 const filename="fluentforge-content-"+data.backupId+".ffbackup.gz";
 const signed=await db.storage.from("backups").createSignedUrl(r.data.storage_path,120,{download:filename});if(signed.error||!signed.data)throw new Error("Backup download unavailable.");
 return {url:signed.data.signedUrl,filename};
});
export const restoreSubjectBackup=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>item.parse(d)).handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,workspace}=await scopedWorkspace(context,data.workspaceId,true);
 const {readSubjectBackup,restoreSubjectBackupFiles,digest}=await import("./subject-backup.server");
 const r=await db.from("subject_backups").select("*").eq("workspace_id",workspace.id).eq("id",data.backupId).eq("status","ready").single();if(r.error||!r.data)throw new Error("Inspect backup before restoring.");
 const object=await db.storage.from("backups").download(r.data.storage_path);if(object.error||!object.data||object.data.size!==Number(r.data.size_bytes)||object.data.size>limit)throw new Error("Backup unavailable.");
 const bytes=Buffer.from(await object.data.arrayBuffer());if(digest(bytes)!==r.data.checksum)throw new Error("Backup checksum mismatch.");
 const pkg=readSubjectBackup(bytes,workspace.id,workspace.subject);
 await restoreSubjectBackupFiles(db,pkg);
 const restored=await db.rpc("subject_backup_restore",{p_workspace:workspace.id,p_actor:context.userId,p_snapshot:pkg.snapshot});if(restored.error)throw new Error(restored.error.message);
 const updated=await db.from("subject_backups").update({restored_at:new Date().toISOString()}).eq("workspace_id",workspace.id).eq("id",data.backupId);if(updated.error)throw new Error(updated.error.message);
 return restored.data as {inserted:number;existing:number};
});
