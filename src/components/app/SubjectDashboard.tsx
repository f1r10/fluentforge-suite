import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useState, useDeferredValue, type FormEvent, type ReactNode } from "react";
import { BookOpen, GraduationCap, History, LogOut, Users, LayoutDashboard, FileQuestion, LibraryBig, ClipboardList, Map, Inbox, Headphones, BookType, ScrollText, FileUp, Search, Images, FolderTree, UsersRound, FolderOpen, Bell, MessageSquare, ChartColumn, Radio, Trash2, Download, Settings, Scroll, Database, Timer } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { LanguageSelect } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getSubjectHome, getSubjectWorkspace, listSubjectQuestions, archiveSubjectQuestion, reviewSubjectAnswer, createSubjectStudent, setSubjectEnrollmentActive, rotateSubjectStudentKey, endSubjectSession } from "@/lib/subjects.functions";
import { SubjectQuestionEditor } from "@/components/app/SubjectQuestionEditor";
import {SubjectPracticeQuestion} from "@/components/app/SubjectPracticeQuestion";
import {SubjectBackups} from "@/components/app/SubjectBackups";
import {SubjectAnalytics,SubjectMonitor,SubjectTrash,SubjectAudit,SubjectExports,SubjectSettings} from "@/components/app/SubjectOperations";
import {SubjectInbox,SubjectNotifications} from "@/components/app/SubjectCommunications";
import {SubjectCatalogs} from "@/components/app/SubjectCatalogs";
import {SubjectTopics,SubjectGroups} from "@/components/app/SubjectOrganization";
import {listSubjectRoster} from "@/lib/subject-organization.functions";
import {SubjectMediaLibrary} from "@/components/app/SubjectMedia";
import { SubjectImports } from "@/components/app/SubjectImports";
import { SubjectExams } from "@/components/app/SubjectExams";
import { HistoryAtlas } from "@/components/app/HistoryAtlas";
import { SubjectLearning } from "@/components/app/SubjectLearning";
import { HISTORY_PROGRAM, type SubjectType, type Answer, type SubjectQuestion, type TeacherQuestion, type Workspace, type SubjectAttempt, type SubjectEnrollment } from "@/lib/subjects";

type Run = (action: () => Promise<unknown>) => Promise<boolean>;
const fieldClass = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm font-medium">{label}{children}</label>;
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-4 rounded-xl border bg-card p-4 shadow-sm md:p-6"><h2 className="text-lg font-semibold">{title}</h2>{children}</section>;
}
function text(form: FormData, name: string) { return String(form.get(name) ?? ""); }
function displayAnswer(answer: Answer) {
  return typeof answer === "number" ? String(answer + 1) : Array.isArray(answer) ? answer.map((n) => n + 1).join(" → ") : answer;
}

type Page="self_exam"|"backups"|"analytics"|"monitor"|"trash"|"audit"|"exports"|"settings"|"inbox"|"notifications"|"catalogs"|"topics"|"groups"|"media"|"sources"|"overview"|"students"|"questions"|"situations"|"library"|"exams"|"review"|"atlas"|"reading"|"listening"|"vocabulary";
export function SubjectDashboard({userId,subject}:{userId:string;subject:SubjectType}){
  const {t}=useI18n();const qc=useQueryClient();const navigate=useNavigate();const [selected,setSelected]=useState("");const [page,setPage]=useState<Page>("overview");
  const home=useQuery({queryKey:["subjects",userId,"home"],queryFn:()=>getSubjectHome(),retry:false});
  const workspaces=(home.data?.workspaces??[]).filter(w=>w.subject===subject);
  const workspace=workspaces.find(w=>w.id===selected)??workspaces[0];
  const detail=useQuery({queryKey:["subjects",userId,workspace?.id],queryFn:()=>getSubjectWorkspace({data:{workspaceId:workspace!.id}}),enabled:!!workspace&&home.data?.role!=="owner",retry:false});
  const mutation=useMutation({mutationFn:(fn:()=>Promise<unknown>)=>fn(),onSuccess:async()=>{await Promise.all([qc.invalidateQueries({queryKey:["subjects"]}),qc.invalidateQueries({queryKey:["subject-learning",userId]}),qc.invalidateQueries({queryKey:["subject-topics"]}),qc.invalidateQueries({queryKey:["subject-roster"]})]);}});
  const run:Run=async fn=>{try{await mutation.mutateAsync(fn);return true;}catch{return false;}};
  async function signOut(){if(home.data?.role==="student"||home.data?.role==="teacher")await endSubjectSession().catch(()=>{});await qc.cancelQueries();qc.clear();await supabase.auth.signOut();navigate({to:"/",replace:true});}
  const teacher=home.data?.role==="teacher";
  const nav:{id:Page;label:string;icon:typeof BookOpen}[]=[{id:"overview",label:"dashboard",icon:LayoutDashboard},...(teacher?[{id:"students" as const,label:"students",icon:Users},{id:"groups" as const,label:"subject_groups_title",icon:UsersRound}]:[]),{id:"questions",label:"subject_question_bank",icon:FileQuestion},...(subject==="history"?[{id:"situations" as const,label:"history_situations",icon:ScrollText}]:[]),...(teacher?[{id:"media" as const,label:"subject_media_library",icon:Images}]:[]),{id:"library",label:"library",icon:LibraryBig},...(teacher?[{id:"sources" as const,label:"subject_import_title",icon:FileUp},{id:"topics" as const,label:"subject_topics_title",icon:FolderTree}]:[]),...(subject==="history"?[{id:"atlas" as const,label:"history_atlas",icon:Map}]:[{id:"vocabulary" as const,label:"vocabulary",icon:BookType},{id:"reading" as const,label:"readings",icon:BookOpen},{id:"listening" as const,label:"listenings",icon:Headphones}]),{id:"catalogs",label:"subject_catalogs_title",icon:FolderOpen},{id:"exams",label:"exams",icon:ClipboardList},{id:"self_exam",label:"subject_self_title",icon:Timer},{id:"review",label:"subject_recent",icon:Inbox},{id:"inbox",label:"subject_inbox_title",icon:MessageSquare},{id:"notifications",label:"subject_notifications_title",icon:Bell},...(teacher?[{id:"monitor" as const,label:"subject_monitor_title",icon:Radio}]:[]),{id:"analytics",label:"subject_analytics_title",icon:ChartColumn},...(teacher?[{id:"audit" as const,label:"subject_audit_title",icon:Scroll},{id:"trash" as const,label:"subject_trash_title",icon:Trash2},{id:"exports" as const,label:"subject_export_title",icon:Download},{id:"backups" as const,label:"subject_backup_title",icon:Database},{id:"settings" as const,label:"subject_settings_title",icon:Settings}]:[])];
  const data=detail.data;
  return <div className="flex min-h-screen flex-col bg-background md:flex-row">
  <aside className="border-b bg-sidebar md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:border-b-0 md:border-r"><div className="p-4"><h1 className="flex items-center gap-2 text-lg font-bold">{subject==="history"?<History className="h-6 w-6 text-primary"/>:<GraduationCap className="h-6 w-6 text-primary"/>}{t("subject_"+subject)}</h1><p className="mt-1 text-xs text-muted-foreground">{teacher?t("subject_teacher_login"):t("student_sign_in")}</p></div><nav className="flex gap-1 overflow-x-auto p-2 md:flex-1 md:flex-col md:overflow-y-auto">{nav.map(n=><button type="button" key={n.id} data-testid={"subject-nav-"+n.id} onClick={()=>setPage(n.id)} aria-current={page===n.id?"page":undefined} className={"flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-left text-sm "+(page===n.id?"bg-sidebar-accent font-semibold text-primary":"hover:bg-sidebar-accent")}><n.icon className="h-4 w-4"/>{t(n.label)}</button>)}</nav><div className="flex flex-wrap gap-2 border-t p-3 md:block md:space-y-2"><LanguageSelect/><Button variant="outline" size="sm" onClick={signOut}><LogOut className="mr-1 h-4 w-4"/>{t("sign_out")}</Button></div></aside>
  <main className="min-w-0 flex-1 space-y-5 p-4 md:p-8"><header className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-2xl font-bold">{t(nav.find(n=>n.id===page)?.label??"dashboard")}</h2>{workspace&&<select aria-label={t("subject_choose_workspace")} className="max-w-xs rounded border bg-background p-2 text-sm" value={workspace.id} onChange={e=>{setSelected(e.target.value);setPage("overview");}}>{workspaces.map(w=><option key={w.id} value={w.id}>{w.title} · {t("subject_"+w.subject)} · {w.curriculum_year}</option>)}</select>}</header>
  {home.error&&<p role="alert" className="text-destructive">{home.error.message}</p>}{detail.error&&<p role="alert" className="text-destructive">{detail.error.message}</p>}{mutation.error&&<p role="alert" className="text-destructive">{mutation.error.message}</p>}
  {home.isPending||detail.isFetching?<p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>:null}
  {!workspace&&!home.isPending&&<p className="rounded-lg border p-5">{t("subject_no_workspace")}</p>}
  {workspace&&data&&<>
    {page==="overview"&&<><div className="rounded-xl border bg-card p-5"><h3 className="text-xl font-semibold">{workspace.title}</h3><p className="text-sm text-muted-foreground">{t("subject_"+subject)} · {workspace.curriculum_year}</p>{subject==="history"&&<a href={HISTORY_PROGRAM} target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm text-primary underline">{t("subject_program")}</a>}</div><Stats attempts={data.attempts}/><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{nav.filter(n=>n.id!=="overview").map(n=><button key={n.id} onClick={()=>setPage(n.id)} type="button" className="rounded-xl border bg-card p-5 text-left hover:bg-muted"><n.icon className="mb-2 h-6 w-6 text-primary"/><strong>{t(n.label)}</strong></button>)}</div></>}
    {["students","questions","situations","review"].includes(page)&&(teacher?<TeacherWorkspace key={"teacher-"+workspace.id+"-"+page} workspace={workspace} questions={data.questions as TeacherQuestion[]} attempts={data.attempts} roster={data.roster} run={run} busy={mutation.isPending} page={page} userId={userId}/>:<StudentWorkspace key={"student-"+workspace.id+"-"+page} workspace={workspace} questions={data.questions} attempts={data.attempts} run={run} busy={mutation.isPending} page={page}/>)}
    {(["library","reading","listening","vocabulary"].includes(page))&&<SubjectLearning key={workspace.id+"-"+page} workspaceId={workspace.id} userId={userId} teacher={teacher} subject={subject} materialKind={page==="reading"||page==="listening"||page==="vocabulary"?page:"library"}/>}
    {(page==="exams"||page==="self_exam")&&<SubjectExams key={workspace.id+page} selfOnly={page==="self_exam"} workspaceId={workspace.id} userId={userId} teacher={teacher} subject={subject} questions={data.questions} roster={data.roster}/>}
    {page==="analytics"&&<SubjectAnalytics key={workspace.id} workspaceId={workspace.id} userId={userId} teacher={teacher}/>}
    {page==="monitor"&&teacher&&<SubjectMonitor key={workspace.id} workspaceId={workspace.id}/>}
    {page==="audit"&&teacher&&<SubjectAudit key={workspace.id} workspaceId={workspace.id}/>}
    {page==="trash"&&teacher&&<SubjectTrash key={workspace.id} workspaceId={workspace.id}/>}
    {page==="exports"&&teacher&&<SubjectExports key={workspace.id} workspaceId={workspace.id}/>}
    {page==="backups"&&teacher&&<SubjectBackups key={workspace.id} workspaceId={workspace.id} userId={userId}/>}
    {page==="settings"&&teacher&&<SubjectSettings key={workspace.id} workspace={workspace}/>}
    {page==="inbox"&&<SubjectInbox key={workspace.id} workspaceId={workspace.id} userId={userId} teacher={teacher}/>}
    {page==="notifications"&&<SubjectNotifications key={workspace.id} workspaceId={workspace.id} userId={userId} teacher={teacher}/>}
    {page==="catalogs"&&<SubjectCatalogs key={workspace.id} workspace={workspace} userId={userId} teacher={teacher}/>}
    {page==="topics"&&teacher&&<SubjectTopics key={workspace.id} workspace={workspace}/>}
    {page==="groups"&&teacher&&<SubjectGroups key={workspace.id} workspace={workspace}/>}
    {page==="media"&&teacher&&<SubjectMediaLibrary key={workspace.id} workspace={workspace}/>}
    {page==="sources"&&teacher&&<SubjectImports key={workspace.id} workspace={workspace} userId={userId}/>}
    {page==="atlas"&&subject==="history"&&<HistoryAtlas/>}
  </>}
  </main></div>;
}
function TeacherWorkspace({ workspace, questions, attempts, roster, run, busy,page,userId }: { workspace: Workspace; questions: TeacherQuestion[]; attempts: SubjectAttempt[]; roster: SubjectEnrollment[]; run: Run; busy: boolean;page:Page;userId:string }) {
  const { t } = useI18n();
  const [newKey,setNewKey]=useState("");
  const [confirmRotate,setConfirmRotate]=useState("");
  const [bankSearch,setBankSearch]=useState("");
  const [bankStrand,setBankStrand]=useState("");
  const [bankStatus,setBankStatus]=useState("active");
  const [bankPage,setBankPage]=useState(0);
  const [importOpen,setImportOpen]=useState(false);const [forceOcr,setForceOcr]=useState(false);
  const [bankGrade,setBankGrade]=useState("");const [bankPeriod,setBankPeriod]=useState("");
  const [rosterPage,setRosterPage]=useState(0);const [rosterSearch,setRosterSearch]=useState("");const deferredRoster=useDeferredValue(rosterSearch);
  const rosterQuery=useQuery({queryKey:["subject-roster",workspace.id,"all",deferredRoster,rosterPage],queryFn:()=>listSubjectRoster({data:{workspaceId:workspace.id,search:deferredRoster,page:rosterPage,activeOnly:false}}),enabled:page==="students",retry:false});
  const search=useDeferredValue(bankSearch);
  const bankQuery=useQuery({queryKey:["subjects",workspace.id,"question-bank",search,bankStrand,bankStatus,bankGrade,bankPeriod,bankPage,page],queryFn:()=>listSubjectQuestions({data:{workspaceId:workspace.id,page:bankPage,search,strand:bankStrand as ""|"english"|"az_history"|"world_history",status:bankStatus as "all"|"active"|"archived",grade:bankGrade?Number(bankGrade):undefined,period:bankPeriod,section:page==="situations"?"situations":"questions"}}),enabled:page==="questions"||page==="situations",retry:false});
  const bank=(bankQuery.data?.rows??[]) as TeacherQuestion[];
  async function addStudent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const target=e.currentTarget; const f=new FormData(target);
    setNewKey("");
    if(await run(async()=>{const r=await createSubjectStudent({data:{workspaceId:workspace.id,username:text(f,"username"),firstName:text(f,"firstName"),lastName:text(f,"lastName")}});setNewKey(r.key);}))target.reset();
  }
  return <div className="grid gap-6">
    {page==="students"&&<Panel title={t("subject_roster")}>
      <details className="rounded-lg border p-3"><summary className="cursor-pointer font-medium">{t("subject_student_create")}</summary><form data-testid="subject-student-create" className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={addStudent}><Field label={t("first_name")}><Input name="firstName" required maxLength={80}/></Field><Field label={t("last_name")}><Input name="lastName" required maxLength={80}/></Field><Field label={t("username")}><Input name="username" required pattern={"[a-zA-Z0-9._\\-]{3,40}"} autoComplete="off"/></Field><Button className="self-end" disabled={busy}>{t("subject_student_create")}</Button></form></details>
      {newKey && <div role="status" className="space-y-2 rounded-lg border p-3"><p className="text-sm font-medium">{t("subject_student_key_once")}</p><code className="block break-all select-all">{newKey}</code><Button size="sm" variant="outline" onClick={()=>setNewKey("")}>{t("subject_exam_close")}</Button></div>}
      <Input value={rosterSearch} maxLength={200} placeholder={t("subject_filter")} onChange={e=>{setRosterSearch(e.target.value);setRosterPage(0);}}/>{rosterQuery.error&&<p role="alert" className="text-destructive">{rosterQuery.error.message}</p>}
      {(rosterQuery.data?.rows??[]).map((r) => <div key={r.student_id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm"><span>{r.students?.first_name} {r.students?.last_name} @{r.students?.username} · {t(r.active ? "subject_enabled" : "subject_disabled")}</span>{<div className="flex flex-wrap gap-2">{r.active&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>{if(confirmRotate!==r.student_id){setConfirmRotate(r.student_id);return;}setConfirmRotate("");setNewKey("");void run(async()=>{const result=await rotateSubjectStudentKey({data:{workspaceId:workspace.id,studentId:r.student_id}});setNewKey(result.key);});}}>{t(confirmRotate===r.student_id?"subject_key_confirm":"subject_key_rotate")}</Button>}<Button variant="outline" size="sm" disabled={busy} onClick={()=>void run(()=>setSubjectEnrollmentActive({data:{workspaceId:workspace.id,studentId:r.student_id,active:!r.active}}))}>{t(r.active?"subject_remove":"subject_enrollment_restore")}</Button></div>}</div>)}
    <BankPagination page={rosterPage} total={rosterQuery.data?.total??0} pageSize={rosterQuery.data?.pageSize??40} setPage={setRosterPage}/></Panel>}
    {(page==="questions"||page==="situations")&&<><div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3"><strong>{t("subject_question_bank")}</strong><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={()=>{setForceOcr(false);setImportOpen(true);}}><FileUp className="h-4 w-4"/>{t("import_document")}</Button><Button data-testid="subject-bank-ocr" type="button" onClick={()=>{setForceOcr(true);setImportOpen(true);}}><FileUp className="h-4 w-4"/>{t("subject_bank_ocr")}</Button>{importOpen&&<Button type="button" variant="ghost" onClick={()=>setImportOpen(false)}>{t("subject_exam_close")}</Button>}</div></div>{importOpen&&<SubjectImports key={workspace.id+String(forceOcr)} workspace={workspace} userId={userId} forceOcrDefault={forceOcr} situationDefault={page==="situations"}/> }<Panel title={t("subject_add_question")}><SubjectQuestionEditor workspace={workspace} run={run} busy={busy} situation={page==="situations"} /></Panel>
    <Panel title={t(page==="situations"?"history_situations":"subject_question_bank")}>
      <div className="grid gap-2 md:grid-cols-3"><label className="flex items-center gap-2"><Search className="h-4 w-4"/><Input value={bankSearch} placeholder={t("subject_filter")} onChange={e=>{setBankSearch(e.target.value);setBankPage(0);}}/></label><select className={fieldClass} value={bankStrand} onChange={e=>{setBankStrand(e.target.value);setBankPage(0);}}><option value="">{t("subject_all")}</option>{workspace.subject==="english"?<option value="english">{t("subject_english")}</option>:<><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></>}</select><select className={fieldClass} value={bankStatus} onChange={e=>{setBankStatus(e.target.value);setBankPage(0);}}><option value="active">{t("subject_enabled")}</option><option value="archived">{t("subject_archived")}</option><option value="all">{t("subject_all")}</option></select></div><p className="text-xs text-muted-foreground">{bankQuery.data?.total??0} {t("subject_question")}</p>{bankQuery.isFetching&&<p role="status">{t("loading")}</p>}{bankQuery.error&&<p role="alert" className="text-destructive">{bankQuery.error.message}</p>}
      <div className="grid gap-2 sm:grid-cols-2"><label className="grid gap-1 text-sm">{t("subject_grade")}<select className={fieldClass} value={bankGrade} onChange={e=>{setBankGrade(e.target.value);setBankPage(0);}}><option value="">{t("subject_all")}</option>{Array.from({length:12},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></label><label className="grid gap-1 text-sm">{t("subject_period")}<Input value={bankPeriod} maxLength={100} onChange={e=>{setBankPeriod(e.target.value);setBankPage(0);}}/></label></div>
      {!bankQuery.isFetching&&bank.length === 0 && <p>{t("subject_no_questions")}</p>}
      {bank.map((q) => <article key={q.id} className="space-y-2 border-t pt-3"><p className="text-xs text-muted-foreground">{t("subject_" + q.strand)} · {q.topic} · {t("subject_" + q.kind)} {q.exam_only && " · " + t("subject_exam_only")}</p><p className="whitespace-pre-wrap font-medium">{q.prompt}</p>{q.image_url&&<img src={q.image_url} alt={q.image_name??t("subject_media_question_image")} className="max-h-80 max-w-full rounded border object-contain"/>}{q.source_text && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{q.source_text}</p>}{q.options.map((o, i) => <p key={i} className="text-sm">{i + 1}. {o}</p>)}<p className="text-sm">{t("subject_key")}: {displayAnswer(q.answer_key)}</p><p className="text-sm">{q.explanation}</p>{q.active ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => archiveSubjectQuestion({ data: { workspaceId: workspace.id, questionId: q.id } }))}>{t("subject_archive")}</Button> : <p className="text-sm text-muted-foreground">{t("subject_archived")}</p>}</article>)}
    <BankPagination page={bankPage} total={bankQuery.data?.total??0} pageSize={bankQuery.data?.pageSize??30} setPage={setBankPage}/></Panel></>}
    {page==="review"&&<Panel title={t("subject_recent")}>{attempts.length === 0 && <p>{t("subject_no_attempts")}</p>}{attempts.map((a) => <AttemptReview key={a.id} workspace={workspace} attempt={a} question={questions.find((q) => q.id === a.question_id)} name={roster.find((r) => r.student_id === a.student_id)?.students?.username} run={run} busy={busy} />)}</Panel>}
  </div>;
}
function Stats({ attempts }: { attempts: SubjectAttempt[] }) {
  const { t } = useI18n();
  const scored = attempts.filter((a) => a.score !== null);
  const mean = scored.length ? Math.round(scored.reduce((sum, a) => sum + Number(a.score), 0) * 100 / scored.length) + "%" : "—";
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[[t("subject_count"), attempts.length], [t("subject_score"), mean], [t("subject_correct"), scored.filter((a) => Number(a.score) === 1).length], [t("subject_manual"), attempts.length - scored.length]].map(([label, value]) => <div key={label} className="rounded-lg border bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold">{value}</p></div>)}</div>;
}

function AttemptReview({ workspace, attempt, question, name, run, busy }: { workspace: Workspace; attempt: SubjectAttempt; question?: TeacherQuestion; name?: string; run: Run; busy: boolean }) {
  const { t } = useI18n();
  async function review(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    const score = Number(text(f, "score")) as 0 | 0.5 | 1;
    await run(() => reviewSubjectAnswer({ data: { workspaceId: workspace.id, attemptId: attempt.id, score, feedback: text(f, "feedback") } }));
  }
  return <article className="space-y-2 border-t pt-3 text-sm"><p className="font-medium">{name ?? "—"} · {question?.prompt ?? attempt.question_id}</p><p className="whitespace-pre-wrap">{t("subject_answer")}: {displayAnswer(attempt.submitted_answer)}</p>{attempt.score === null ? <form className="grid gap-2 rounded-md bg-muted/50 p-3" onSubmit={review}>{question && <p className="whitespace-pre-wrap">{t("subject_key")}: {displayAnswer(question.answer_key)}</p>}<Field label={t("subject_review_score")}><select name="score" className={fieldClass}><option value="0">0</option><option value="0.5">0.5</option><option value="1">1</option></select></Field><Field label={t("subject_feedback")}><Textarea name="feedback" required maxLength={5000} /></Field><Button size="sm" disabled={busy}>{t("subject_review")}</Button></form> : <p>{t("subject_score")}: {attempt.score} / 1 · {attempt.feedback}</p>}</article>;
}

function StudentWorkspace({ workspace, questions, attempts, run, busy,page }: { workspace: Workspace; questions: SubjectQuestion[]; attempts: SubjectAttempt[]; run: Run; busy: boolean;page:Page }) {
  const { t } = useI18n();
  const [strand, setStrand] = useState("");
  const [filter, setFilter] = useState("");
  const [bankPage,setBankPage]=useState(0);
  const search=useDeferredValue(filter);
  const bankQuery=useQuery({queryKey:["subjects",workspace.id,"practice",search,strand,bankPage,page],queryFn:()=>listSubjectQuestions({data:{workspaceId:workspace.id,page:bankPage,search,strand:strand as ""|"english"|"az_history"|"world_history",section:page==="situations"?"situations":"questions"}}),enabled:page!=="review",retry:false});
  const filtered=bankQuery.data?.rows??[];
  const [questionId, setQuestionId] = useState("");
  const question = filtered.find((q) => q.id === questionId) ?? filtered[0];
  return <div className="space-y-6">
    {page!=="review"&&<Panel title={t("subject_practice")}>
      <div className="grid gap-3 sm:grid-cols-2"><Field label={t("subject_"+workspace.subject)}><select value={strand} onChange={(e) => {setStrand(e.target.value);setBankPage(0);}} className={fieldClass}><option value="">{t("subject_all")}</option>{workspace.subject==="english"?<option value="english">{t("subject_english")}</option>:<><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></>}</select></Field><Field label={t("subject_filter")}><Input value={filter} onChange={(e) => {setFilter(e.target.value);setBankPage(0);}} /></Field></div>
      {filtered.length > 0 && <Field label={t("subject_question")}><select value={question?.id ?? ""} className={fieldClass} onChange={(e) => setQuestionId(e.target.value)}>{filtered.map((q) => <option key={q.id} value={q.id}>{q.topic} · {q.prompt.slice(0, 75)}</option>)}</select></Field>}
      {bankQuery.error&&<p role="alert" className="text-destructive">{bankQuery.error.message}</p>}{bankQuery.isFetching&&<p role="status">{t("loading")}</p>}<BankPagination page={bankPage} total={bankQuery.data?.total??0} pageSize={bankQuery.data?.pageSize??30} setPage={setBankPage}/>
      {question ? <SubjectPracticeQuestion key={question.id} workspace={workspace} question={question} run={run} busy={busy} /> : <p>{t("subject_no_questions")}</p>}
    </Panel>}
    {page==="review"&&<Panel title={t("subject_recent")}>{attempts.length === 0 && <p>{t("subject_no_attempts")}</p>}{attempts.map((a) => <article key={a.id} className="space-y-1 border-t pt-3 text-sm"><p className="font-medium">{questions.find((q) => q.id === a.question_id)?.prompt ?? t("subject_archived")}</p><p>{t("subject_answer")}: {displayAnswer(a.submitted_answer)}</p><p>{a.score === null ? t("subject_pending") : t("subject_score") + ": " + a.score + " / 1"}</p>{a.feedback && <p className="whitespace-pre-wrap">{t("subject_feedback")}: {a.feedback}</p>}</article>)}</Panel>}
  </div>;
}

function BankPagination({page,total,pageSize,setPage}:{page:number;total:number;pageSize:number;setPage:(page:number)=>void}){
 const {t}=useI18n();const pages=Math.max(1,Math.ceil(total/pageSize));
 return <div className="flex items-center justify-between gap-2"><Button variant="outline" type="button" size="sm" disabled={page===0} onClick={()=>setPage(Math.max(0,page-1))}>{t("subject_page_previous")}</Button><span className="text-sm">{page+1} / {pages} · {total}</span><Button variant="outline" type="button" size="sm" disabled={page+1>=pages} onClick={()=>setPage(page+1)}>{t("subject_page_next")}</Button></div>;
}
