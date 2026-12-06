import {useState,useDeferredValue,useId,type FormEvent} from "react";
import {useQuery,useQueryClient,useMutation} from "@tanstack/react-query";
import {FolderTree,Users,Plus,Search} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Textarea} from "@/components/ui/textarea";
import {useI18n} from "@/lib/i18n";
import {listSubjectTopics,createSubjectTopic,updateSubjectTopic,setSubjectTopicArchived,listSubjectGroups,saveSubjectGroup,setSubjectGroupArchived,listSubjectRoster,getSubjectGroupMembers,setSubjectGroupMember} from "@/lib/subject-organization.functions";
import {topicDisplayPath,type SubjectTopic,type SubjectGroup} from "@/lib/subject-organization";
import type {Workspace} from "@/lib/subjects";
const field="w-full rounded-md border border-input bg-background p-2 text-sm";
const formString=(f:FormData,name:string)=>String(f.get(name)??"");
function Pager({page,total,size,onChange}:{page:number;total:number;size:number;onChange:(page:number)=>void}){
 const {t}=useI18n();return <div className="flex items-center justify-between gap-2"><Button type="button" size="sm" variant="outline" disabled={!page} onClick={()=>onChange(page-1)}>{t("subject_page_previous")}</Button><span className="text-sm">{page+1} / {Math.max(1,Math.ceil(total/size))} · {total}</span><Button type="button" size="sm" variant="outline" disabled={(page+1)*size>=total} onClick={()=>onChange(page+1)}>{t("subject_page_next")}</Button></div>;
}
export function SubjectTopicInput({workspaceId,strand,value,onChange}:{workspaceId:string;strand:SubjectTopic["strand"];value:string;onChange:(value:string)=>void}){
 const {t}=useI18n();const id=useId();const search=useDeferredValue(value);
 const rows=useQuery({queryKey:["subject-topics",workspaceId,"suggest",strand,search],queryFn:()=>listSubjectTopics({data:{workspaceId,strand,search,page:0}}),retry:false,staleTime:15000});
 return <><Input name="topic" list={id} value={value} onChange={e=>onChange(e.target.value)} required maxLength={150} autoComplete="off"/><datalist id={id}>{rows.data?.rows.map(r=><option key={r.id} value={r.name}>{[r.grade?t("subject_grade")+" "+r.grade:"",r.period].filter(Boolean).join(" · ")}</option>)}</datalist></>;
}
export function SubjectTopics({workspace}:{workspace:Workspace}){
 const {t}=useI18n();const qc=useQueryClient();
 const [strand,setStrand]=useState<SubjectTopic["strand"]>(workspace.subject==="english"?"english":"az_history");
 const [search,setSearch]=useState("");const [page,setPage]=useState(0);const [archived,setArchived]=useState(false);const [parent,setParent]=useState<SubjectTopic|null>(null);
 const [editing,setEditing]=useState<SubjectTopic|null>(null);const deferred=useDeferredValue(search);
 const prefix=["subject-topics",workspace.id];
 const query=useQuery({queryKey:[...prefix,strand,deferred,page,archived],queryFn:()=>listSubjectTopics({data:{workspaceId:workspace.id,strand,search:deferred,page,archived}}),retry:false});
 const action=useMutation({mutationFn:(fn:()=>Promise<unknown>)=>fn(),onSuccess:()=>qc.invalidateQueries({queryKey:prefix})});
 async function create(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget,f=new FormData(form);const grade=formString(f,"grade");try{await action.mutateAsync(()=>createSubjectTopic({data:{workspaceId:workspace.id,strand,name:formString(f,"name"),parentId:parent?.id??null,grade:grade?Number(grade):null,period:formString(f,"period"),description:formString(f,"description")}}));form.reset();setParent(null);setPage(0);}catch{/* displayed below */}}
 async function update(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!editing)return;const f=new FormData(e.currentTarget),grade=formString(f,"grade");try{await action.mutateAsync(()=>updateSubjectTopic({data:{workspaceId:workspace.id,topicId:editing.id,grade:grade?Number(grade):null,period:formString(f,"period"),description:formString(f,"description")}}));setEditing(null);}catch{/* displayed below */}}
 return <section data-testid="subject-topics" className="space-y-4">
  <div className="rounded-xl border bg-card p-5 space-y-3"><h2 className="flex items-center gap-2 font-semibold"><FolderTree className="h-5 w-5"/>{t("subject_topics_title")}</h2><p className="text-sm text-muted-foreground">{t("subject_topics_hint")}</p>
   {workspace.subject==="history"&&<label className="grid gap-1 text-sm">{t("subject_history")}<select className={field} value={strand} onChange={e=>{setStrand(e.target.value as typeof strand);setPage(0);setParent(null);setEditing(null);}}><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></select></label>}
   <form onSubmit={create} className="grid gap-3 md:grid-cols-2" data-testid="subject-topic-create">
    {parent&&<div className="md:col-span-2 flex justify-between items-center rounded bg-muted p-2 text-sm"><span>{t("subject_topic_parent")}: {parent.name}</span><Button type="button" size="sm" variant="ghost" onClick={()=>setParent(null)}>{t("subject_exam_close")}</Button></div>}
    <label className="grid gap-1 text-sm">{t("subject_topic")}<Input name="name" required maxLength={150}/></label>
    <label className="grid gap-1 text-sm">{t("subject_grade")}<Input name="grade" type="number" min={1} max={12}/></label>
    <label className="grid gap-1 text-sm">{t("subject_period")}<Input name="period" maxLength={100}/></label>
    <label className="grid gap-1 text-sm">{t("subject_description")}<Textarea name="description" rows={2} maxLength={2000}/></label>
    <Button className="md:col-span-2" disabled={action.isPending}><Plus className="h-4 w-4"/>{t(parent?"subject_topic_add_child":"subject_topic_create")}</Button>
   </form>
  </div>
  {query.error&&<p role="alert" className="text-destructive">{query.error.message}</p>}{action.error&&<p role="alert" className="text-destructive">{action.error.message}</p>}
  <div className="flex gap-2"><Input value={search} maxLength={200} placeholder={t("subject_filter")} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><select className={field+" max-w-[10rem]"} value={archived?"archived":"active"} onChange={e=>{setArchived(e.target.value==="archived");setPage(0);}}><option value="active">{t("subject_enabled")}</option><option value="archived">{t("subject_archived")}</option></select></div>
  {query.isFetching&&<p role="status">{t("loading")}</p>}
  {query.data?.rows.map(topic=><article key={topic.id} className="space-y-2 rounded-lg border bg-card p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs text-muted-foreground">{t("subject_"+topic.strand)} · {topicDisplayPath(topic,[...query.data!.parents,...query.data!.rows])}</p><h3 className="font-semibold">{topic.name}</h3><p className="text-sm">{[topic.grade?t("subject_grade")+" "+topic.grade:"",topic.period].filter(Boolean).join(" · ")}</p></div><div className="flex flex-wrap gap-2">{!topic.archived_at&&<Button type="button" variant="outline" size="sm" onClick={()=>setParent(topic)}>{t("subject_topic_add_child")}</Button>}<Button type="button" variant="outline" size="sm" onClick={()=>setEditing(editing?.id===topic.id?null:topic)}>{t("edit")}</Button><Button type="button" variant="outline" size="sm" disabled={action.isPending} onClick={()=>action.mutate(()=>setSubjectTopicArchived({data:{workspaceId:workspace.id,topicId:topic.id,archived:!topic.archived_at}}))}>{t(topic.archived_at?"subject_media_restore":"subject_archive")}</Button></div></div>{topic.description&&<p className="whitespace-pre-wrap text-sm text-muted-foreground">{topic.description}</p>}{editing?.id===topic.id&&<form key={topic.id} className="grid gap-2 border-t pt-3 sm:grid-cols-2" onSubmit={update}><label className="grid gap-1 text-sm">{t("subject_grade")}<Input name="grade" type="number" min={1} max={12} defaultValue={topic.grade??""}/></label><label className="grid gap-1 text-sm">{t("subject_period")}<Input name="period" defaultValue={topic.period} maxLength={100}/></label><label className="grid gap-1 text-sm sm:col-span-2">{t("subject_description")}<Textarea name="description" maxLength={2000} defaultValue={topic.description}/></label><Button disabled={action.isPending}>{t("save")}</Button></form>}</article>)}
  {!query.isFetching&&!query.data?.rows.length&&<p className="text-sm text-muted-foreground">{t("subject_topics_empty")}</p>}
  <Pager page={page} total={query.data?.total??0} size={40} onChange={setPage}/>
 </section>;
}
export function SubjectGroups({workspace}:{workspace:Workspace}){
 const {t}=useI18n();const qc=useQueryClient();
 const [selected,setSelected]=useState("");const [editing,setEditing]=useState<SubjectGroup|null>(null);const [search,setSearch]=useState("");const [page,setPage]=useState(0);const [archived,setArchived]=useState(false);
 const deferred=useDeferredValue(search),prefix=["subject-groups",workspace.id];
 const groups=useQuery({queryKey:[...prefix,deferred,page,archived],queryFn:()=>listSubjectGroups({data:{workspaceId:workspace.id,search:deferred,page,archived}}),retry:false});
 const action=useMutation({mutationFn:(fn:()=>Promise<unknown>)=>fn(),onSuccess:()=>qc.invalidateQueries({queryKey:prefix})});
 async function save(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget),form=e.currentTarget;try{const result=await saveSubjectGroup({data:{workspaceId:workspace.id,groupId:editing?.id,name:formString(f,"name"),description:formString(f,"description")}});setSelected(result.id);setEditing(null);form.reset();await qc.invalidateQueries({queryKey:prefix});}catch(e){setError(e instanceof Error?e.message:String(e));}}
 const [error,setError]=useState("");
 return <section data-testid="subject-groups" className="space-y-4">
  <div className="space-y-3 rounded-xl border bg-card p-5"><h2 className="flex items-center gap-2 font-semibold"><Users className="h-5 w-5"/>{t("subject_groups_title")}</h2><form key={editing?.id??"new"} className="grid gap-3 md:grid-cols-2" onSubmit={save}><label className="grid gap-1 text-sm">{t("subject_group_name")}<Input name="name" maxLength={120} required defaultValue={editing?.name??""}/></label><label className="grid gap-1 text-sm">{t("subject_description")}<Textarea name="description" maxLength={2000} defaultValue={editing?.description??""}/></label><Button className="self-end">{t(editing?"save":"subject_group_create")}</Button>{editing&&<Button type="button" variant="outline" onClick={()=>setEditing(null)}>{t("subject_exam_cancel")}</Button>}</form></div>
  {error&&<p role="alert" className="text-destructive">{error}</p>}{groups.error&&<p role="alert" className="text-destructive">{groups.error.message}</p>}{action.error&&<p role="alert" className="text-destructive">{action.error.message}</p>}
  <div className="flex gap-2"><Input value={search} maxLength={200} placeholder={t("subject_filter")} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><select className={field+" max-w-[10rem]"} value={archived?"archived":"active"} onChange={e=>{setArchived(e.target.value==="archived");setPage(0);}}><option value="active">{t("subject_enabled")}</option><option value="archived">{t("subject_archived")}</option></select></div>
  <div className="grid gap-2 md:grid-cols-2">{groups.data?.rows.map(g=><article key={g.id} className="rounded border bg-card p-4 space-y-2"><h3 className="font-semibold">{g.name}</h3><p className="text-sm text-muted-foreground">{g.description}</p><div className="flex flex-wrap gap-2"><Button size="sm" variant={selected===g.id?"default":"outline"} onClick={()=>setSelected(g.id)}>{t("subject_group_members")}</Button><Button variant="outline" size="sm" onClick={()=>setEditing(g)}>{t("edit")}</Button><Button variant="outline" size="sm" disabled={action.isPending} onClick={()=>action.mutate(()=>setSubjectGroupArchived({data:{workspaceId:workspace.id,groupId:g.id,archived:!g.archived_at}}))}>{t(g.archived_at?"subject_media_restore":"subject_archive")}</Button></div></article>)}</div>
  <Pager page={page} total={groups.data?.total??0} size={30} onChange={setPage}/>
  {selected&&<GroupMembers key={selected} workspaceId={workspace.id} groupId={selected}/>}
 </section>;
}
function GroupMembers({workspaceId,groupId}:{workspaceId:string;groupId:string}){
 const {t}=useI18n();const qc=useQueryClient();const [page,setPage]=useState(0);const [rosterPage,setRosterPage]=useState(0);const [search,setSearch]=useState("");const deferred=useDeferredValue(search);const prefix=["subject-groups",workspaceId,"members",groupId];
 const members=useQuery({queryKey:[...prefix,page],queryFn:()=>getSubjectGroupMembers({data:{workspaceId,groupId,page}}),retry:false});
 const roster=useQuery({queryKey:["subject-roster",workspaceId,deferred,rosterPage],queryFn:()=>listSubjectRoster({data:{workspaceId,search:deferred,page:rosterPage}}),retry:false});
 const action=useMutation({mutationFn:({studentId,member}:{studentId:string;member:boolean})=>setSubjectGroupMember({data:{workspaceId,groupId,studentId,member}}),onSuccess:()=>qc.invalidateQueries({queryKey:prefix})});
 return <div className="rounded-xl border bg-card p-4 space-y-4"><h3 className="font-semibold">{members.data?.group.name??t("subject_group_members")}</h3>
 {members.error&&<p role="alert" className="text-destructive">{members.error.message}</p>}{roster.error&&<p role="alert" className="text-destructive">{roster.error.message}</p>}{action.error&&<p role="alert" className="text-destructive">{action.error.message}</p>}
 <div className="grid gap-4 lg:grid-cols-2"><div className="space-y-2"><h4 className="text-sm font-semibold">{t("subject_group_members")} ({members.data?.total??0})</h4>{members.data?.members.map(m=><div key={m.student_id} className="flex items-center justify-between gap-2 border-b py-2 text-sm"><span>{m.students?.first_name} {m.students?.last_name} @{m.students?.username}{!m.active?" · "+t("subject_disabled"):""}</span><Button type="button" size="sm" variant="outline" disabled={action.isPending} onClick={()=>action.mutate({studentId:m.student_id,member:false})}>{t("subject_remove")}</Button></div>)}<Pager page={page} total={members.data?.total??0} size={40} onChange={setPage}/></div>
 {!members.data?.group.archived_at&&<div className="space-y-2"><h4 className="text-sm font-semibold">{t("subject_group_add_student")}</h4><div className="flex items-center gap-2"><Search className="h-4 w-4"/><Input maxLength={200} value={search} onChange={e=>{setSearch(e.target.value);setRosterPage(0);}} placeholder={t("subject_filter")}/></div>{roster.data?.rows.map(r=><div key={r.student_id} className="flex items-center justify-between gap-2 border-b py-2 text-sm"><span>{r.students?.first_name} {r.students?.last_name} @{r.students?.username}</span><Button type="button" size="sm" variant="outline" disabled={action.isPending||!!members.data?.members.some(m=>m.student_id===r.student_id)} onClick={()=>action.mutate({studentId:r.student_id,member:true})}>{t("subject_group_add_student")}</Button></div>)}<Pager page={rosterPage} total={roster.data?.total??0} size={40} onChange={setRosterPage}/></div>}</div>
 </div>;
}
