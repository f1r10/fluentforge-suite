import {useState,type FormEvent} from "react";
import {useQuery,useQueryClient,useMutation} from "@tanstack/react-query";
import {FileUp,CheckCircle2,Search} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {useI18n} from "@/lib/i18n";
import {supabase} from "@/integrations/supabase/client";
import {createSubjectImportUpload,startSubjectImport,listSubjectImports,syncSubjectImport,saveSubjectImportReview,commitSubjectImport,previewSubjectImportCrop,saveSubjectImportCropMedia} from "@/lib/subject-import.functions";
import {MAX_SUBJECT_IMPORT_BYTES,SUBJECT_IMPORT_EXTENSIONS,draftToQuestion,applyNumberedImportKeys,type ImportDraft,type ImportCandidate,type ImportJob} from "@/lib/subject-import";
import type {Workspace} from "@/lib/subjects";
import {SubjectQuestionFields} from "./SubjectQuestionEditor";
const field="w-full rounded-md border border-input bg-background p-2 text-sm";

export function SubjectImports({workspace,userId,forceOcrDefault=false,situationDefault=false}:{workspace:Workspace;userId:string;forceOcrDefault?:boolean;situationDefault?:boolean}){
 const {t}=useI18n();const qc=useQueryClient();
 const key=["subject-imports",userId,workspace.id];
 const jobs=useQuery({queryKey:key,queryFn:()=>listSubjectImports({data:{workspaceId:workspace.id}}),retry:false});
 const [jobId,setJobId]=useState("");
 const [error,setError]=useState("");
 const [uploading,setUploading]=useState(false);
 const job=useQuery({queryKey:[...key,jobId],queryFn:()=>syncSubjectImport({data:{workspaceId:workspace.id,jobId}}),enabled:!!jobId,retry:false,refetchInterval:q=>q.state.data&&["starting","queued","processing"].includes(q.state.data.job.status)?2000:false});
 async function upload(e:FormEvent<HTMLFormElement>){
  e.preventDefault();setError("");const form=e.currentTarget;const f=new FormData(form);const file=f.get("source");
  if(!(file instanceof File)||!file.size||file.size>MAX_SUBJECT_IMPORT_BYTES){setError(t("subject_import_file_limit"));return;}
  setUploading(true);
  try{
   const session=await createSubjectImportUpload({data:{workspaceId:workspace.id,filename:file.name,sizeBytes:file.size,strand:workspace.subject==="english"?"english":String(f.get("strand"))==="world_history"?"world_history":"az_history",topic:(String(f.get("topic")??"").trim()||file.name.replace(/\.[^.]+$/,"").slice(0,150)||"Import"),forceOcr:f.get("forceOcr")==="on",ocrLanguage:String(f.get("ocrLanguage")??"aze+eng+rus+tur") as "aze"|"eng"|"aze+eng"|"aze+eng+rus+tur"|"rus"|"tur"}});
   const result=await supabase.storage.from(session.bucket).uploadToSignedUrl(session.path,session.token,file,{contentType:"application/octet-stream",upsert:false});
   if(result.error)throw new Error(result.error.message);
   await startSubjectImport({data:{workspaceId:workspace.id,jobId:session.jobId}});
   setJobId(session.jobId);form.reset();await qc.invalidateQueries({queryKey:key});
  }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setUploading(false);}
 }
 return <section data-testid="subject-imports" className="space-y-5">
  <div className="rounded-xl border bg-card p-5 space-y-3"><h2 className="flex items-center gap-2 text-lg font-semibold"><FileUp className="h-5 w-5"/>{t("subject_import_title")}</h2><p className="text-sm text-muted-foreground">{t("subject_import_hint")}</p>{situationDefault&&<p className="text-sm text-muted-foreground">{t("subject_import_situation_hint")}</p>}
   <form onSubmit={upload} className="grid gap-3 md:grid-cols-2">
    <label className="grid gap-1 text-sm">{t("subject_import_file")}<Input type="file" name="source" required accept={SUBJECT_IMPORT_EXTENSIONS.map(e=>"."+e).join(",")}/></label>
    <label className="grid gap-1 text-sm">{t("subject_topic")}<Input name="topic" maxLength={150}/></label>
    {workspace.subject==="history"&&<label className="grid gap-1 text-sm">{t("subject_history")}<select className={field} name="strand"><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></select></label>}
    <label className="grid gap-1 text-sm">{t("subject_import_ocr_language")}<select name="ocrLanguage" className={field} defaultValue={workspace.subject==="history"?"aze+eng":"eng"}><option value="aze">Azərbaycan dili</option><option value="aze+eng">Azərbaycan dili + English</option><option value="eng">English</option><option value="rus">Русский</option><option value="tur">Türkçe</option><option value="aze+eng+rus+tur">{t("subject_import_ocr_multi")}</option></select></label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="forceOcr" defaultChecked={forceOcrDefault}/>{t("subject_import_force_ocr")}</label>
    <Button className="self-end" disabled={uploading}>{t(uploading?"uploading":"subject_import_start")}</Button>
   </form>{error&&<p role="alert" className="text-destructive text-sm">{error}</p>}
  </div>
  <div className="rounded-xl border bg-card p-4 space-y-2"><h3 className="font-semibold">{t("subject_import_jobs")}</h3>
   {jobs.error&&<p role="alert" className="text-destructive">{jobs.error.message}</p>}
   {jobs.data?.map(j=><button type="button" key={j.id} className={"flex w-full flex-wrap justify-between gap-2 rounded border p-3 text-left text-sm "+(jobId===j.id?"bg-muted font-semibold":"hover:bg-muted/40")} onClick={()=>setJobId(j.id)}><span className="break-all">{j.original_filename} · {j.topic}</span><span>{t("subject_import_status_"+(jobId===j.id&&job.data?job.data.job.status:j.status))}</span></button>)}
   {!jobs.data?.length&&!jobs.isPending&&<p className="text-sm text-muted-foreground">{t("subject_import_empty")}</p>}
  </div>
  {job.isFetching&&!job.data&&<p role="status">{t("loading")}</p>}
  {job.error&&<p role="alert" className="text-destructive">{job.error.message} <Button size="sm" variant="outline" onClick={()=>void job.refetch()}>{t("subject_import_refresh")}</Button></p>}
  {job.data&&<div className="rounded-xl border bg-card p-4 space-y-3"><div className="flex flex-wrap justify-between gap-3"><h3 className="font-semibold">{job.data.job.original_filename}</h3><span>{t("subject_import_status_"+job.data.job.status)} · {job.data.job.progress}%</span></div>
   <progress className="w-full" max={100} value={job.data.job.progress}/>
   {job.data.job.extraction_method&&<p className="text-xs text-muted-foreground">{t("subject_import_method")}: {job.data.job.extraction_method}</p>}
   {job.data.job.error&&<p role="alert" className="text-sm text-destructive">{job.data.job.error}</p>}
   {job.data.job.status==="uploading"&&<Button variant="outline" onClick={()=>{void startSubjectImport({data:{workspaceId:workspace.id,jobId}}).then(()=>job.refetch()).catch(e=>setError(String(e)));}}>{t("subject_import_start")}</Button>}
   {job.data.job.status==="review"&&<Review key={jobId+":"+job.data.job.revision} workspace={workspace} job={job.data.job} initial={job.data.drafts} candidates={job.data.candidates} refresh={async()=>{await Promise.all([qc.invalidateQueries({queryKey:key}),qc.invalidateQueries({queryKey:["subjects"]})]);}}/>}
   {job.data.job.status==="committed"&&<p className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-5 w-5 text-green-600"/>{t("subject_import_published")}: {job.data.job.imported_count} · {t("subject_import_duplicates")}: {job.data.job.duplicate_count}</p>}
  </div>}
 </section>;
}
function Review({workspace,job,initial,candidates,refresh}:{workspace:Workspace;job:ImportJob;initial:ImportDraft[];candidates:ImportCandidate[];refresh:()=>Promise<void>}){
 const {t}=useI18n();const qc=useQueryClient();const [drafts,setDrafts]=useState(initial);const [page,setPage]=useState(0);const [pageSize,setPageSize]=useState(initial.length>8?100:8);const [compact,setCompact]=useState(initial.length>8);const [expanded,setExpanded]=useState<number[]>([]);const [fromNumber,setFromNumber]=useState("");const [toNumber,setToNumber]=useState("");const [bulkKey,setBulkKey]=useState("");const [bulkMessage,setBulkMessage]=useState("");const [bulkConfirmed,setBulkConfirmed]=useState(false);const [filter,setFilter]=useState("");const [unreviewed,setUnreviewed]=useState(false);
 const [preview,setPreview]=useState<{index:number;base64:string}|null>(null);const [previewError,setPreviewError]=useState("");
 const [confirm,setConfirm]=useState(false);const [cropBusy,setCropBusy]=useState(false);const [cropProgress,setCropProgress]=useState("");
 const input={workspaceId:workspace.id,jobId:job.id,revision:job.revision,drafts};
 const save=useMutation({mutationFn:()=>saveSubjectImportReview({data:input}),onSuccess:refresh});
 const publish=useMutation({mutationFn:()=>commitSubjectImport({data:input}),onSuccess:refresh});
 const busy=save.isPending||publish.isPending||cropBusy;
 const filtered=drafts.filter(d=>{
   const n=candidates.find(c=>c.draft.index===d.index)?.sourceNumber;
   return (!unreviewed||!d.checked)&&(!filter||d.prompt.toLocaleLowerCase().includes(filter.toLocaleLowerCase()))&&(!fromNumber||(n!=null&&n>=Number(fromNumber)))&&(!toNumber||(n!=null&&n<=Number(toNumber)));
 });
 const pageCount=Math.max(1,Math.ceil(filtered.length/pageSize));
 const selected=drafts.filter(d=>d.selected).length;
 const update=(d:ImportDraft)=>{setConfirm(false);setBulkConfirmed(false);setDrafts(rows=>rows.map(r=>r.index===d.index?d:r));};
 const ready=(d:ImportDraft)=>{try{draftToQuestion(d,workspace);return d.checked&&(!candidates.find(c=>c.draft.index===d.index)?.visualRequired||!!d.mediaId);}catch{return false;}};
 const bulkEligible=(d:ImportDraft)=>{const c=candidates.find(c=>c.draft.index===d.index);if(!c||c.visualRequired||d.kind!=="single"||c.warnings.some(w=>!w.startsWith("No unambiguous extracted answer.")))return false;try{draftToQuestion(d,workspace);return true;}catch{return false;}};
 const eligible=filtered.filter(bulkEligible);
 const missingVisual=filtered.filter(d=>!d.mediaId&&candidates.some(c=>c.draft.index===d.index&&c.visualRequired&&c.page&&c.crop));
 async function attachVisuals(rows:ImportDraft[]){
   setCropBusy(true);setPreviewError("");setConfirm(false);setBulkConfirmed(false);
   const failures:number[]=[];
   let done=0;
   try{
     for(const d of rows){
       setCropProgress(done+"/"+rows.length);
       try{
         const r=await saveSubjectImportCropMedia({data:{workspaceId:workspace.id,jobId:job.id,index:d.index}});
         setDrafts(old=>old.map(row=>row.index===d.index?{...row,mediaId:r.mediaId,checked:false,selected:false}:row));
         done++;
       }catch{failures.push(candidates.find(c=>c.draft.index===d.index)?.sourceNumber??d.index+1);}
     }
     setCropProgress(t("subject_import_visual_attached")+": "+done+"/"+rows.length);
     if(failures.length)setPreviewError(t("subject_import_visual_failed")+": "+failures.join(", "));
     await qc.invalidateQueries({queryKey:["subject-media",workspace.id]});
   }finally{setCropBusy(false);}
 }
 function applyKeys(){setConfirm(false);setBulkConfirmed(false);try{const r=applyNumberedImportKeys(drafts,candidates,bulkKey);setDrafts(r.drafts);setBulkMessage(t("subject_import_key_applied")+": "+r.applied+(r.unmatched.length?" · "+t("subject_import_key_unmatched")+": "+r.unmatched.join(", "):""));}catch(e){setBulkMessage(e instanceof Error?e.message:String(e));}}
 function approveFiltered(){if(!bulkConfirmed)return;const ids=new Set(eligible.map(d=>d.index));setConfirm(false);setBulkConfirmed(false);setDrafts(rows=>rows.map(d=>ids.has(d.index)?{...d,checked:true,selected:true}:d));}
 return <div className="space-y-4 border-t pt-4">
  <p className="text-sm">{t("subject_import_review_hint")}</p>
  <div className="rounded-lg border bg-muted/30 p-3 space-y-3">
   <label className="grid gap-1 text-sm font-medium">{t("subject_import_bulk_key")}<textarea className={field} rows={2} value={bulkKey} onChange={e=>setBulkKey(e.target.value)} placeholder="1A 2B 3C 4D 5E"/></label>
   <p className="text-xs text-muted-foreground">{t("subject_import_bulk_key_hint")}</p>
   <Button type="button" size="sm" variant="outline" disabled={busy||!bulkKey.trim()} onClick={applyKeys}>{t("subject_import_apply_key")}</Button>
   {missingVisual.length>0&&<div className="space-y-1">
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void attachVisuals(missingVisual.slice(0,20))}>{t("subject_import_attach_visuals")} ({Math.min(missingVisual.length,20)})</Button>
    <p className="text-xs text-muted-foreground">{t("subject_import_attach_visuals_hint")}</p>
   </div>}
   {cropProgress&&<p role="status" className="text-sm">{cropProgress}</p>}
   {bulkMessage&&<p role="status" className="text-sm">{bulkMessage}</p>}
   <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={bulkConfirmed} onChange={e=>setBulkConfirmed(e.target.checked)}/>{t("subject_import_bulk_confirm")}</label>
   <Button type="button" size="sm" variant="outline" disabled={busy||!bulkConfirmed||!eligible.length} onClick={approveFiltered}>{t("subject_import_bulk_approve")} ({eligible.length})</Button>
  </div>
  <div className="flex flex-wrap gap-2 items-center"><span className="text-sm font-semibold">{drafts.length} {t("subject_question")} · {selected} {t("subject_import_selected")}</span><Button variant="outline" size="sm" type="button" onClick={()=>{setConfirm(false);setDrafts(rows=>rows.map(d=>({...d,selected:ready(d)})));}}>{t("subject_import_select_ready")}</Button><Button variant="outline" size="sm" type="button" disabled={busy} onClick={()=>save.mutate()}>{t("subject_import_save")}</Button></div>
  <div className="flex flex-wrap items-center gap-2"><Search className="h-4 w-4"/><Input className="max-w-sm" value={filter} placeholder={t("subject_filter")} onChange={e=>{setFilter(e.target.value);setPage(0);setBulkConfirmed(false);}}/><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={unreviewed} onChange={e=>{setUnreviewed(e.target.checked);setPage(0);setBulkConfirmed(false);}}/>{t("subject_import_unreviewed")}</label></div>
  <div className="flex flex-wrap items-end gap-3">
   <label className="grid gap-1 text-xs">{t("subject_import_from_number")}<Input type="number" min={1} className="w-24" value={fromNumber} onChange={e=>{setFromNumber(e.target.value);setPage(0);setBulkConfirmed(false);}}/></label>
   <label className="grid gap-1 text-xs">{t("subject_import_to_number")}<Input type="number" min={1} className="w-24" value={toNumber} onChange={e=>{setToNumber(e.target.value);setPage(0);setBulkConfirmed(false);}}/></label>
   <label className="flex items-center gap-2 text-sm pb-2"><input type="checkbox" checked={compact} onChange={e=>setCompact(e.target.checked)}/>{t("subject_import_compact")}</label>
   <span className="text-xs text-muted-foreground pb-2">{filtered.length} / {drafts.length}</span>
  </div>
  {!drafts.length&&<p className="rounded border p-3 text-sm">{t("subject_import_no_questions")}</p>}
  {filtered.slice(Math.min(page,pageCount-1)*pageSize,(Math.min(page,pageCount-1)+1)*pageSize).map(d=>{const c=candidates.find(c=>c.draft.index===d.index);return <article key={d.index} className="space-y-3 rounded-lg border p-4" data-testid="subject-import-candidate">
   <div className="flex flex-wrap justify-between items-center gap-2"><strong>#{c?.sourceNumber??d.index+1} {c?.page?"· p. "+c.page:c?.sheet?"· "+c.sheet:""} {c?.confidence!=null?"· "+Math.round(c.confidence*100)+"%":""}</strong><label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={d.selected} onChange={e=>update({...d,selected:e.target.checked})}/>{t("subject_import_include")}</label></div>
   {c?.warnings.map((w,i)=><p key={i} className="rounded bg-muted p-2 text-xs">{w}</p>)}
   {c?.page&&job.original_filename.toLowerCase().endsWith(".pdf")&&<Button type="button" variant="outline" size="sm" onClick={()=>{setPreviewError("");setPreview(null);void previewSubjectImportCrop({data:{workspaceId:workspace.id,jobId:job.id,index:d.index}}).then(r=>setPreview({index:d.index,base64:r.base64})).catch(e=>setPreviewError(e instanceof Error?e.message:String(e)));}}>{t("subject_import_preview")}</Button>}
   {preview?.index===d.index&&<div className="space-y-2"><img alt="Original document crop" className="max-w-full rounded border" src={"data:image/png;base64,"+preview.base64}/><p className="text-xs text-muted-foreground">{t("subject_import_crop_warning")}</p><Button type="button" variant="outline" size="sm" disabled={busy||!!d.mediaId} onClick={()=>void attachVisuals([d])}>{t("subject_import_crop_attach")}</Button></div>}
   {(!compact||expanded.includes(d.index))?<SubjectQuestionFields workspace={workspace} draft={d} onChange={update} importMode/>:<div className="space-y-2">
    <p className="whitespace-pre-wrap text-sm font-medium break-words">{d.prompt}</p>
    {d.options.length>0&&<div className="grid gap-1 sm:grid-cols-2">{d.options.map((option,i)=><p className="text-sm break-words" key={i}><strong>{String.fromCharCode(65+i)})</strong> {option}</p>)}</div>}
    {d.kind==="single"&&<label className="flex items-center gap-2 text-sm">{t("subject_import_answer")}<select className="rounded border bg-background p-1" value={/^[A-Fa-f]$/.test(d.key)?d.key.toUpperCase():""} onChange={e=>update({...d,key:e.target.value,checked:false,selected:false})}><option value="">—</option>{d.options.map((_,i)=><option key={i} value={String.fromCharCode(65+i)}>{String.fromCharCode(65+i)}</option>)}</select></label>}
   </div>}
   {compact&&<Button type="button" size="sm" variant="outline" onClick={()=>setExpanded(old=>old.includes(d.index)?old.filter(i=>i!==d.index):[...old,d.index])}>{t(expanded.includes(d.index)?"subject_import_hide_editor":"subject_import_edit_details")}</Button>}
   {c?.visualRequired&&<p className="text-xs font-medium">{t(d.mediaId?"subject_import_visual_attached":"subject_import_visual_missing")}</p>}
   <label className="flex items-start gap-2 rounded border p-2 text-sm"><input type="checkbox" checked={d.checked} onChange={e=>update({...d,checked:e.target.checked})}/>{t("subject_import_confirm_question")}</label>
  </article>;})}
  {previewError&&<p role="alert" className="text-sm text-destructive">{previewError}</p>}
  <div className="flex items-center justify-between gap-2"><Button variant="outline" size="sm" disabled={page<=0} onClick={()=>setPage(p=>p-1)}>{t("subject_exam_previous")}</Button><span className="text-sm">{Math.min(page,pageCount-1)+1} / {pageCount}</span><label className="flex items-center gap-1 text-xs">{t("subject_import_page_size")}<select className="rounded border bg-background p-1" value={pageSize} onChange={e=>{setPageSize(Number(e.target.value));setPage(0);}}>{[8,20,50,100].map(n=><option key={n} value={n}>{n}</option>)}</select></label><Button variant="outline" size="sm" disabled={page>=pageCount-1} onClick={()=>setPage(p=>p+1)}>{t("subject_exam_next")}</Button></div>
  {(save.error||publish.error)&&<p role="alert" className="text-sm text-destructive">{save.error?.message??publish.error?.message}</p>}
  <div className="sticky bottom-2 flex flex-wrap items-center gap-3 rounded-lg border bg-background p-3 shadow"><Button disabled={busy||!selected||drafts.some(d=>d.selected&&!ready(d))} onClick={()=>{if(!confirm){setConfirm(true);return;}publish.mutate();}}>{t(confirm?"subject_import_confirm_publish":"subject_import_publish")} ({selected})</Button><p className="text-xs text-muted-foreground">{t("subject_import_no_auto")}</p>{confirm&&selected<drafts.length&&<p role="status" className="text-sm font-medium">{t("subject_import_excluded_warning")} ({drafts.length-selected})</p>}</div>
 </div>;
}
