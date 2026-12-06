import { useState, useEffect, useDeferredValue, type FormEvent } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import type { Answer, SubjectQuestion, TeacherQuestion, SubjectEnrollment } from "@/lib/subjects";
import {archiveSubjectExam} from "@/lib/subject-operations.functions";
import {listSubjectQuestions} from "@/lib/subjects.functions";
import { examSummary,questionDistribution,type SubjectExamAttempt,type ExamSession } from "@/lib/subject-exams";
import { generateSubjectSelfExam, listSubjectExams,publishSubjectExam,startSubjectExam,getSubjectExamSession,saveSubjectExamAnswer,finishSubjectExam,reviewSubjectExamAnswer } from "@/lib/subject-exams.functions";

const field="w-full rounded-md border border-input bg-background p-2 text-sm";
function parseAnswer(question:SubjectQuestion,form:FormData):Answer {
  const raw=String(form.get("answer")??"");
  if(question.kind==="single") return raw==="" ? -1 : Number(raw);
  if(question.kind==="multi_select") return form.getAll("answer").map(Number);
  if(question.kind==="chronology") return raw.trim().split(/[\s,]+/).map(x=>/^\d+$/.test(x)?Number(x)-1:-1);
  return raw;
}
function showAnswer(answer:Answer|undefined) {
  return answer===undefined?"—":Array.isArray(answer)?answer.map(x=>x+1).join(", "):typeof answer==="number"?String(answer+1):answer;
}

export function SubjectExams({ workspaceId,userId,teacher,questions,roster,subject="history",selfOnly=false }:{workspaceId:string;userId:string;teacher:boolean;subject?:"history"|"english";selfOnly?:boolean;questions:SubjectQuestion[];roster:SubjectEnrollment[]}) {
  const {t}=useI18n();
  const qc=useQueryClient();
  const [attemptId,setAttemptId]=useState("");
  const [selected,setSelected]=useState<SubjectQuestion[]>([]);
  const [poolSearch,setPoolSearch]=useState("");const [poolPage,setPoolPage]=useState(0);
  const search=useDeferredValue(poolSearch);
  const [mode,setMode]=useState<"custom"|"dim_2027">(subject==="history"?"dim_2027":"custom");
  const prefix=["subject-exams",userId,workspaceId,selfOnly?"self":"assigned"];
  const list=useQuery({queryKey:prefix,queryFn:()=>listSubjectExams({data:{workspaceId,selfOnly}}),retry:false});
  const session=useQuery({queryKey:[...prefix,attemptId],queryFn:()=>getSubjectExamSession({data:{workspaceId,attemptId}}),enabled:!teacher&&!!attemptId,retry:false,refetchInterval:10000});
  const mutation=useMutation({mutationFn:(fn:()=>Promise<unknown>)=>fn(),onSuccess:()=>qc.invalidateQueries({queryKey:prefix})});
  const run=async(fn:()=>Promise<unknown>)=>{try{await mutation.mutateAsync(fn);return true;}catch{return false;}};
  const poolQuery=useQuery({queryKey:["subjects",workspaceId,"exam-pool",poolPage,search],queryFn:()=>listSubjectQuestions({data:{workspaceId,page:poolPage,search,section:"exam_pool"}}),enabled:teacher&&!selfOnly,retry:false});
  const pool=poolQuery.data?.rows??[];
  const chosen=selected;
  const dist=questionDistribution(chosen);
  async function publish(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();const f=new FormData(e.currentTarget);
    if(await run(()=>publishSubjectExam({data:{workspaceId,title:String(f.get("title")),mode,duration:Number(f.get("duration")),questionIds:chosen.map(q=>q.id)}}))) setSelected([]);
  }
  async function start(examId:string) {
    await run(async()=>{const r=await startSubjectExam({data:{workspaceId,examId}});setAttemptId(r.attemptId);});
  }
  return <section data-testid="subject-exams" className="space-y-4 rounded-xl border bg-card p-4 md:p-6">
    <h2 className="text-xl font-semibold">{t(selfOnly?"subject_self_title":"subject_exams")}</h2>
    <p className="text-sm text-muted-foreground">{t(selfOnly?"subject_self_hint":subject==="history"?"subject_exam_model_hint":"subject_english_exam_hint")}</p>
    {list.error&&<p role="alert" className="text-destructive">{list.error.message}</p>}
    {mutation.error&&<p role="alert" className="text-destructive">{mutation.error.message}</p>}
    {session.error&&<p role="alert" className="text-destructive">{session.error.message}</p>}
    {!teacher&&selfOnly&&<SelfExamBuilder subject={subject} busy={mutation.isPending} active={!!list.data?.attempts.some(a=>!a.submitted_at&&Date.parse(a.deadline_at)>Date.now())} generate={async(filters)=>{await run(async()=>{const r=await generateSubjectSelfExam({data:{workspaceId,requestId:crypto.randomUUID(),...filters}});setAttemptId(r.attemptId);});}}/>}
    {teacher&&!selfOnly&&<form onSubmit={publish} className="space-y-3 rounded-lg border p-4">
      <h3 className="font-semibold">{t("subject_exam_create")}</h3>
      <label className="grid gap-1 text-sm">{t("subject_exam_title")}<Input name="title" required maxLength={150}/></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm">{t("subject_exam_mode")}<select className={field} value={mode} onChange={e=>setMode(e.target.value as typeof mode)}>{subject==="history"&&<option value="dim_2027">DİM 2027</option>}<option value="custom">{t("subject_exam_custom")}</option></select></label><label className="grid gap-1 text-sm">{t("subject_exam_minutes")}<Input name="duration" type="number" defaultValue={60} min={1} max={180} required/></label></div>
      <p className="text-sm font-medium">{chosen.length} / {mode==="dim_2027"?30:60} · {t("subject_single")}: {dist.closed} · {t("subject_exam_coded")}: {dist.coded} · {t("subject_source_written")}: {dist.written}</p>
      <Input value={poolSearch} onChange={e=>{setPoolSearch(e.target.value);setPoolPage(0);}} placeholder={t("subject_filter")}/>
      {poolQuery.error&&<p role="alert" className="text-destructive">{poolQuery.error.message}</p>}{poolQuery.isFetching&&<p role="status">{t("loading")}</p>}
      {!pool.length&&!poolQuery.isFetching&&<p className="text-sm text-muted-foreground">{t("subject_exam_pool_empty")}</p>}
      <div className="max-h-80 space-y-1 overflow-y-auto">{pool.map(q=><label key={q.id} className="flex items-start gap-2 rounded border p-2 text-sm"><input type="checkbox" checked={selected.some(x=>x.id===q.id)} onChange={e=>setSelected(old=>e.target.checked?(old.length<60?[...old,q]:old):old.filter(x=>x.id!==q.id))}/><span>{t("subject_"+q.kind)} · {q.topic} · {q.prompt}</span></label>)}</div>
      <div className="flex items-center justify-between gap-2"><Button type="button" variant="outline" size="sm" disabled={!poolPage} onClick={()=>setPoolPage(p=>Math.max(0,p-1))}>{t("subject_page_previous")}</Button><span className="text-sm">{poolPage+1} / {Math.max(1,Math.ceil((poolQuery.data?.total??0)/(poolQuery.data?.pageSize??30)))}</span><Button type="button" variant="outline" size="sm" disabled={(poolPage+1)*(poolQuery.data?.pageSize??30)>=(poolQuery.data?.total??0)} onClick={()=>setPoolPage(p=>p+1)}>{t("subject_page_next")}</Button></div>
      {chosen.length>0&&<div className="space-y-1 rounded border p-2"><p className="text-sm font-semibold">{t("subject_import_selected")}: {chosen.length}</p>{chosen.map((q,i)=><div key={q.id} className="flex gap-2 items-center text-xs"><span className="flex-1">{i+1}. {q.prompt}</span><Button type="button" size="sm" variant="ghost" disabled={i===0} onClick={()=>setSelected(old=>{const next=[...old];[next[i-1],next[i]]=[next[i]!,next[i-1]!];return next;})}>↑</Button><Button type="button" size="sm" variant="ghost" onClick={()=>setSelected(old=>old.filter(x=>x.id!==q.id))}>×</Button></div>)}</div>}
      <Button disabled={mutation.isPending||!chosen.length||chosen.length>60||(mode==="dim_2027"&&(dist.closed!==22||dist.coded!==5||dist.written!==3))}>{t("subject_exam_create")}</Button>
    </form>}
    {!teacher&&session.data&&<ExamTaking key={session.data.attempt.id} session={session.data} clockOffset={Date.parse(session.data.serverTime)-session.dataUpdatedAt} busy={mutation.isPending} save={(questionId,answer)=>run(()=>saveSubjectExamAnswer({data:{workspaceId,attemptId,questionId,answer}}))} finish={()=>run(()=>finishSubjectExam({data:{workspaceId,attemptId}}))} close={()=>setAttemptId("")}/>}
    {list.data?.exams.map(exam=>{
      const attempts=list.data.attempts.filter(a=>a.exam_id===exam.id);
      const mine=attempts[0];
      return <article key={exam.id} className="space-y-2 rounded-lg border p-4">
        <h3 className="font-semibold">{selfOnly?t("subject_self_exam")+" · "+new Date(attempts[0]?.started_at??0).toLocaleString():exam.title}</h3><p className="text-sm text-muted-foreground">{exam.mode==="dim_2027"?"DİM 2027":t("subject_exam_custom")} · {exam.question_ids.length} · {exam.duration_minutes} {t("subject_exam_minutes")}</p>
        {!teacher&&<Button disabled={mutation.isPending} onClick={()=>mine?setAttemptId(mine.id):void start(exam.id)}>{t(mine?mine.submitted_at?"subject_exam_result":"subject_exam_resume":"subject_exam_start")}</Button>}
        {teacher&&!selfOnly&&exam.active&&<Button variant="outline" size="sm" disabled={mutation.isPending} onClick={()=>{if(window.confirm(t("subject_exam_archive_confirm")))void run(()=>archiveSubjectExam({data:{workspaceId,examId:exam.id}}));}}>{t("subject_archive")}</Button>}
        {teacher&&!exam.active&&<p className="text-xs text-muted-foreground">{t("subject_archived")}</p>}
        {teacher&&attempts.map(a=><ExamReview key={a.id} attempt={a} count={exam.question_ids.length} questions={(list.data?.reviewQuestions??questions) as TeacherQuestion[]} name={roster.find(r=>r.student_id===a.student_id)?.students?.username} busy={mutation.isPending} review={(questionId,score,feedback)=>run(()=>reviewSubjectExamAnswer({data:{workspaceId,attemptId:a.id,questionId,score,feedback}}))}/>)}
      </article>;
    })}
    {list.data&&!list.data.exams.length&&<p className="text-sm text-muted-foreground">{t("subject_exam_empty")}</p>}
  </section>;
}
function ExamTaking({session,clockOffset,busy,save,finish,close}:{session:ExamSession;clockOffset:number;busy:boolean;save:(id:string,answer:Answer)=>Promise<boolean>;finish:()=>Promise<boolean>;close:()=>void}) {
  const {t}=useI18n();
  const [index,setIndex]=useState(0);
  const [clock,setClock]=useState(()=>Date.now());
  const [confirm,setConfirm]=useState(false);
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[]);
  const attempt=session.attempt;
  const seconds=Math.max(0,Math.ceil((Date.parse(attempt.deadline_at)-clock-clockOffset)/1000));
  const summary=examSummary(attempt,session.questions.length);
  const question=session.questions[index];
  const ended=!!attempt.submitted_at;
  return <div data-testid="subject-exam-session" className="space-y-4 rounded-xl border-2 border-primary/30 bg-background p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">{session.exam.self_student_id?t("subject_self_exam"):session.exam.title}</h3><span className="font-mono text-lg tabular-nums">{ended?t("subject_exam_result"):Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0")}</span><Button variant="outline" size="sm" onClick={close}>{t("subject_exam_close")}</Button></div>
    <p className="text-sm">{t("subject_exam_saved")}: {summary.answered}/{summary.total}</p>
    {ended?<div className="space-y-3"><p className="text-xl font-semibold">{summary.score}/{summary.total} · {t("subject_pending")}: {summary.pending}</p><p className="text-sm text-muted-foreground">{t("subject_demo_hint")}</p>{session.questions.map((q,i)=><div key={q.id} className="border-t pt-2 text-sm"><p>{i+1}. {q.prompt}</p><p>{t("subject_answer")}: {showAnswer(attempt.answers[q.id])}</p><p>{attempt.grades[q.id]===null?t("subject_pending"):String(attempt.grades[q.id]??0)+"/1"}</p>{session.reviewKeys?.[q.id]&&<div className="rounded bg-muted p-2"><p>{t("subject_key")}: {showAnswer(session.reviewKeys[q.id]!.answer)}</p>{session.reviewKeys[q.id]!.explanation&&<p className="whitespace-pre-wrap">{session.reviewKeys[q.id]!.explanation}</p>}</div>}{attempt.feedback[q.id]&&<p className="whitespace-pre-wrap">{attempt.feedback[q.id]}</p>}</div>)}</div>:<>
      <div className="flex flex-wrap gap-1">{session.questions.map((q,i)=><Button key={q.id} type="button" size="sm" variant={i===index?"default":attempt.answers[q.id]!==undefined?"secondary":"outline"} onClick={()=>{setIndex(i);setConfirm(false);}}>{i+1}</Button>)}</div>
      {seconds===0?<p role="status" className="text-destructive">{t("subject_exam_expired")}</p>:question&&<ExamAnswer key={question.id} question={question} previous={attempt.answers[question.id]} busy={busy} save={async(answer)=>{if(await save(question.id,answer))setIndex(i=>Math.min(i+1,session.questions.length-1));}}/>}
      {confirm?<div className="flex flex-wrap gap-2"><p className="w-full text-sm">{t("subject_exam_confirm")}</p><Button disabled={busy} onClick={()=>void finish()}>{t("subject_exam_finish")}</Button><Button variant="outline" onClick={()=>setConfirm(false)}>{t("subject_exam_cancel")}</Button></div>:<Button variant="outline" disabled={busy} onClick={()=>setConfirm(true)}>{t("subject_exam_finish")}</Button>}
    </>}
  </div>;
}
function ExamAnswer({question,previous,busy,save}:{question:SubjectQuestion;previous:Answer|undefined;busy:boolean;save:(answer:Answer)=>Promise<void>}) {
  const {t}=useI18n();
  return <form className="space-y-3" onSubmit={e=>{e.preventDefault();void save(parseAnswer(question,new FormData(e.currentTarget)));}}>
    <p className="text-xs text-muted-foreground">{question.topic} · {t("subject_"+question.kind)}</p>
    {question.source_text&&<blockquote className="whitespace-pre-wrap rounded border-l-4 border-primary bg-muted p-3">{question.source_text}<footer className="mt-2 text-xs">{question.source_reference}</footer></blockquote>}
    <p className="whitespace-pre-wrap font-semibold">{question.prompt}</p>{question.image_url&&<img src={question.image_url} alt={question.image_name??t("subject_media_question_image")} className="max-h-[36rem] max-w-full rounded border object-contain"/>}
    {question.kind==="single"||question.kind==="multi_select"?<fieldset className="space-y-2">{question.options.map((o,i)=><label className="flex items-center gap-2 rounded border p-2" key={i}><input name="answer" value={i} type={question.kind==="single"?"radio":"checkbox"} required={question.kind==="single"} defaultChecked={Array.isArray(previous)?previous.includes(i):previous===i}/>{o}</label>)}</fieldset>:question.kind==="chronology"?<><ol className="list-decimal pl-6">{question.options.map((o,i)=><li key={i}>{o}</li>)}</ol><label className="grid gap-1 text-sm">{t("subject_order_hint")}<Input name="answer" required defaultValue={Array.isArray(previous)?previous.map(x=>x+1).join(" "):""}/></label></>:<Textarea name="answer" required rows={6} maxLength={5000} defaultValue={typeof previous==="string"?previous:""}/>}
    <Button disabled={busy}>{t("subject_exam_save_next")}</Button>
  </form>;
}
function ExamReview({attempt,count,questions,name,busy,review}:{attempt:SubjectExamAttempt;count:number;questions:TeacherQuestion[];name?:string;busy:boolean;review:(questionId:string,score:0|0.5|1,feedback:string)=>Promise<boolean>}) {
  const {t}=useI18n();
  const s=examSummary(attempt,count);
  return <details className="border-t pt-2 text-sm"><summary className="cursor-pointer font-medium">{name??attempt.student_id} · {attempt.submitted_at?s.score+"/"+count:t("subject_exam_in_progress")} · {t("subject_pending")}: {s.pending}</summary>
    {attempt.submitted_at&&Object.entries(attempt.grades).filter(([,grade])=>grade===null).map(([id])=>{const q=questions.find(item=>item.id===id);return <form key={id} className="my-2 space-y-2 rounded bg-muted p-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void review(id,Number(f.get("score")) as 0|0.5|1,String(f.get("feedback")));}}><p className="font-semibold">{q?.prompt??id}</p><p className="whitespace-pre-wrap">{t("subject_answer")}: {showAnswer(attempt.answers[id])}</p>{q&&<p>{t("subject_key")}: {showAnswer(q.answer_key)}</p>}<label className="grid gap-1">{t("subject_review_score")}<select name="score" className={field}><option value="0">0</option><option value="0.5">0.5</option><option value="1">1</option></select></label><Textarea name="feedback" aria-label={t("subject_feedback")} required maxLength={5000}/><Button disabled={busy}>{t("subject_review")}</Button></form>;})}
  </details>;
}

type SelfFilters=Omit<import("zod").z.infer<typeof import("@/lib/subject-exams").selfExamSchema>,"workspaceId"|"requestId">;
function SelfExamBuilder({subject,busy,active,generate}:{subject:"history"|"english";busy:boolean;active:boolean;generate:(filters:SelfFilters)=>Promise<void>}){
 const {t}=useI18n();
 const [kinds,setKinds]=useState<SelfFilters["kinds"]>(["single","multi_select","chronology","source_written"]);
 function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);void generate({count:Number(f.get("count")),duration:Number(f.get("duration")),strand:String(f.get("strand")) as SelfFilters["strand"],topic:String(f.get("topic")),history:String(f.get("history")) as SelfFilters["history"],kinds});}
 return <form data-testid="subject-self-exam-builder" className="space-y-4 rounded-lg border bg-background p-4" onSubmit={submit}>
 <h3 className="font-semibold">{t("subject_self_create")}</h3>
 <div className="grid gap-3 sm:grid-cols-2">
 <label className="grid gap-1 text-sm">{t("subject_self_count")}<Input type="number" name="count" min={1} max={60} defaultValue={30} required/></label>
 <label className="grid gap-1 text-sm">{t("subject_exam_minutes")}<Input type="number" name="duration" min={1} max={180} defaultValue={60} required/></label>
 <label className="grid gap-1 text-sm">{t("subject_"+subject)}<select className={field} name="strand"><option value="">{t("subject_all")}</option>{subject==="history"?<><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></>:<option value="english">{t("subject_english")}</option>}</select></label>
 <label className="grid gap-1 text-sm">{t("subject_topic")}<Input name="topic" maxLength={150} placeholder={t("subject_all")}/></label>
 <label className="grid gap-1 text-sm">{t("subject_self_history")}<select name="history" className={field}><option value="all">{t("subject_all")}</option><option value="unanswered">{t("subject_self_unanswered")}</option><option value="incorrect">{t("subject_self_incorrect")}</option></select></label>
 </div>
 <fieldset className="space-y-2"><legend className="text-sm font-medium">{t("subject_question")}</legend><div className="flex flex-wrap gap-3">{(["single","multi_select","chronology","source_written"] as const).map(k=><label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={kinds.includes(k)} onChange={e=>setKinds(old=>e.target.checked?[...old,k]:old.filter(x=>x!==k))}/>{t("subject_"+k)}</label>)}</div></fieldset>
 {active&&<p className="text-sm text-muted-foreground">{t("subject_self_resume_hint")}</p>}
 <Button disabled={busy||active||!kinds.length}>{t("subject_self_generate")}</Button>
 </form>;
}
