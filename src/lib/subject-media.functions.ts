import {createServerFn} from "@tanstack/react-start";
import {z} from "zod";
import {requireSupabaseAuth} from "@/integrations/supabase/auth-middleware";
import {MAX_SUBJECT_MEDIA_BYTES,subjectMediaMime,subjectMediaSignature,type SubjectMedia,type SubjectMediaMime} from "./subject-media";
const scope=z.object({workspaceId:z.string().uuid()});
const mediaInput=scope.extend({mediaId:z.string().uuid()});
export const listSubjectMedia=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({search:z.string().max(200).default(""),page:z.number().int().min(0).max(10000).default(0),kind:z.enum(["all","image","document"]).default("all"),archived:z.boolean().default(false)}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const {SUBJECT_MEDIA_FIELDS}=await import("./subject-media.server");
 const size=30;
 let q=db.from("subject_media").select(SUBJECT_MEDIA_FIELDS,{count:"exact"}).eq("workspace_id",data.workspaceId).eq("status","ready").order("created_at",{ascending:false}).order("id").range(data.page*size,(data.page+1)*size-1);
 q=data.archived?q.not("archived_at","is",null):q.is("archived_at",null);
 if(data.kind!=="all")q=q.eq("kind",data.kind);
 const safe=data.search.trim().replace(/[%_*(),."\\]/g," ").trim();
 if(safe)q=q.ilike("title","%"+safe+"%");
 const r=await q;if(r.error)throw new Error(r.error.message);
 return {rows:(r.data??[]) as unknown as SubjectMedia[],total:r.count??0,pageSize:size};
});
export const createSubjectMediaUpload=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({filename:z.string().trim().min(1).max(255),title:z.string().trim().min(1).max(200),sizeBytes:z.number().int().min(12).max(MAX_SUBJECT_MEDIA_BYTES),sourceReference:z.string().trim().max(1000).default("")}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const {SUBJECT_MEDIA_BUCKET}=await import("./subject-media.server");
 const mime=subjectMediaMime(data.filename);if(!mime)throw new Error("Choose PNG, JPEG, WebP or PDF.");
 const extension=mime==="application/pdf"?"pdf":mime==="image/jpeg"?"jpg":mime==="image/webp"?"webp":"png";
 const id=crypto.randomUUID(),path="subject-media/"+data.workspaceId+"/"+id+"."+extension;
 const row=await db.from("subject_media").insert({id,workspace_id:data.workspaceId,title:data.title,original_filename:data.filename,kind:mime==="application/pdf"?"document":"image",mime_type:mime,storage_path:path,size_bytes:data.sizeBytes,source_reference:data.sourceReference});
 if(row.error)throw new Error(row.error.message);
 const signed=await db.storage.from(SUBJECT_MEDIA_BUCKET).createSignedUploadUrl(path);
 if(signed.error||!signed.data){await db.from("subject_media").update({status:"failed"}).eq("workspace_id",data.workspaceId).eq("id",id);throw new Error("Could not authorize upload.");}
 return {mediaId:id,bucket:SUBJECT_MEDIA_BUCKET,path,token:signed.data.token,mime};
});
export const finalizeSubjectMediaUpload=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>mediaInput.parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const {SUBJECT_MEDIA_BUCKET}=await import("./subject-media.server");
 const r=await db.from("subject_media").select("*").eq("workspace_id",data.workspaceId).eq("id",data.mediaId).single();
 if(r.error||!r.data)throw new Error("Media unavailable.");
 const m=r.data;
 if(m.status==="ready")return {mediaId:data.mediaId};
 if(m.status!=="uploading"||Date.parse(m.expires_at)<Date.now())throw new Error("Upload expired.");
 const name=String(m.storage_path).split("/").at(-1)!,folder=String(m.storage_path).slice(0,-name.length-1);
 const objects=await db.storage.from(SUBJECT_MEDIA_BUCKET).list(folder,{search:name,limit:10});
 const object=objects.data?.find(o=>o.name===name);
 if(objects.error||!object||Number(object.metadata?.size)!==Number(m.size_bytes))throw new Error("Uploaded file missing or size mismatch.");
 const file=await db.storage.from(SUBJECT_MEDIA_BUCKET).download(m.storage_path);
 if(file.error||!file.data)throw new Error("Cannot verify media file.");
 const bytes=new Uint8Array(await file.data.arrayBuffer());
 if(bytes.length!==Number(m.size_bytes)||!subjectMediaSignature(bytes,m.mime_type as SubjectMediaMime)){
   await db.storage.from(SUBJECT_MEDIA_BUCKET).remove([m.storage_path]);
   await db.from("subject_media").update({status:"failed"}).eq("workspace_id",data.workspaceId).eq("id",data.mediaId).eq("status","uploading");
   throw new Error("File contents do not match the permitted media type.");
 }
 const ready=await db.from("subject_media").update({status:"ready"}).eq("workspace_id",data.workspaceId).eq("id",data.mediaId).eq("status","uploading").select("id").maybeSingle();
 if(ready.error)throw new Error(ready.error.message);
 return {mediaId:data.mediaId};
});
export const getSubjectMediaAccess=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>mediaInput.parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const {SUBJECT_MEDIA_BUCKET,SUBJECT_MEDIA_FIELDS}=await import("./subject-media.server");
 const row=await db.from("subject_media").select(SUBJECT_MEDIA_FIELDS+",storage_path").eq("workspace_id",data.workspaceId).eq("id",data.mediaId).eq("status","ready").single();
 if(row.error||!row.data)throw new Error("Media unavailable.");
 const signed=await db.storage.from(SUBJECT_MEDIA_BUCKET).createSignedUrl(row.data.storage_path,600);
 if(signed.error||!signed.data)throw new Error("Media unavailable.");
 const {storage_path:_,...metadata}=row.data;void _;
 return {media:metadata as unknown as SubjectMedia,url:signed.data.signedUrl};
});
export const setSubjectMediaArchived=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>mediaInput.extend({archived:z.boolean()}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const result=await db.from("subject_media").update({archived_at:data.archived?new Date().toISOString():null}).eq("workspace_id",data.workspaceId).eq("id",data.mediaId).eq("status","ready").select("id").single();
 if(result.error)throw new Error(result.error.message);return {ok:true};
});
