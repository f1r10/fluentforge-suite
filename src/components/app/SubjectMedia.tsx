import {useState,useDeferredValue,type FormEvent} from "react";
import {useQuery,useQueryClient,useMutation} from "@tanstack/react-query";
import {FileUp,ImageIcon,FileText,Archive,Search} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {useI18n} from "@/lib/i18n";
import {supabase} from "@/integrations/supabase/client";
import {listSubjectMedia,createSubjectMediaUpload,finalizeSubjectMediaUpload,getSubjectMediaAccess,setSubjectMediaArchived} from "@/lib/subject-media.functions";
import {MAX_SUBJECT_MEDIA_BYTES,subjectMediaMime,type SubjectMedia as Media} from "@/lib/subject-media";
import type {Workspace} from "@/lib/subjects";
const field="w-full rounded-md border border-input bg-background p-2 text-sm";
function mediaKey(workspaceId:string){return ["subject-media",workspaceId];}
export function SubjectMediaLibrary({workspace}:{workspace:Workspace}){
 const {t}=useI18n();const qc=useQueryClient();
 const [search,setSearch]=useState("");const [kind,setKind]=useState<"all"|"image"|"document">("all");const [archived,setArchived]=useState(false);const [page,setPage]=useState(0);
 const [uploading,setUploading]=useState(false);const [error,setError]=useState("");const [selected,setSelected]=useState("");
 const deferred=useDeferredValue(search);
 const rows=useQuery({queryKey:[...mediaKey(workspace.id),deferred,kind,archived,page],queryFn:()=>listSubjectMedia({data:{workspaceId:workspace.id,search:deferred,kind,archived,page}}),retry:false});
 const preview=useQuery({queryKey:[...mediaKey(workspace.id),"access",selected],queryFn:()=>getSubjectMediaAccess({data:{workspaceId:workspace.id,mediaId:selected}}),enabled:!!selected,retry:false,staleTime:0});
 const archive=useMutation({mutationFn:(m:Media)=>setSubjectMediaArchived({data:{workspaceId:workspace.id,mediaId:m.id,archived:!m.archived_at}}),onSuccess:()=>qc.invalidateQueries({queryKey:mediaKey(workspace.id)})});
 async function upload(e:FormEvent<HTMLFormElement>){
  e.preventDefault();setError("");const form=e.currentTarget,f=new FormData(form),file=f.get("media");
  if(!(file instanceof File)||!subjectMediaMime(file.name)||file.size<12||file.size>MAX_SUBJECT_MEDIA_BYTES){setError(t("subject_media_limit"));return;}
  setUploading(true);
  try{
   const session=await createSubjectMediaUpload({data:{workspaceId:workspace.id,filename:file.name,title:String(f.get("title")||file.name),sourceReference:String(f.get("reference")??""),sizeBytes:file.size}});
   const result=await supabase.storage.from(session.bucket).uploadToSignedUrl(session.path,session.token,file,{contentType:session.mime,upsert:false});
   if(result.error)throw new Error(result.error.message);
   await finalizeSubjectMediaUpload({data:{workspaceId:workspace.id,mediaId:session.mediaId}});
   form.reset();setPage(0);setArchived(false);setSelected(session.mediaId);await qc.invalidateQueries({queryKey:mediaKey(workspace.id)});
  }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setUploading(false);}
 }
 return <section data-testid="subject-media-library" className="space-y-4">
  <div className="space-y-3 rounded-xl border bg-card p-5"><h2 className="flex items-center gap-2 font-semibold"><FileUp className="h-5 w-5"/>{t("subject_media_upload")}</h2><p className="text-sm text-muted-foreground">{t("subject_media_limit")}</p><form className="grid gap-3 md:grid-cols-2" onSubmit={upload}>
   <label className="grid gap-1 text-sm">{t("subject_media_file")}<Input type="file" name="media" accept=".png,.jpg,.jpeg,.webp,.pdf" required/></label><label className="grid gap-1 text-sm">{t("subject_lesson_title")}<Input name="title" maxLength={200} placeholder={t("subject_media_filename_hint")}/></label><label className="grid gap-1 text-sm">{t("subject_reference")}<Input name="reference" maxLength={1000}/></label><Button disabled={uploading} className="self-end">{t(uploading?"uploading":"subject_media_upload")}</Button></form>{error&&<p role="alert" className="text-destructive text-sm">{error}</p>}</div>
  <div className="grid gap-2 sm:grid-cols-3"><label className="flex items-center gap-2"><Search className="h-4 w-4"/><Input maxLength={200} value={search} placeholder={t("subject_filter")} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label><select className={field} value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setPage(0);}}><option value="all">{t("subject_all")}</option><option value="image">{t("subject_media_image")}</option><option value="document">PDF</option></select><select className={field} value={archived?"archived":"active"} onChange={e=>{setArchived(e.target.value==="archived");setPage(0);}}><option value="active">{t("subject_enabled")}</option><option value="archived">{t("subject_archived")}</option></select></div>
  {rows.error&&<p role="alert" className="text-destructive">{rows.error.message}</p>}{archive.error&&<p role="alert" className="text-destructive">{archive.error.message}</p>}
  {rows.isFetching&&<p role="status">{t("loading")}</p>}
  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.data?.rows.map(m=><article key={m.id} className="space-y-2 rounded-lg border bg-card p-4"><div className="flex items-start gap-2">{m.kind==="image"?<ImageIcon className="h-5 w-5 shrink-0 text-primary"/>:<FileText className="h-5 w-5 shrink-0 text-primary"/>}<div className="min-w-0"><strong className="break-all text-sm">{m.title}</strong><p className="text-xs text-muted-foreground">{m.original_filename} · {(Number(m.size_bytes)/1024).toFixed(1)} KiB</p></div></div>{m.source_reference&&<p className="break-all text-xs text-muted-foreground">{m.source_reference}</p>}<div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={()=>setSelected(selected===m.id?"":m.id)}>{t("subject_media_preview")}</Button><Button type="button" size="sm" variant="outline" disabled={archive.isPending} onClick={()=>archive.mutate(m)}><Archive className="h-4 w-4"/>{t(m.archived_at?"subject_media_restore":"subject_archive")}</Button></div></article>)}</div>
  {!rows.isFetching&&!rows.data?.rows.length&&<p className="rounded border p-4 text-sm text-muted-foreground">{t("subject_media_empty")}</p>}
  <div className="flex justify-between items-center"><Button type="button" size="sm" variant="outline" disabled={page===0} onClick={()=>setPage(p=>p-1)}>{t("subject_page_previous")}</Button><span className="text-sm">{page+1} / {Math.max(1,Math.ceil((rows.data?.total??0)/30))} · {rows.data?.total??0}</span><Button type="button" size="sm" variant="outline" disabled={(page+1)*30>=(rows.data?.total??0)} onClick={()=>setPage(p=>p+1)}>{t("subject_page_next")}</Button></div>
  {selected&&<div className="space-y-3 rounded-xl border bg-card p-4"><div className="flex justify-between items-center"><h3 className="font-semibold">{preview.data?.media.title??t("subject_media_preview")}</h3><Button size="sm" variant="ghost" onClick={()=>setSelected("")}>{t("subject_exam_close")}</Button></div>{preview.error&&<p role="alert" className="text-destructive">{preview.error.message}</p>}{preview.data&&(preview.data.media.kind==="image"?<img src={preview.data.url} alt={preview.data.media.title} className="max-h-[36rem] max-w-full rounded border object-contain"/>:<a className="text-primary underline text-sm" href={preview.data.url} target="_blank" rel="noreferrer" download={preview.data.media.original_filename}>{t("subject_pdf_open")}</a>)}</div>}
 </section>;
}
export function SubjectMediaPicker({workspaceId,value,onChange}:{workspaceId:string;value:string|undefined;onChange:(id:string|undefined)=>void}){
 const {t}=useI18n();const [open,setOpen]=useState(false);const [search,setSearch]=useState("");const [page,setPage]=useState(0);const deferred=useDeferredValue(search);
 const rows=useQuery({queryKey:[...mediaKey(workspaceId),"picker",deferred,page],queryFn:()=>listSubjectMedia({data:{workspaceId,kind:"image",search:deferred,page}}),enabled:open,retry:false});
 const preview=useQuery({queryKey:[...mediaKey(workspaceId),"access",value],queryFn:()=>getSubjectMediaAccess({data:{workspaceId,mediaId:value!}}),enabled:!!value,retry:false});
 return <div className="space-y-2 rounded border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold">{t("subject_media_question_image")}</span><div className="flex gap-2"><Button type="button" variant="outline" size="sm" onClick={()=>setOpen(!open)}>{t("subject_media_choose")}</Button>{value&&<Button type="button" variant="ghost" size="sm" onClick={()=>onChange(undefined)}>{t("subject_editor_remove")}</Button>}</div></div>
 {value&&(preview.data?<div className="space-y-1"><img src={preview.data.url} alt={preview.data.media.title} className="max-h-44 max-w-full rounded border object-contain"/><p className="text-xs">{preview.data.media.title}</p></div>:<p className="text-xs text-muted-foreground">{preview.error?.message??t("loading")}</p>)}
 {open&&<div className="space-y-2"><Input value={search} maxLength={200} placeholder={t("subject_filter")} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>{rows.error&&<p role="alert" className="text-sm text-destructive">{rows.error.message}</p>}{rows.data?.rows.map(m=><Button key={m.id} type="button" variant={value===m.id?"secondary":"outline"} className="w-full justify-start whitespace-normal text-left" onClick={()=>{onChange(m.id);setOpen(false);}}>{m.title}</Button>)}{!rows.isFetching&&!rows.data?.rows.length&&<p className="text-xs text-muted-foreground">{t("subject_media_picker_empty")}</p>}<div className="flex justify-between items-center"><Button type="button" variant="ghost" size="sm" disabled={!page} onClick={()=>setPage(p=>p-1)}>{t("subject_page_previous")}</Button><Button type="button" variant="ghost" size="sm" disabled={(page+1)*30>=(rows.data?.total??0)} onClick={()=>setPage(p=>p+1)}>{t("subject_page_next")}</Button></div></div>}
 </div>;
}
