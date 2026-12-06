import type {SupabaseClient} from "@supabase/supabase-js";
import type {SubjectQuestion} from "./subjects";
import {MAX_SUBJECT_MEDIA_BYTES,subjectMediaSignature,type SubjectMediaMime} from "./subject-media";
export const SUBJECT_MEDIA_BUCKET="sources";
export const SUBJECT_MEDIA_FIELDS="id,title,original_filename,kind,mime_type,size_bytes,source_reference,created_at,archived_at";
export async function createScopedMediaFromBytes(db:SupabaseClient,workspaceId:string,input:{title:string;filename:string;mime:SubjectMediaMime;bytes:Uint8Array;sourceReference:string}){
 if(input.bytes.length>MAX_SUBJECT_MEDIA_BYTES||!subjectMediaSignature(input.bytes,input.mime))throw new Error("Invalid media file.");
 const id=crypto.randomUUID();
 const extension=input.mime==="application/pdf"?"pdf":input.mime==="image/jpeg"?"jpg":input.mime==="image/webp"?"webp":"png";
 const path="subject-media/"+workspaceId+"/"+id+"."+extension;
 const saved=await db.storage.from(SUBJECT_MEDIA_BUCKET).upload(path,Buffer.from(input.bytes),{contentType:input.mime,upsert:false});
 if(saved.error)throw new Error(saved.error.message);
 const inserted=await db.from("subject_media").insert({id,workspace_id:workspaceId,title:input.title.slice(0,200),original_filename:input.filename.slice(0,255),kind:input.mime==="application/pdf"?"document":"image",mime_type:input.mime,storage_path:path,size_bytes:input.bytes.length,status:"ready",source_reference:input.sourceReference}).select("id").single();
 if(inserted.error||!inserted.data){await db.storage.from(SUBJECT_MEDIA_BUCKET).remove([path]);throw new Error(inserted.error?.message??"Could not save media.");}
 return {mediaId:id};
}
export async function hydrateSubjectQuestionMedia<T extends SubjectQuestion>(db:SupabaseClient,workspaceId:string,questions:T[]):Promise<T[]>{
 const ids=[...new Set(questions.map(q=>q.media_id).filter((id):id is string=>typeof id==="string"&&!!id))];
 if(!ids.length)return questions;
 const media=new Map<string,{url:string|null;name:string}>();
 for(let i=0;i<ids.length;i+=40){
   const rows=await db.from("subject_media").select("id,title,storage_path").eq("workspace_id",workspaceId).eq("kind","image").eq("status","ready").in("id",ids.slice(i,i+40));
   if(rows.error)throw new Error(rows.error.message);
   await Promise.all((rows.data??[]).map(async r=>{
     const result=await db.storage.from(SUBJECT_MEDIA_BUCKET).createSignedUrl(r.storage_path,600);
     media.set(r.id,{url:result.data?.signedUrl??null,name:r.title});
   }));
 }
 return questions.map(q=>{const m=q.media_id?media.get(q.media_id):undefined;return m?{...q,image_url:m.url,image_name:m.name}:q;});
}
