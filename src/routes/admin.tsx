import {createFileRoute,Link,redirect,useNavigate} from "@tanstack/react-router";
import {useQuery,useMutation,useQueryClient} from "@tanstack/react-query";
import {useState,type FormEvent,type ReactNode} from "react";
import {ShieldCheck,BookOpen,History,LogOut,Users} from "lucide-react";
import {supabase} from "@/integrations/supabase/client";
import {useI18n} from "@/lib/i18n";
import {LanguageSelect} from "@/components/app/common";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {getSubjectHome,createSubjectTeacher,setSubjectTeacherEnabled,resetSubjectTeacherPassword} from "@/lib/subjects.functions";
import {SUBJECTS,type SubjectType} from "@/lib/subjects";
export const Route=createFileRoute("/admin")({
  ssr:false,
  beforeLoad:async()=>{
    const {data}=await supabase.auth.getUser();
    if(!data.user)throw redirect({to:"/teacher-login"});
    const h=await getSubjectHome();
    if(h.role!=="owner")throw redirect({to:h.legacyAccess?"/student":h.subject==="english"?"/english":"/history"});
    return {userId:data.user.id};
  },
  head:()=>({meta:[{title:"Platform administration"},{name:"robots",content:"noindex"}]}),
  component:Admin,
});
function Field({label,children}:{label:string;children:ReactNode}){return <label className="grid gap-1.5 text-sm font-medium">{label}{children}</label>;}
function Admin(){
  const {t}=useI18n();const {userId}=Route.useRouteContext();const qc=useQueryClient();const navigate=useNavigate();
  const [subject,setSubject]=useState<SubjectType>("history");
  const [resetId,setResetId]=useState("");
  const [resetPassword,setResetPassword]=useState("");
  const home=useQuery({queryKey:["platform-admin",userId],queryFn:()=>getSubjectHome(),retry:false});
  const action=useMutation({mutationFn:(fn:()=>Promise<unknown>)=>fn(),onSuccess:()=>qc.invalidateQueries({queryKey:["platform-admin",userId]})});
  async function create(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;const f=new FormData(form);const s=(k:string)=>String(f.get(k)??"");
    try{await action.mutateAsync(()=>createSubjectTeacher({data:{username:s("username"),displayName:s("name"),password:s("password"),subject,title:s("title"),curriculumYear:Number(s("year"))}}));form.reset();}catch{/* error is displayed */}}
  async function logout(){await qc.cancelQueries();qc.clear();await supabase.auth.signOut();navigate({to:"/teacher-login",replace:true});}
  return <div className="min-h-screen bg-background"><header className="border-b bg-card"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 p-4"><h1 className="flex items-center gap-2 text-lg font-bold"><ShieldCheck className="h-6 w-6 text-primary"/>{t("platform_admin")}</h1><div className="flex gap-2"><LanguageSelect/><Button variant="outline" size="sm" onClick={logout}><LogOut className="mr-2 h-4 w-4"/>{t("sign_out")}</Button></div></div></header>
  <main className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
    <p className="text-sm text-muted-foreground">{t("platform_admin_hint")}</p>
    <div className="grid gap-4 sm:grid-cols-2">{SUBJECTS.map(s=>{const Icon=s.id==="english"?BookOpen:History;return <button key={s.id} type="button" aria-pressed={subject===s.id} onClick={()=>setSubject(s.id)} className={"rounded-xl border p-5 text-left "+(subject===s.id?"border-primary bg-primary/5":"bg-card")}><Icon className="mb-3 h-7 w-7 text-primary"/><h2 className="text-xl font-semibold">{t(s.label)}</h2><p className="text-sm text-muted-foreground">{t("subject_teacher_list")}: {home.data?.teachers.filter(x=>x.subject===s.id).length??0}</p></button>;})}</div>
    {home.error&&<p role="alert" className="text-destructive">{home.error.message}</p>}{action.error&&<p role="alert" className="text-destructive">{action.error.message}</p>}
    <section className="space-y-4 rounded-xl border bg-card p-5"><h2 className="text-lg font-semibold">{t("subject_create_teacher")} · {t("subject_"+subject)}</h2><form data-testid="platform-teacher-create" className="grid gap-3 sm:grid-cols-2" onSubmit={create}>
      <Field label={t("subject_teacher_name")}><Input name="name" required maxLength={100}/></Field><Field label={t("username")}><Input name="username" required pattern={"[a-zA-Z0-9._\\-]{3,40}"} autoComplete="off"/></Field><Field label={t("subject_password_hint")}><Input name="password" type="password" required minLength={12} autoComplete="new-password"/></Field><Field label={t("subject_workspace_name")}><Input name="title" required maxLength={100}/></Field><Field label={t("subject_year")}><Input name="year" type="number" defaultValue={2027} min={2020} max={2100} required/></Field><Button className="self-end" disabled={action.isPending}>{t("subject_create_teacher")}</Button></form>
    </section>
    <section className="space-y-3 rounded-xl border bg-card p-5"><h2 className="text-lg font-semibold">{t("subject_teacher_list")} · {t("subject_"+subject)}</h2>{home.data?.teachers.filter(x=>x.subject===subject).map(teacher=><article key={teacher.id} className="flex flex-wrap items-center justify-between gap-3 border-t py-3"><div className="space-y-1"><p className="flex items-center gap-2 font-medium"><Users className="h-4 w-4"/>{teacher.display_name} · @{teacher.username} · {t(teacher.enabled?"subject_enabled":"subject_disabled")}</p><p className="text-xs text-muted-foreground">{home.data?.workspaces.filter(w=>w.teacher_id===teacher.id).map(w=>w.title).join(", ")}</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={()=>{setResetId(resetId===teacher.id?"":teacher.id);setResetPassword("");}}>{t("platform_reset_password")}</Button><Button variant="outline" size="sm" disabled={action.isPending} onClick={()=>action.mutate(()=>setSubjectTeacherEnabled({data:{teacherId:teacher.id,enabled:!teacher.enabled}}))}>{t(teacher.enabled?"subject_disable":"subject_enable")}</Button></div>{resetId===teacher.id&&<form className="w-full space-y-2 rounded border p-3" onSubmit={async e=>{e.preventDefault();try{await action.mutateAsync(()=>resetSubjectTeacherPassword({data:{teacherId:teacher.id,password:resetPassword}}));setResetId("");setResetPassword("");}catch{/* error displayed above */}}}><p className="text-sm text-muted-foreground">{t("platform_reset_hint")}</p><Field label={t("subject_password_hint")}><Input type="password" autoComplete="new-password" value={resetPassword} onChange={e=>setResetPassword(e.target.value)} minLength={12} required/></Field><Button size="sm" disabled={action.isPending}>{t("platform_reset_password")}</Button></form>}</article>)}</section>
    <section className="rounded-xl border bg-muted/40 p-4"><h2 className="font-semibold">{t("platform_legacy_english")}</h2><p className="my-2 text-sm text-muted-foreground">{t("platform_legacy_hint")}</p><Link to="/teacher" className="text-sm font-medium text-primary underline">{t("platform_legacy_open")}</Link></section>
  </main></div>;
}
