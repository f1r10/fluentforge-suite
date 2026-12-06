import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {gzipSync,gunzipSync} from "node:zlib";
import {z} from "zod";
import type {SupabaseClient} from "@supabase/supabase-js";
import {subjectMediaSignature,type SubjectMediaMime} from "./subject-media";
export const MAX_BACKUP_BYTES=50*1024*1024;
const MAX_EXPANDED=80*1024*1024;
const tables=["subject_topics","subject_media","subject_questions","subject_lessons","subject_exams","subject_groups","subject_catalogs","subject_catalog_items"] as const;
const rowSchema=z.record(z.string(),z.unknown());
const snapshotSchema=z.object({workspace_id:z.string().uuid(),subject:z.enum(["english","history"]),tables:z.object({subject_topics:z.array(rowSchema),subject_media:z.array(rowSchema),subject_questions:z.array(rowSchema),subject_lessons:z.array(rowSchema),subject_exams:z.array(rowSchema),subject_groups:z.array(rowSchema),subject_catalogs:z.array(rowSchema),subject_catalog_items:z.array(rowSchema)})});
type Snapshot=z.infer<typeof snapshotSchema>;
const fileSchema=z.object({path:z.string().max(512),mime:z.enum(["image/png","image/jpeg","image/webp","application/pdf"]),sha256:z.string().regex(/^[0-9a-f]{64}$/),base64:z.string().max(Math.ceil(20*1024*1024/3)*4).regex(/^[A-Za-z0-9+/]+={0,2}$/)});
const packageSchema=z.object({magic:z.literal("FLUENTFORGE_SUBJECT_CONTENT"),version:z.literal(1),createdAt:z.string(),snapshot:snapshotSchema,files:z.array(fileSchema).max(1000)});
type Package=z.infer<typeof packageSchema>;
function secret(){const key=process.env["APP_STORAGE_SECRET"]??process.env["SUPABASE_SERVICE_ROLE_KEY"];if(!key||key.length<32)throw new Error("Backup signing key unavailable.");return key;}
export function digest(bytes:Uint8Array){return createHash("sha256").update(bytes).digest("hex");}
function sign(bytes:Uint8Array){return createHmac("sha256",secret()).update(bytes).digest("hex");}
function references(snapshot:Snapshot){
 const refs=new Map<string,SubjectMediaMime>(),id=snapshot.workspace_id;
 const allowed=(path:string,prefix:string,extension:string)=>path.startsWith(prefix+"/"+id+"/")&&new RegExp("^[0-9a-f-]{36}\\."+extension+"$","i").test(path.slice((prefix+"/"+id+"/").length));
 for(const r of snapshot.tables.subject_media){
  const path=String(r.storage_path),mime=r.mime_type as SubjectMediaMime;
  const ext=mime==="image/png"?"png":mime==="image/jpeg"?"jpg":mime==="image/webp"?"webp":mime==="application/pdf"?"pdf":"";
  if(!ext||!allowed(path,"subject-media",ext)||r.status!=="ready")throw new Error("Invalid media reference.");
  refs.set(path,mime);
 }
 for(const r of snapshot.tables.subject_lessons){
  if(r.attachment_path==null)continue;const path=String(r.attachment_path);
  if(!allowed(path,"subjects","pdf"))throw new Error("Invalid library attachment reference.");refs.set(path,"application/pdf");
 }
 if(refs.size>1000)throw new Error("Too many backup files.");
 return refs;
}
function validateSnapshot(snapshot:Snapshot,workspaceId:string,subject:string){
 if(snapshot.workspace_id!==workspaceId||snapshot.subject!==subject)throw new Error("Backup belongs to a different workspace or subject.");
 let count=0;for(const table of tables){count+=snapshot.tables[table].length;const ids=new Set<string>();for(const row of snapshot.tables[table]){const id=z.string().uuid().parse(row.id);if(row.workspace_id!==workspaceId||ids.has(id))throw new Error("Invalid or foreign backup record.");ids.add(id);}}
 if(count>10000)throw new Error("Backup exceeds record limit.");
}
export function backupManifest(pkg:Package){return {rows:Object.fromEntries(tables.map(t=>[t,pkg.snapshot.tables[t].length])),files:pkg.files.length,createdAt:pkg.createdAt};}
export async function makeSubjectBackup(db:SupabaseClient,workspaceId:string,actorId:string,subject:string){
 const r=await db.rpc("subject_backup_snapshot",{p_workspace:workspaceId,p_actor:actorId});if(r.error)throw new Error(r.error.message);
 const snapshot=snapshotSchema.parse(r.data);validateSnapshot(snapshot,workspaceId,subject);
 const files:Package["files"]=[];let size=Buffer.byteLength(JSON.stringify(snapshot));
 for(const [path,mime] of references(snapshot)){
  const result=await db.storage.from("sources").download(path);if(result.error||!result.data)throw new Error("Referenced file missing: "+path);
  const bytes=new Uint8Array(await result.data.arrayBuffer());
  if(bytes.length>20*1024*1024||!subjectMediaSignature(bytes,mime))throw new Error("Invalid referenced file: "+path);
  size+=Math.ceil(bytes.length/3)*4;if(size>MAX_EXPANDED-1024*1024)throw new Error("Backup exceeds 80 MiB expanded size.");
  files.push({path,mime,sha256:digest(bytes),base64:Buffer.from(bytes).toString("base64")});
 }
 const pkg:Package={magic:"FLUENTFORGE_SUBJECT_CONTENT",version:1,createdAt:new Date().toISOString(),snapshot,files};
 // Sign the exact serialized body. No credentials or secrets are part of the archive.
 const body=Buffer.from(JSON.stringify(pkg),"utf8");if(body.length>MAX_EXPANDED-1024)throw new Error("Backup too large.");
 const envelope=Buffer.concat([Buffer.from(sign(body)+"\n","ascii"),body]);
 const compressed=gzipSync(envelope,{level:6});if(compressed.length>MAX_BACKUP_BYTES)throw new Error("Compressed backup exceeds 50 MiB.");
 return {bytes:compressed,manifest:backupManifest(pkg),checksum:digest(compressed)};
}
export function readSubjectBackup(bytes:Buffer,workspaceId:string,subject:string){
 if(!bytes.length||bytes.length>MAX_BACKUP_BYTES)throw new Error("Invalid backup size.");
 const envelope=gunzipSync(bytes,{maxOutputLength:MAX_EXPANDED});
 const signature=envelope.subarray(0,64),body=envelope.subarray(65);
 if(envelope[64]!==10||signature.length!==64||!timingSafeEqual(signature,Buffer.from(sign(body),"ascii")))throw new Error("Backup signature invalid. Use a backup from this installation.");
 const pkg=packageSchema.parse(JSON.parse(body.toString("utf8")));validateSnapshot(pkg.snapshot,workspaceId,subject);
 const refs=references(pkg.snapshot);if(pkg.files.length!==refs.size)throw new Error("Backup file manifest mismatch.");
 const seen=new Set<string>();
 for(const file of pkg.files){
  if(seen.has(file.path)||refs.get(file.path)!==file.mime)throw new Error("Invalid backup file reference.");seen.add(file.path);
  const decoded=Buffer.from(file.base64,"base64");if(decoded.length>20*1024*1024||digest(decoded)!==file.sha256||!subjectMediaSignature(decoded,file.mime))throw new Error("Backup file checksum or format invalid.");
 }
 return pkg;
}
export async function restoreSubjectBackupFiles(db:SupabaseClient,pkg:Package){
 for(const file of pkg.files){
  const folder=file.path.slice(0,file.path.lastIndexOf("/")),name=file.path.split("/").at(-1)!;
  const list=await db.storage.from("sources").list(folder,{search:name,limit:10});if(list.error)throw new Error(list.error.message);
  if(list.data?.some(r=>r.name===name)){
   const existing=await db.storage.from("sources").download(file.path);
   if(existing.error||!existing.data||digest(new Uint8Array(await existing.data.arrayBuffer()))!==file.sha256)throw new Error("Existing file differs; restore will not overwrite: "+name);
   continue;
  }
  const bytes=Buffer.from(file.base64,"base64");
  const saved=await db.storage.from("sources").upload(file.path,bytes,{contentType:file.mime,upsert:false});
  if(saved.error)throw new Error(saved.error.message);
 }
}
