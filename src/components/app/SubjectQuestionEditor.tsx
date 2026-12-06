import {useState,type FormEvent} from "react";
import {Plus,Trash2,ArrowUp,ArrowDown} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Textarea} from "@/components/ui/textarea";
import {useI18n} from "@/lib/i18n";
import {draftToQuestion,type ImportDraft} from "@/lib/subject-import";
import {publishSubjectQuestion} from "@/lib/subjects.functions";
import {SubjectTopicInput} from "./SubjectOrganization";
import {SubjectMediaPicker} from "./SubjectMedia";
import type {Workspace} from "@/lib/subjects";

const field="w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
const letter=(i:number)=>String.fromCharCode(65+i);
export function emptyQuestionDraft(workspace:Workspace,situation=false):ImportDraft{
 return {index:0,selected:false,strand:workspace.subject==="english"?"english":"az_history",topic:"",kind:situation?"source_written":"single",prompt:"",options:["","","",""],key:"",sourceText:"",sourceReference:"",explanation:"",examOnly:false,checked:false};
}
function indexes(key:string){
 return key.split(/[\s,;→]+/).filter(Boolean).map(p=>/^[A-Ha-h]$/.test(p)?p.toUpperCase().charCodeAt(0)-65:/^[1-8]$/.test(p)?Number(p)-1:-1);
}
export function SubjectQuestionFields({draft,onChange,workspace,situation,importMode=false}:{draft:ImportDraft;onChange:(draft:ImportDraft)=>void;workspace:Workspace;situation?:boolean;importMode?:boolean}){
 const {t}=useI18n();
 const [paste,setPaste]=useState(false);
 const [bulk,setBulk]=useState("");
 const set=(patch:Partial<ImportDraft>)=>onChange({...draft,...patch,checked:false});
 const selected=indexes(draft.key);
 const order=selected.length===draft.options.length&&new Set(selected).size===draft.options.length&&selected.every(i=>i>=0&&i<draft.options.length)?selected:draft.options.map((_,i)=>i);
 const kinds=situation?["source_written"] as const:importMode||workspace.subject==="english"?["single","multi_select","chronology","source_written"] as const:["single","multi_select","chronology"] as const;
 function removeOption(index:number){set({options:draft.options.filter((_,i)=>i!==index),key:selected.filter(i=>i!==index&&i>=0).map(i=>letter(i>index?i-1:i)).join(", ")});}
 function moveOrder(index:number,direction:number){const next=[...order];const other=index+direction;if(other<0||other>=next.length)return;[next[index],next[other]]=[next[other]!,next[index]!];set({key:next.map(letter).join(", ")});}
 return <div className="space-y-4">
  <div className="grid gap-3 md:grid-cols-3">
    <label className="grid gap-1 text-sm font-medium">{t("subject_"+workspace.subject)}<select name="strand" className={field} value={draft.strand} onChange={e=>set({strand:e.target.value as ImportDraft["strand"]})}>{workspace.subject==="english"?<option value="english">{t("subject_english")}</option>:<><option value="az_history">{t("subject_az_history")}</option><option value="world_history">{t("subject_world_history")}</option></>}</select></label>
    <label className="grid gap-1 text-sm font-medium">{t("subject_topic")}<SubjectTopicInput workspaceId={workspace.id} strand={draft.strand} value={draft.topic} onChange={topic=>set({topic})}/></label>
    <label className="grid gap-1 text-sm font-medium">{t("subject_question")}<select className={field} name="kind" value={draft.kind} onChange={e=>set({kind:e.target.value as ImportDraft["kind"],key:"",options:e.target.value==="source_written"?[]:draft.options.length>=2?draft.options:["","","",""]})}>{kinds.map(k=><option key={k} value={k}>{t("subject_"+k)}</option>)}</select></label>
  </div>
  <label className="grid gap-1 text-sm font-medium">{t("subject_question")}<Textarea name="prompt" rows={4} value={draft.prompt} onChange={e=>set({prompt:e.target.value})} required maxLength={5000}/></label>
  {draft.kind!=="source_written"&&<section className="space-y-2 rounded-lg border p-3">
   <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">{t("subject_editor_options")}</h4><Button size="sm" type="button" variant="outline" onClick={()=>{setBulk(draft.options.join("\n"));setPaste(!paste);}}>{t("subject_editor_paste")}</Button></div>
   {paste&&<div className="space-y-2"><Textarea name="options" rows={5} value={bulk} onChange={e=>setBulk(e.target.value)}/><Button size="sm" type="button" onClick={()=>{set({options:bulk.split(/\r?\n/).map(x=>x.replace(/^\s*[A-Fa-f][.)]\s*/,"").trim()).filter(Boolean).slice(0,6),key:""});setPaste(false);}}>{t("subject_editor_apply")}</Button></div>}
   {draft.options.map((option,i)=><div key={i} className="flex items-center gap-2">
    {draft.kind==="single"?<input type="radio" name={"answer-choice-"+draft.index} aria-label={t("subject_editor_correct")+" "+letter(i)} checked={selected[0]===i} onChange={()=>set({key:letter(i)})}/>:draft.kind==="multi_select"?<input type="checkbox" aria-label={t("subject_editor_correct")+" "+letter(i)} checked={selected.includes(i)} onChange={e=>set({key:(e.target.checked?[...selected.filter(x=>x>=0),i]:selected.filter(x=>x!==i)).sort((a,b)=>a-b).map(letter).join(", ")})}/>:<span className="w-4"/>}
    <span className="w-5 shrink-0 text-sm font-medium">{letter(i)}.</span><Input name={"option-"+i} aria-label={t("subject_editor_option")+" "+letter(i)} value={option} maxLength={500} onChange={e=>set({options:draft.options.map((v,j)=>j===i?e.target.value:v)})}/>
    <Button type="button" size="icon" variant="ghost" aria-label={t("subject_editor_remove")+" "+letter(i)} disabled={draft.options.length<=2} onClick={()=>removeOption(i)}><Trash2 className="h-4 w-4"/></Button>
   </div>)}
   <Button type="button" size="sm" variant="outline" disabled={draft.options.length>=6} onClick={()=>set({options:[...draft.options,""]})}><Plus className="h-4 w-4"/>{t("subject_editor_add_option")}</Button>
   {draft.kind==="chronology"&&<div className="space-y-2 border-t pt-3"><p className="text-sm font-semibold">{t("subject_editor_order")}</p>{order.map((i,position)=><div key={i} className="flex items-center gap-2 rounded bg-muted/40 p-2 text-sm"><span>{position+1}. {letter(i)}. {draft.options[i]||"—"}</span><div className="ml-auto flex gap-1"><Button type="button" size="icon" variant="ghost" disabled={position===0} aria-label={t("subject_editor_up")+" "+letter(i)} onClick={()=>moveOrder(position,-1)}><ArrowUp className="h-4 w-4"/></Button><Button type="button" size="icon" variant="ghost" disabled={position===order.length-1} aria-label={t("subject_editor_down")+" "+letter(i)} onClick={()=>moveOrder(position,1)}><ArrowDown className="h-4 w-4"/></Button></div></div>)}<Button type="button" size="sm" variant="outline" onClick={()=>set({key:order.map(letter).join(", ")})}>{t("subject_editor_confirm_order")}</Button></div>}
   <label className="grid gap-1 text-sm">{t("subject_key")}<Input name="key" value={draft.key} onChange={e=>set({key:e.target.value})} placeholder={draft.kind==="single"?"A":draft.kind==="multi_select"?"A, C":"B, A, C"} maxLength={100}/></label>
  </section>}
  <SubjectMediaPicker workspaceId={workspace.id} value={draft.mediaId} onChange={mediaId=>set({mediaId})}/>
  <label className="grid gap-1 text-sm font-medium">{t("subject_source")}<Textarea name="source" value={draft.sourceText} onChange={e=>set({sourceText:e.target.value})} required={draft.kind==="source_written"} maxLength={10000}/></label>
  {draft.kind==="source_written"&&<label className="grid gap-1 text-sm font-medium">{t("subject_key")}<Textarea name="key" value={draft.key} onChange={e=>set({key:e.target.value})} required maxLength={5000}/></label>}
  <div className="grid gap-3 md:grid-cols-2"><label className="grid gap-1 text-sm">{t("subject_reference")}<Input name="reference" value={draft.sourceReference} onChange={e=>set({sourceReference:e.target.value})} maxLength={1000}/></label><label className="grid gap-1 text-sm">{t("subject_explanation")}<Textarea name="explanation" value={draft.explanation} onChange={e=>set({explanation:e.target.value})} maxLength={5000}/></label></div>
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="examOnly" checked={draft.examOnly} onChange={e=>set({examOnly:e.target.checked})}/>{t("subject_exam_only")}</label>
 </div>;
}
export function SubjectQuestionEditor({workspace,situation,run,busy}:{workspace:Workspace;situation:boolean;run:(fn:()=>Promise<unknown>)=>Promise<boolean>;busy:boolean}){
 const {t}=useI18n();
 const [draft,setDraft]=useState(()=>emptyQuestionDraft(workspace,situation));
 const [error,setError]=useState("");
 async function publish(e:FormEvent<HTMLFormElement>){
  e.preventDefault();setError("");
  try{
   const options=draft.options.map(s=>s.trim());
   // Only trailing unused slots may be dropped; never shift the meaning of a key.
   while(options.length&&options.at(-1)==="")options.pop();
   const data=draftToQuestion({...draft,options},workspace);
   if(await run(()=>publishSubjectQuestion({data})))setDraft({...emptyQuestionDraft(workspace,situation),topic:draft.topic,strand:draft.strand});
  }catch(e){setError(e instanceof Error?e.message:String(e));}
 }
 return <form data-testid="subject-question-form" className="space-y-4" onSubmit={publish}>
  <p className="text-sm text-muted-foreground">{t("subject_publish_note")}</p>
  <SubjectQuestionFields draft={draft} onChange={setDraft} workspace={workspace} situation={situation}/>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  <Button disabled={busy}>{t("subject_add_question")}</Button>
 </form>;
}
