import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { BookOpen, GraduationCap, History, LogOut, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { LanguageSelect } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getSubjectHome, createSubjectTeacher, setSubjectTeacherEnabled, createSubjectWorkspace, enrollSubjectStudent, getSubjectWorkspace, publishSubjectQuestion, archiveSubjectQuestion, submitSubjectAnswer, reviewSubjectAnswer, createSubjectStudent, setSubjectEnrollmentActive, endSubjectSession } from "@/lib/subjects.functions";
import { SubjectExams } from "@/components/app/SubjectExams";
import { SubjectLearning } from "@/components/app/SubjectLearning";
import { HISTORY_PROGRAM, SUBJECTS, type Answer, type SubjectQuestion, type TeacherQuestion, type Workspace, type SubjectTeacher, type SubjectAttempt, type SubjectEnrollment } from "@/lib/subjects";

export const Route = createFileRoute("/subjects")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/" });
    return { userId: data.user.id };
  },
  head: () => ({ meta: [{ title: "Subject workspaces" }, { name: "robots", content: "noindex" }] }),
  component: SubjectPortal,
});

type Run = (action: () => Promise<unknown>) => Promise<boolean>;
const fieldClass = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm font-medium">{label}{children}</label>;
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-4 rounded-xl border bg-card p-4 shadow-sm md:p-6"><h2 className="text-lg font-semibold">{title}</h2>{children}</section>;
}
function text(form: FormData, name: string) { return String(form.get(name) ?? ""); }
function parseOrder(value: string) {
  return value.trim().split(/[\s,]+/).map((part) => /^\d+$/.test(part) ? Number(part) - 1 : -1);
}
function displayAnswer(answer: Answer) {
  return typeof answer === "number" ? String(answer + 1) : Array.isArray(answer) ? answer.map((n) => n + 1).join(" → ") : answer;
}

function SubjectPortal() {
  const { t } = useI18n();
  const { userId } = Route.useRouteContext();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [selected, setSelected] = useState("");
  const home = useQuery({ queryKey: ["subjects", userId, "home"], queryFn: () => getSubjectHome(), retry: false });
  const workspace = home.data?.workspaces.find((w) => w.id === selected) ?? home.data?.workspaces[0];
  const detail = useQuery({ queryKey: ["subjects", userId, workspace?.id], queryFn: () => getSubjectWorkspace({ data: { workspaceId: workspace!.id } }), enabled: !!workspace, retry: false });
  const mutation = useMutation({ mutationFn: (action: () => Promise<unknown>) => action(), onSuccess: async () => { await Promise.all([qc.invalidateQueries({ queryKey: ["subjects", userId] }),qc.invalidateQueries({queryKey:["subject-learning",userId]})]); } });
  const run: Run = async (action) => {
    try { await mutation.mutateAsync(action); return true; } catch { return false; }
  };
  async function signOut() {
    if (home.data?.role === "student") await endSubjectSession().catch(() => {});
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/", replace: true });
  }
  return <div className="min-h-screen bg-background">
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 p-4">
        <h1 className="flex items-center gap-2 font-semibold"><GraduationCap className="h-6 w-6 text-primary" />{t("subject_portal")}</h1>
        <div className="flex items-center gap-3">
          {home.data?.role === "owner" && <Link to="/teacher" className="text-sm underline">{t("subject_back")}</Link>}
          {home.data?.role === "student" && home.data.legacyAccess && <Link to="/student" className="text-sm underline">{t("subject_back")}</Link>}
          <LanguageSelect />
          <Button size="sm" variant="outline" onClick={signOut}><LogOut className="mr-1 h-4 w-4" />{t("sign_out")}</Button>
        </div>
      </div>
    </header>
    <main className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
      <div className="rounded-xl border bg-muted/40 p-5"><div className="flex items-center gap-3"><History className="h-8 w-8 text-primary" /><div><h2 className="text-2xl font-bold">{t("subject_history")} · DIM</h2><p className="text-sm text-muted-foreground">{t("subject_demo_hint")}</p></div></div><a className="mt-3 inline-block text-sm font-medium text-primary underline" href={HISTORY_PROGRAM} target="_blank" rel="noreferrer">{t("subject_program")}</a></div>
      {home.isPending && <p role="status">{t("loading")}</p>}
      {home.error && <p role="alert" className="text-destructive">{home.error.message}</p>}
      {mutation.error && <p role="alert" className="rounded-md border border-destructive p-3 text-destructive">{mutation.error.message}</p>}
      {mutation.isSuccess && <p role="status" className="text-sm text-muted-foreground">{t("subject_action_done")}</p>}
      {home.data?.role === "owner" && <OwnerTools teachers={home.data.teachers} run={run} busy={mutation.isPending} />}
      {home.data && home.data.workspaces.length === 0 && <p className="rounded-md border p-4 text-muted-foreground">{t("subject_no_workspace")}</p>}
      {workspace && <Panel title={t("subject_choose_workspace")}><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{home.data?.workspaces.map((w) => <button key={w.id} type="button" aria-pressed={workspace.id === w.id} className={"rounded-lg border p-4 text-left " + (workspace.id === w.id ? "border-primary bg-primary/5" : "hover:bg-muted")} onClick={() => setSelected(w.id)}><BookOpen className="mb-2 h-5 w-5" /><strong>{w.title}</strong><p className="text-sm text-muted-foreground">{t("subject_" + w.subject)} · {w.curriculum_year}</p></button>)}</div></Panel>}
      {detail.isFetching && workspace && <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>}
      {detail.error && <p role="alert" className="text-destructive">{detail.error.message}</p>}
      {workspace && detail.data && (detail.data.role === "student" ? <StudentWorkspace key={"student-"+workspace.id} workspace={workspace} questions={detail.data.questions} attempts={detail.data.attempts} run={run} busy={mutation.isPending} /> : <TeacherWorkspace key={"teacher-"+workspace.id} workspace={workspace} questions={detail.data.questions as TeacherQuestion[]} attempts={detail.data.attempts} roster={detail.data.roster} owner={detail.data.role === "owner"} run={run} busy={mutation.isPending} />)}
      {workspace && detail.data && <SubjectLearning key={"learning-"+workspace.id} workspaceId={workspace.id} userId={userId} teacher={detail.data.role!=="student"} />}
      {workspace && detail.data && <SubjectExams key={"exams-"+workspace.id} workspaceId={workspace.id} userId={userId} teacher={detail.data.role!=="student"} questions={detail.data.questions} roster={detail.data.roster} />}
    </main>
  </div>;
}

function OwnerTools({ teachers, run, busy }: { teachers: SubjectTeacher[]; run: Run; busy: boolean }) {
  const { t } = useI18n();
  async function createTeacher(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const target = e.currentTarget; const f = new FormData(target);
    if (await run(() => createSubjectTeacher({ data: { username: text(f, "username"), displayName: text(f, "name"), password: text(f, "password") } }))) target.reset();
  }
  async function createWorkspace(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const target = e.currentTarget; const f = new FormData(target);
    if (await run(() => createSubjectWorkspace({ data: { teacherId: text(f, "teacher"), subject: "history", title: text(f, "title"), curriculumYear: Number(text(f, "year")) } }))) target.reset();
  }
  return <Panel title={t("subject_teacher_list")}>
    <p className="text-sm text-muted-foreground">{t("subject_owner_hint")}</p>
    <div className="grid gap-4 md:grid-cols-2">
      <form className="grid content-start gap-3 rounded-lg border p-4" onSubmit={createTeacher}>
        <h3 className="font-semibold">{t("subject_create_teacher")}</h3>
        <Field label={t("subject_teacher_name")}><Input name="name" required maxLength={100} /></Field>
        <Field label={t("username")}><Input name="username" required pattern={"[a-zA-Z0-9._\\-]{3,40}"} autoComplete="off" /></Field>
        <Field label={t("subject_password_hint")}><Input name="password" type="password" required minLength={12} autoComplete="new-password" /></Field>
        <Button disabled={busy}>{t("subject_create_teacher")}</Button>
      </form>
      <form className="grid content-start gap-3 rounded-lg border p-4" onSubmit={createWorkspace}>
        <h3 className="font-semibold">{t("subject_create_workspace")}</h3>
        <Field label={t("subject_workspace_name")}><Input name="title" required maxLength={100} /></Field>
        <Field label={t("subject_select_subject")}><select className={fieldClass}>{SUBJECTS.map((s) => <option key={s.id} value={s.id}>{t(s.label)}</option>)}</select></Field>
        <Field label={t("subject_teacher_account")}><select name="teacher" className={fieldClass} required defaultValue=""><option value="" disabled>{t("subject_select_teacher")}</option>{teachers.filter((teacher) => teacher.enabled).map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.display_name} (@{teacher.username})</option>)}</select></Field>
        <Field label={t("subject_year")}><Input name="year" type="number" defaultValue={2027} min={2020} max={2100} required /></Field>
        <Button disabled={busy || !teachers.some((teacher) => teacher.enabled)}>{t("subject_create_workspace")}</Button>
      </form>
    </div>
    {!teachers.length && <p className="text-sm text-muted-foreground">{t("subject_empty_teachers")}</p>}
    {teachers.map((teacher) => <div key={teacher.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"><div className="flex items-center gap-2"><Users className="h-4 w-4" /><span>{teacher.display_name} · @{teacher.username} · {t(teacher.enabled ? "subject_enabled" : "subject_disabled")}</span></div><Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => setSubjectTeacherEnabled({ data: { teacherId: teacher.id, enabled: !teacher.enabled } }))}>{t(teacher.enabled ? "subject_disable" : "subject_enable")}</Button></div>)}
  </Panel>;
}

function QuestionForm({ workspace, run, busy }: { workspace: Workspace; run: Run; busy: boolean }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<"single" | "chronology" | "multi_select" | "source_written">("single");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const target = e.currentTarget; const f = new FormData(target);
    const raw = text(f, "key");
    const options = kind === "source_written" ? [] : text(f, "options").split("\n").map((s) => s.trim()).filter(Boolean);
    const answer = kind === "source_written" ? raw : kind === "single" ? (/^\d+$/.test(raw.trim()) ? Number(raw.trim()) - 1 : -1) : parseOrder(raw);
    if (await run(() => publishSubjectQuestion({ data: { workspaceId: workspace.id, strand: text(f, "strand") === "world_history" ? "world_history" : "az_history", topic: text(f, "topic"), kind, prompt: text(f, "prompt"), sourceText: text(f, "source"), sourceReference: text(f, "reference"), options, answer, explanation: text(f, "explanation"), examOnly: f.get("examOnly") === "on" } }))) target.reset();
  }
  return <form data-testid="subject-question-form" className="grid gap-3" onSubmit={submit}>
    <p className="text-sm text-muted-foreground">{t("subject_publish_note")}</p>
    <div className="grid gap-3 md:grid-cols-3">
      <Field label={t("subject_history")}><select name="strand" className={fieldClass}><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></select></Field>
      <Field label={t("subject_topic")}><Input name="topic" required maxLength={150} /></Field>
      <Field label={t("subject_question")}><select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={fieldClass}>{["single","chronology","multi_select","source_written"].map((k) => <option key={k} value={k}>{t("subject_" + k)}</option>)}</select></Field>
    </div>
    <Field label={t("subject_question")}><Textarea name="prompt" required maxLength={5000} /></Field>
    <Field label={t("subject_source")}><Textarea name="source" required={kind === "source_written"} maxLength={10000} /></Field>
    <Field label={t("subject_reference")}><Input name="reference" maxLength={1000} /></Field>
    {kind !== "source_written" && <Field label={t("subject_options")}><Textarea name="options" required rows={5} /></Field>}
    <Field label={t("subject_key")}><Textarea name="key" required maxLength={5000} /></Field>
    <Field label={t("subject_explanation")}><Textarea name="explanation" maxLength={5000} /></Field>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="examOnly" />{t("subject_exam_only")}</label>
    <Button disabled={busy}>{t("subject_add_question")}</Button>
  </form>;
}

function TeacherWorkspace({ workspace, questions, attempts, roster, owner, run, busy }: { workspace: Workspace; questions: TeacherQuestion[]; attempts: SubjectAttempt[]; roster: SubjectEnrollment[]; owner: boolean; run: Run; busy: boolean }) {
  const { t } = useI18n();
  const [newKey,setNewKey]=useState("");
  async function addStudent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const target=e.currentTarget; const f=new FormData(target);
    setNewKey("");
    if(await run(async()=>{const r=await createSubjectStudent({data:{workspaceId:workspace.id,username:text(f,"username"),firstName:text(f,"firstName"),lastName:text(f,"lastName")}});setNewKey(r.key);}))target.reset();
  }
  async function enroll(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const target = e.currentTarget; const f = new FormData(target);
    if (await run(() => enrollSubjectStudent({ data: { workspaceId: workspace.id, username: text(f, "username"), active: true } }))) target.reset();
  }
  return <div className="grid gap-6">
    <h2 className="text-xl font-semibold">{workspace.title}</h2>
    <Stats attempts={attempts} />
    <Panel title={t("subject_roster")}>
      <details className="rounded-lg border p-3"><summary className="cursor-pointer font-medium">{t("subject_student_create")}</summary><form data-testid="subject-student-create" className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={addStudent}><Field label={t("first_name")}><Input name="firstName" required maxLength={80}/></Field><Field label={t("last_name")}><Input name="lastName" required maxLength={80}/></Field><Field label={t("username")}><Input name="username" required pattern={"[a-zA-Z0-9._\\-]{3,40}"} autoComplete="off"/></Field><Button className="self-end" disabled={busy}>{t("subject_student_create")}</Button></form></details>
      {newKey && <div role="status" className="space-y-2 rounded-lg border p-3"><p className="text-sm font-medium">{t("subject_student_key_once")}</p><code className="block break-all select-all">{newKey}</code><Button size="sm" variant="outline" onClick={()=>setNewKey("")}>{t("subject_exam_close")}</Button></div>}
      {owner && <form className="flex flex-wrap gap-2" onSubmit={enroll}><Input className="max-w-sm" aria-label={t("username")} placeholder={t("username")} name="username" required /><Button disabled={busy}>{t("subject_enroll")}</Button></form>}
      {roster.map((r) => <div key={r.student_id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm"><span>{r.students?.first_name} {r.students?.last_name} @{r.students?.username} · {t(r.active ? "subject_enabled" : "subject_disabled")}</span>{<Button variant="outline" size="sm" disabled={busy} onClick={()=>void run(()=>setSubjectEnrollmentActive({data:{workspaceId:workspace.id,studentId:r.student_id,active:!r.active}}))}>{t(r.active?"subject_remove":"subject_enrollment_restore")}</Button>}</div>)}
    </Panel>
    <Panel title={t("subject_add_question")}><QuestionForm workspace={workspace} run={run} busy={busy} /></Panel>
    <Panel title={t("subject_question_bank")}>
      {questions.length === 0 && <p>{t("subject_no_questions")}</p>}
      {questions.map((q) => <article key={q.id} className="space-y-2 border-t pt-3"><p className="text-xs text-muted-foreground">{t("subject_" + q.strand)} · {q.topic} · {t("subject_" + q.kind)} {q.exam_only && " · " + t("subject_exam_only")}</p><p className="whitespace-pre-wrap font-medium">{q.prompt}</p>{q.source_text && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{q.source_text}</p>}{q.options.map((o, i) => <p key={i} className="text-sm">{i + 1}. {o}</p>)}<p className="text-sm">{t("subject_key")}: {displayAnswer(q.answer_key)}</p><p className="text-sm">{q.explanation}</p>{q.active ? <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => archiveSubjectQuestion({ data: { workspaceId: workspace.id, questionId: q.id } }))}>{t("subject_archive")}</Button> : <p className="text-sm text-muted-foreground">{t("subject_archived")}</p>}</article>)}
    </Panel>
    <Panel title={t("subject_recent")}>{attempts.length === 0 && <p>{t("subject_no_attempts")}</p>}{attempts.map((a) => <AttemptReview key={a.id} workspace={workspace} attempt={a} question={questions.find((q) => q.id === a.question_id)} name={roster.find((r) => r.student_id === a.student_id)?.students?.username} run={run} busy={busy} />)}</Panel>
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

function StudentWorkspace({ workspace, questions, attempts, run, busy }: { workspace: Workspace; questions: SubjectQuestion[]; attempts: SubjectAttempt[]; run: Run; busy: boolean }) {
  const { t } = useI18n();
  const [strand, setStrand] = useState("");
  const [filter, setFilter] = useState("");
  const filtered = questions.filter((q) => (!strand || q.strand === strand) && (!filter || q.topic.toLocaleLowerCase().includes(filter.toLocaleLowerCase())));
  const [questionId, setQuestionId] = useState("");
  const question = filtered.find((q) => q.id === questionId) ?? filtered[0];
  return <div className="space-y-6">
    <h2 className="text-xl font-semibold">{workspace.title} · {t("subject_practice")}</h2><Stats attempts={attempts} />
    <Panel title={t("subject_practice")}>
      <div className="grid gap-3 sm:grid-cols-2"><Field label={t("subject_history")}><select value={strand} onChange={(e) => setStrand(e.target.value)} className={fieldClass}><option value="">{t("subject_all")}</option><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></select></Field><Field label={t("subject_filter")}><Input value={filter} onChange={(e) => setFilter(e.target.value)} /></Field></div>
      {filtered.length > 0 && <Field label={t("subject_question")}><select value={question?.id ?? ""} className={fieldClass} onChange={(e) => setQuestionId(e.target.value)}>{filtered.map((q) => <option key={q.id} value={q.id}>{q.topic} · {q.prompt.slice(0, 75)}</option>)}</select></Field>}
      {question ? <StudentQuestion key={question.id} workspace={workspace} question={question} run={run} busy={busy} /> : <p>{t("subject_no_questions")}</p>}
    </Panel>
    <Panel title={t("subject_recent")}>{attempts.length === 0 && <p>{t("subject_no_attempts")}</p>}{attempts.map((a) => <article key={a.id} className="space-y-1 border-t pt-3 text-sm"><p className="font-medium">{questions.find((q) => q.id === a.question_id)?.prompt ?? t("subject_archived")}</p><p>{t("subject_answer")}: {displayAnswer(a.submitted_answer)}</p><p>{a.score === null ? t("subject_pending") : t("subject_score") + ": " + a.score + " / 1"}</p>{a.feedback && <p className="whitespace-pre-wrap">{t("subject_feedback")}: {a.feedback}</p>}</article>)}</Panel>
  </div>;
}

function StudentQuestion({ workspace, question, run, busy }: { workspace: Workspace; question: SubjectQuestion; run: Run; busy: boolean }) {
  const { t } = useI18n();
  const [result, setResult] = useState<{ score: number | null; feedback: string | null } | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    const raw = text(f, "answer");
    const answer = question.kind === "single" ? (raw === "" ? -1 : Number(raw)) : question.kind === "chronology" ? parseOrder(raw) : question.kind === "multi_select" ? f.getAll("answer").map(Number) : raw;
    await run(async () => { const response = await submitSubjectAnswer({ data: { workspaceId: workspace.id, questionId: question.id, answer } }); setResult(response); return response; });
  }
  return <form data-testid="subject-practice-question" onSubmit={submit} className="space-y-4 rounded-lg border bg-background p-4">
    <p className="text-xs text-muted-foreground">{question.topic} · {t("subject_" + question.kind)}</p>
    {question.source_text && <blockquote className="whitespace-pre-wrap rounded-md border-l-4 border-primary bg-muted p-4 text-sm">{question.source_text}{question.source_reference && <footer className="mt-2 text-xs text-muted-foreground">{question.source_reference}</footer>}</blockquote>}
    <p className="whitespace-pre-wrap font-semibold">{question.prompt}</p>
    {question.kind === "single" ? <fieldset className="space-y-2">{question.options.map((option, i) => <label key={i} className="flex cursor-pointer items-center gap-3 rounded-md border p-3"><input type="radio" name="answer" value={i} required />{option}</label>)}</fieldset> : question.kind === "multi_select" ? <fieldset className="space-y-2">{question.options.map((option, i) => <label key={i} className="flex cursor-pointer items-center gap-3 rounded-md border p-3"><input type="checkbox" name="answer" value={i} />{option}</label>)}</fieldset> : question.kind === "chronology" ? <><ol className="list-decimal space-y-1 pl-6">{question.options.map((option, i) => <li key={i}>{option}</li>)}</ol><Field label={t("subject_order_hint")}><Input name="answer" required placeholder="3 1 2" /></Field></> : <Field label={t("subject_answer")}><Textarea name="answer" rows={6} required maxLength={5000} /></Field>}
    <Button disabled={busy}>{t("subject_submit")}</Button>
    {result && <div role="status" className="rounded-md border bg-muted p-3 text-sm"><strong>{result.score === null ? t("subject_pending") : result.score === 1 ? t("subject_correct") : t("subject_wrong")}</strong>{result.feedback && <p className="mt-2 whitespace-pre-wrap">{result.feedback}</p>}</div>}
  </form>;
}
