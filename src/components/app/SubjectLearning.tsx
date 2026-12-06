import { useState,type FormEvent } from "react";
import { useQuery,useQueryClient,useMutation } from "@tanstack/react-query";
import { BookOpen,CheckCircle2,Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { getSubjectLearning,publishSubjectLesson,archiveSubjectLesson,completeSubjectLesson,getSubjectLessonFile } from "@/lib/subject-learning.functions";
import { parseTimeline,rankTopicProgress,MAX_SUBJECT_PDF_BYTES } from "@/lib/subject-learning";

const field="w-full rounded-md border border-input bg-background p-2 text-sm";
export function SubjectLearning({workspaceId,userId,teacher,subject,materialKind="library"}:{workspaceId:string;userId:string;teacher:boolean;subject:"history"|"english";materialKind?:"library"|"reading"|"listening"|"vocabulary"}){
  const {t}=useI18n();
  const qc=useQueryClient();
  const key=["subject-learning",userId,workspaceId];
  const query=useQuery({queryKey:key,queryFn:()=>getSubjectLearning({data:{workspaceId}}),retry:false});
  const action=useMutation({mutationFn:(fn:()=>Promise<unknown>)=>fn(),onSuccess:()=>qc.invalidateQueries({queryKey:key})});
  const [filter,setFilter]=useState("");
  const [strand,setStrand]=useState("");
  const [open,setOpen]=useState("");
  const [fileError,setFileError]=useState("");
  const [fileLink,setFileLink]=useState<{lessonId:string;url:string}|null>(null);
  async function publish(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget;const f=new FormData(form);
    const str=(name:string)=>String(f.get(name)??"");
    setFileError("");
    try{
      const file=f.get("attachment");
      let attachment:{name:string;base64:string}|undefined;
      if(file instanceof File&&file.size){
        if(file.size>MAX_SUBJECT_PDF_BYTES)throw new Error(t("subject_pdf_limit"));
        const bytes=new Uint8Array(await file.arrayBuffer());let binary="";
        for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
        attachment={name:file.name,base64:btoa(binary)};
      }
      await action.mutateAsync(()=>publishSubjectLesson({data:{workspaceId,strand:subject==="english"?"english":str("strand")==="world_history"?"world_history":"az_history",materialKind,attachment,topic:str("topic"),title:str("title"),body:str("body"),reference:str("reference"),position:Number(str("position")),timeline:subject==="history"?parseTimeline(str("timeline")):[]}}));
      form.reset();
    }catch(error){setFileError(error instanceof Error?error.message:String(error));}
  }
  const visible=(query.data?.lessons??[]).filter(l=>l.material_kind===materialKind&&(!strand||l.strand===strand)&&(!filter||(l.title+" "+l.topic).toLocaleLowerCase("az").includes(filter.toLocaleLowerCase("az"))));
  const progress=rankTopicProgress(query.data?.progress??[]);
  return <section data-testid="subject-learning" className="space-y-5 rounded-xl border bg-card p-4 md:p-6">
    <h2 className="flex items-center gap-2 text-xl font-semibold"><BookOpen className="h-5 w-5"/>{t(materialKind==="library"?"library":materialKind==="reading"?"readings":materialKind==="listening"?"listenings":"vocabulary")}</h2>
    <p className="text-sm text-muted-foreground">{t(subject==="history"?"subject_learning_hint":"subject_english_material_hint")}</p>
    {query.isPending&&<p role="status">{t("loading")}</p>}
    {query.error&&<p role="alert" className="text-destructive">{query.error.message}</p>}
    {action.error&&<p role="alert" className="text-destructive">{action.error.message}</p>}
    {fileError&&<p role="alert" className="text-destructive">{fileError}</p>}
    {teacher&&<details className="rounded-lg border p-4"><summary className="cursor-pointer font-semibold">{t("subject_lesson_create")}</summary><form className="mt-4 grid gap-3" onSubmit={publish}>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="grid gap-1 text-sm">{t("subject_"+subject)}<select name="strand" className={field}>{subject==="english"?<option value="english">{t("subject_english")}</option>:<><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></>}</select></label>
        <label className="grid gap-1 text-sm">{t("subject_topic")}<Input name="topic" required maxLength={150}/></label>
        <label className="grid gap-1 text-sm">{t("subject_lesson_position")}<Input name="position" type="number" defaultValue={0} min={0} max={100000}/></label>
      </div>
      <label className="grid gap-1 text-sm">{t("subject_lesson_title")}<Input name="title" required maxLength={150}/></label>
      <label className="grid gap-1 text-sm">{t(subject==="history"?"subject_lesson_body":"subject_english_body")}<Textarea name="body" rows={8} required maxLength={20000}/></label>
      <label className="grid gap-1 text-sm">{t("subject_reference")}<Input name="reference" maxLength={1000}/></label>
      {subject==="history"&&<label className="grid gap-1 text-sm">{t("subject_timeline_hint")}<Textarea name="timeline" rows={5} maxLength={58000} placeholder="1918 | …"/></label>}
      {materialKind==="library"&&<label className="grid gap-1 text-sm">{t("subject_pdf_upload")}<Input type="file" name="attachment" accept="application/pdf,.pdf"/><span className="text-xs text-muted-foreground">{t("subject_pdf_limit")}</span></label>}
      <Button disabled={action.isPending}>{t("subject_lesson_create")}</Button>
    </form></details>}
    <div className="grid gap-2 sm:grid-cols-2"><select aria-label={t("subject_"+subject)} className={field} value={strand} onChange={e=>setStrand(e.target.value)}><option value="">{t("subject_all")}</option>{subject==="english"?<option value="english">{t("subject_english")}</option>:<><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></>}</select><Input aria-label={t("subject_filter")} placeholder={t("subject_filter")} value={filter} onChange={e=>setFilter(e.target.value)}/></div>
    {!visible.length&&!query.isPending&&<p className="text-sm text-muted-foreground">{t("subject_lesson_empty")}</p>}
    {visible.map(l=>{
      const completed=query.data?.completion.filter(c=>c.lesson_id===l.id).length??0;
      return <article key={l.id} className="space-y-3 rounded-lg border p-4">
        <button type="button" className="w-full text-left" aria-expanded={open===l.id} onClick={()=>setOpen(open===l.id?"":l.id)}><p className="text-xs text-muted-foreground">{t("subject_"+l.strand)} · {l.topic}</p><div className="mt-1 flex items-center justify-between gap-2"><strong>{l.title}</strong>{!teacher&&completed>0&&<CheckCircle2 className="h-5 w-5 text-primary"/>}{!l.active&&<span className="text-xs">{t("subject_archived")}</span>}</div></button>
        {open===l.id&&<>{l.attachment_name&&<div className="flex flex-wrap items-center gap-2 rounded border p-3"><span className="text-sm break-all">{l.attachment_name}</span><Button variant="outline" size="sm" onClick={()=>{setFileError("");setFileLink(null);void getSubjectLessonFile({data:{workspaceId,lessonId:l.id}}).then(r=>setFileLink({lessonId:l.id,url:r.url})).catch(e=>setFileError(e instanceof Error?e.message:String(e)));}}>{t("subject_pdf_access")}</Button>{fileLink?.lessonId===l.id&&<a data-testid="subject-pdf-download" href={fileLink.url} target="_blank" rel="noreferrer" download={l.attachment_name} className="text-sm text-primary underline">{t("subject_pdf_open")}</a>}</div>}<p className="whitespace-pre-wrap text-sm leading-relaxed">{l.body}</p>{l.reference&&<p className="text-xs text-muted-foreground">{t("subject_reference")}: {/^https:\/\//i.test(l.reference)?<a href={l.reference} target="_blank" rel="noreferrer" className="break-all text-primary underline">{l.reference}</a>:l.reference}</p>}
          {subject==="history"&&l.timeline.length>0&&<div className="space-y-3"><h3 className="flex items-center gap-2 font-semibold"><Clock3 className="h-4 w-4"/>{t("subject_timeline")}</h3><ol className="ml-2 space-y-3 border-l-2 border-primary/30 pl-4">{l.timeline.map((item,i)=><li className="text-sm" key={i}><strong className="text-primary">{item.date}</strong><p>{item.event}</p></li>)}</ol></div>}
          {teacher?<div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm">{t("subject_lesson_readers")}: {completed}</span>{l.active&&<Button size="sm" variant="outline" disabled={action.isPending} onClick={()=>action.mutate(()=>archiveSubjectLesson({data:{workspaceId,lessonId:l.id}}))}>{t("subject_lesson_archive")}</Button>}</div>:<Button disabled={completed>0||action.isPending} onClick={()=>action.mutate(()=>completeSubjectLesson({data:{workspaceId,lessonId:l.id}}))}>{t(completed>0?"subject_lesson_completed":"subject_lesson_complete")}</Button>}
        </>}
      </article>;
    })}
    <div className="space-y-3 border-t pt-4">
      <h3 className="font-semibold">{t("subject_topic_mastery")}</h3><p className="text-xs text-muted-foreground">{t("subject_topic_mastery_hint")}</p>
      {!progress.length&&<p className="text-sm text-muted-foreground">{t("subject_no_questions")}</p>}
      {progress.map(r=>{
        const pct=r.mean_score===null?null:Math.round(Number(r.mean_score)*100);
        return <div key={r.strand+":"+r.topic} className="space-y-1 rounded border p-3 text-sm"><div className="flex justify-between gap-2"><span className="font-medium">{r.topic}</span><strong>{pct===null?t("subject_not_practiced"):pct+"%"}</strong></div><p className="text-xs text-muted-foreground">{t("subject_"+r.strand)} · {t("subject_count")}: {r.graded_count} · {t("subject_question")}: {r.question_count}{teacher?" · "+t("subject_roster")+": "+r.student_count:""}</p><div className="h-2 overflow-hidden rounded bg-muted" role="progressbar" aria-label={r.topic} aria-valuenow={pct??undefined} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded bg-primary" style={{width:(pct??0)+"%"}}/></div>{pct!==null&&pct<60&&<p className="text-xs font-medium text-destructive">{t("subject_topic_review")}</p>}</div>;
      })}
    </div>
  </section>;
}
