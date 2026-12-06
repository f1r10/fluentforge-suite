import {useState,type FormEvent,type ReactNode} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Textarea} from "@/components/ui/textarea";
import {useI18n} from "@/lib/i18n";
import {submitSubjectAnswer} from "@/lib/subjects.functions";
import type {Workspace,SubjectQuestion} from "@/lib/subjects";
type Run=(action:()=>Promise<unknown>)=>Promise<boolean>;
function Field({label,children}:{label:string;children:ReactNode}){return <label className="grid gap-1.5 text-sm font-medium">{label}{children}</label>;}
function text(form:FormData,name:string){return String(form.get(name)??"");}
function parseOrder(value:string){return value.trim().split(/[\s,]+/).map(part=>/^\d+$/.test(part)?Number(part)-1:-1);}
export function SubjectPracticeQuestion({ workspace, question, run, busy }: { workspace: Workspace; question: SubjectQuestion; run: Run; busy: boolean }) {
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
    <p className="whitespace-pre-wrap font-semibold">{question.prompt}</p>{question.image_url&&<img src={question.image_url} alt={question.image_name??t("subject_media_question_image")} className="max-h-[36rem] max-w-full rounded border object-contain"/>}
    {question.kind === "single" ? <fieldset className="space-y-2">{question.options.map((option, i) => <label key={i} className="flex cursor-pointer items-center gap-3 rounded-md border p-3"><input type="radio" name="answer" value={i} required />{option}</label>)}</fieldset> : question.kind === "multi_select" ? <fieldset className="space-y-2">{question.options.map((option, i) => <label key={i} className="flex cursor-pointer items-center gap-3 rounded-md border p-3"><input type="checkbox" name="answer" value={i} />{option}</label>)}</fieldset> : question.kind === "chronology" ? <><ol className="list-decimal space-y-1 pl-6">{question.options.map((option, i) => <li key={i}>{option}</li>)}</ol><Field label={t("subject_order_hint")}><Input name="answer" required placeholder="3 1 2" /></Field></> : <Field label={t("subject_answer")}><Textarea name="answer" rows={6} required maxLength={5000} /></Field>}
    <Button disabled={busy}>{t("subject_submit")}</Button>
    {result && <div role="status" className="rounded-md border bg-muted p-3 text-sm"><strong>{result.score === null ? t("subject_pending") : result.score === 1 ? t("subject_correct") : t("subject_wrong")}</strong>{result.feedback && <p className="mt-2 whitespace-pre-wrap">{result.feedback}</p>}</div>}
  </form>;
}

