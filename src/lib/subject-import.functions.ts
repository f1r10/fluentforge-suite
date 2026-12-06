import {createServerFn} from "@tanstack/react-start";
import {z} from "zod";
import {requireSupabaseAuth} from "@/integrations/supabase/auth-middleware";
import {MAX_SUBJECT_IMPORT_BYTES,MAX_SUBJECT_IMPORT_ROWS,validSubjectImportName,importStrand,importDraftSchema,normalizeImportCandidates,readyImportRows,type ImportCandidate,type ImportDraft,type ImportJob} from "./subject-import";
const scope=z.object({workspaceId:z.string().uuid()});
const jobInput=scope.extend({jobId:z.string().uuid()});
const reviewInput=jobInput.extend({revision:z.number().int().min(0),drafts:z.array(importDraftSchema).max(MAX_SUBJECT_IMPORT_ROWS)});
const publicFields="id,original_filename,size_bytes,strand,topic,status,progress,extraction_method,error,created_at,revision,imported_count,duplicate_count";
const bucket="sources";
export const createSubjectImportUpload=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.extend({filename:z.string().trim().min(1).max(255).refine(validSubjectImportName),sizeBytes:z.number().int().min(1).max(MAX_SUBJECT_IMPORT_BYTES),strand:importStrand,topic:z.string().trim().min(1).max(150),forceOcr:z.boolean().default(false),ocrLanguage:z.enum(["aze","eng","aze+eng","aze+eng+rus+tur","rus","tur"]).default("aze+eng+rus+tur")}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,workspace}=await scopedWorkspace(context,data.workspaceId,true);
 if((workspace.subject==="english")!==(data.strand==="english"))throw new Error("Wrong subject.");
 const ext=data.filename.split(".").at(-1)!.toLowerCase();
 const id=crypto.randomUUID();const path="subject-imports/"+workspace.id+"/"+id+"."+ext;
 const inserted=await db.from("subject_import_jobs").insert({id,workspace_id:workspace.id,original_filename:data.filename,storage_path:path,size_bytes:data.sizeBytes,strand:data.strand,topic:data.topic,force_ocr:data.forceOcr,ocr_language:data.ocrLanguage});
 if(inserted.error)throw new Error(inserted.error.message);
 const signed=await db.storage.from(bucket).createSignedUploadUrl(path);
 if(signed.error||!signed.data){await db.from("subject_import_jobs").update({status:"failed",error:"Could not authorize upload"}).eq("id",id);throw new Error("Could not authorize upload.");}
 return {jobId:id,bucket,path,token:signed.data.token};
});
export const startSubjectImport=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>jobInput.parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,workspace}=await scopedWorkspace(context,data.workspaceId,true);
 const row=await db.from("subject_import_jobs").select("*").eq("workspace_id",workspace.id).eq("id",data.jobId).maybeSingle();
 if(row.error||!row.data)throw new Error("Import unavailable.");
 const j=row.data;
 if(j.status!=="uploading")return {jobId:data.jobId};
 if(Date.parse(j.expires_at)<Date.now())throw new Error("Upload expired. Start a new import.");
 const name=String(j.storage_path).split("/").at(-1)!;
 const folder=String(j.storage_path).slice(0,-name.length-1);
 const objects=await db.storage.from(bucket).list(folder,{search:name,limit:10});
 const object=objects.data?.find(o=>o.name===name);
 if(objects.error||!object||Number(object.metadata?.size)!==Number(j.size_bytes))throw new Error("Uploaded file missing or size mismatch.");
 const claimed=await db.from("subject_import_jobs").update({status:"starting"}).eq("workspace_id",workspace.id).eq("id",j.id).eq("status","uploading").select("id").maybeSingle();
 if(claimed.error)throw new Error(claimed.error.message);
 if(!claimed.data)return {jobId:j.id as string};
 try{
   const signed=await db.storage.from(bucket).createSignedUrl(j.storage_path,60*60);
   if(signed.error||!signed.data)throw new Error("Could not authorize document processing.");
   const {getProcessingService}=await import("./processing.service");
   const result=await getProcessingService().submitDocumentImport({sourceFileId:j.id,sourceUrl:signed.data.signedUrl,filename:j.original_filename,mimeType:null,profile:{expected_content:"questions",learning_language:workspace.subject==="history"?"az":"en",history_booklet:workspace.subject==="history",force_ocr:j.force_ocr===true,ocr_language:j.ocr_language},mode:"review"});
   if(result.status==="not_implemented"||!result.jobId)throw new Error("Document processing service unavailable.");
   const saved=await db.from("subject_import_jobs").update({status:"queued",processor_job_id:result.jobId}).eq("workspace_id",workspace.id).eq("id",j.id);
   if(saved.error)throw new Error(saved.error.message);
   return {jobId:j.id as string};
 }catch(error){await db.from("subject_import_jobs").update({status:"failed",error:error instanceof Error?error.message.slice(0,1000):"Processing failed"}).eq("workspace_id",workspace.id).eq("id",j.id);throw new Error("Could not start document processing.");}
});
export const listSubjectImports=createServerFn({method:"GET"}).middleware([requireSupabaseAuth])
.inputValidator(d=>scope.parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_import_jobs").select(publicFields).eq("workspace_id",data.workspaceId).order("created_at",{ascending:false}).limit(100);
 if(r.error)throw new Error(r.error.message);return (r.data??[]) as unknown as ImportJob[];
});
export const syncSubjectImport=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>jobInput.parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const find=()=>db.from("subject_import_jobs").select(publicFields+",processor_job_id,candidates,review,expires_at").eq("workspace_id",data.workspaceId).eq("id",data.jobId).single();
 let r=await find();if(r.error||!r.data)throw new Error("Import unavailable.");
 let j=r.data as unknown as ImportJob&{processor_job_id:string|null;candidates:ImportCandidate[];review:ImportDraft[]|null;expires_at:string};
 if(j.status==="starting"&&Date.parse(j.expires_at)<Date.now()){
   const failed=await db.from("subject_import_jobs").update({status:"failed",error:"Import startup interrupted. Upload again."}).eq("workspace_id",data.workspaceId).eq("id",data.jobId).eq("status","starting");
   if(failed.error)throw new Error(failed.error.message);
   r=await find();if(r.error||!r.data)throw new Error("Import unavailable.");j=r.data as unknown as typeof j;
 }
 if(["queued","processing"].includes(j.status)&&j.processor_job_id){
   const {getProcessingService}=await import("./processing.service");
   const result=await getProcessingService().getImportStatus(j.processor_job_id);
   let update:Record<string,unknown>={progress:Math.min(100,Math.max(0,Math.round(result.progress??0))),extraction_method:result.extractionMethod??null};
   if(result.status==="completed"||result.status==="needs_review"){
     try{
       const candidates=normalizeImportCandidates(result.items??[],{strand:j.strand,topic:j.topic,filename:j.original_filename});
       update={...update,status:"review",progress:100,candidates};
     }catch(error){update={...update,status:"failed",error:error instanceof Error?error.message:"Candidate conversion failed"};}
   }else if(result.status==="failed"||result.status==="not_implemented")update={...update,status:"failed",error:"Document extraction failed. Check file format or processing logs."};
   else update.status=result.status==="queued"?"queued":"processing";
   const saved=await db.from("subject_import_jobs").update(update).eq("workspace_id",data.workspaceId).eq("id",data.jobId).in("status",["queued","processing"]);
   if(saved.error)throw new Error(saved.error.message);
   r=await find();if(r.error||!r.data)throw new Error("Import unavailable.");
   j=r.data as unknown as typeof j;
 }
 const {processor_job_id:_,candidates,review,expires_at:_expiry,...job}=j;void _;void _expiry;
 return {job,candidates,drafts:review??candidates.map(c=>c.draft)};
});
export const saveSubjectImportReview=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>reviewInput.parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_import_jobs").select("candidates").eq("workspace_id",data.workspaceId).eq("id",data.jobId).eq("status","review").single();
 if(r.error||!r.data)throw new Error("Import review unavailable.");
 const candidates=r.data.candidates as ImportCandidate[];
 if(data.drafts.length!==candidates.length||new Set(data.drafts.map(d=>d.index)).size!==candidates.length||data.drafts.some(d=>!candidates.some(c=>c.draft.index===d.index)))throw new Error("Review rows do not match document.");
 const updated=await db.from("subject_import_jobs").update({review:data.drafts,revision:data.revision+1}).eq("workspace_id",data.workspaceId).eq("id",data.jobId).eq("status","review").eq("revision",data.revision).select("revision").maybeSingle();
 if(updated.error||!updated.data)throw new Error("Review changed. Reload before saving.");
 return {revision:Number(updated.data.revision)};
});
export const commitSubjectImport=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>reviewInput.parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db,workspace}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_import_jobs").select("status,candidates,imported_count,duplicate_count").eq("workspace_id",workspace.id).eq("id",data.jobId).single();
 if(r.error||!r.data)throw new Error("Import unavailable.");
 if(r.data.status==="committed")return {inserted:Number(r.data.imported_count),duplicates:Number(r.data.duplicate_count)};
 const rows=readyImportRows(data.drafts,r.data.candidates as ImportCandidate[],workspace);
 const result=await db.rpc("commit_subject_import",{p_workspace:workspace.id,p_job:data.jobId,p_actor:context.userId,p_revision:data.revision,p_rows:rows});
 if(result.error)throw new Error(result.error.message);
 return result.data as {inserted:number;duplicates:number};
});
export const previewSubjectImportCrop=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>jobInput.extend({index:z.number().int().min(0).max(MAX_SUBJECT_IMPORT_ROWS-1)}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_import_jobs").select("storage_path,original_filename,candidates").eq("workspace_id",data.workspaceId).eq("id",data.jobId).eq("status","review").single();
 if(r.error||!r.data||!String(r.data.original_filename).toLowerCase().endsWith(".pdf"))throw new Error("PDF preview unavailable.");
 const item=(r.data.candidates as ImportCandidate[]).find(c=>c.draft.index===data.index);
 if(!item?.page)throw new Error("No source page for this candidate.");
 const signed=await db.storage.from(bucket).createSignedUrl(r.data.storage_path,120);
 if(signed.error||!signed.data)throw new Error("Document unavailable.");
 const {getProcessingService}=await import("./processing.service");
 const bytes=await getProcessingService().renderDocumentCrop({sourceUrl:signed.data.signedUrl,filename:r.data.original_filename,page:item.page,crop:item.crop??{x:0,y:0,width:1,height:1}});
 if(bytes.length>8*1024*1024)throw new Error("Preview exceeds size limit.");
 return {base64:Buffer.from(bytes).toString("base64")};
});

export const saveSubjectImportCropMedia=createServerFn({method:"POST"}).middleware([requireSupabaseAuth])
.inputValidator(d=>jobInput.extend({index:z.number().int().min(0).max(MAX_SUBJECT_IMPORT_ROWS-1),crop:z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1),width:z.number().positive().max(1),height:z.number().positive().max(1)}).refine(c=>c.x+c.width<=1.00001&&c.y+c.height<=1.00001).optional()}).parse(d))
.handler(async({context,data})=>{
 const {scopedWorkspace}=await import("./subjects.server");const {db}=await scopedWorkspace(context,data.workspaceId,true);
 const r=await db.from("subject_import_jobs").select("storage_path,original_filename,candidates").eq("workspace_id",data.workspaceId).eq("id",data.jobId).eq("status","review").single();
 if(r.error||!r.data||!String(r.data.original_filename).toLowerCase().endsWith(".pdf"))throw new Error("PDF source unavailable.");
 const item=(r.data.candidates as ImportCandidate[]).find(c=>c.draft.index===data.index);
 if(!item?.page)throw new Error("Source page unavailable.");
 const signed=await db.storage.from(bucket).createSignedUrl(r.data.storage_path,120);
 if(signed.error||!signed.data)throw new Error("Source unavailable.");
 const {getProcessingService}=await import("./processing.service");
 const bytes=await getProcessingService().renderDocumentCrop({sourceUrl:signed.data.signedUrl,filename:r.data.original_filename,page:item.page,crop:data.crop??item.crop??{x:0,y:0,width:1,height:1}});
 const {createScopedMediaFromBytes}=await import("./subject-media.server");
 const label=r.data.original_filename+" · p. "+item.page+" · #"+(data.index+1);
 return createScopedMediaFromBytes(db,data.workspaceId,{title:label,filename:"source-crop.png",mime:"image/png",bytes,sourceReference:label});
});
