import {z} from "zod";
import {questionKind,subjectQuestionSchema,type Workspace} from "./subjects";
import type {ProcessingImportItem} from "./processing.service";
export const MAX_SUBJECT_IMPORT_BYTES=100*1024*1024;
export const MAX_SUBJECT_IMPORT_ROWS=500;
export const SUBJECT_IMPORT_EXTENSIONS=["pdf","doc","docx","xls","xlsx","csv","tsv","txt","png","jpg","jpeg","webp","bmp","tif","tiff"] as const;
export const importStrand=z.enum(["az_history","world_history","english"]);
export const importDraftSchema=z.object({
  index:z.number().int().min(0).max(MAX_SUBJECT_IMPORT_ROWS-1),
  selected:z.boolean(),
  strand:importStrand,
  topic:z.string().max(150),
  kind:questionKind,
  prompt:z.string().max(5000),
  options:z.array(z.string().max(500)).max(8),
  key:z.string().max(5000),
  sourceText:z.string().max(10000),
  sourceReference:z.string().max(1000),
  explanation:z.string().max(5000),
  examOnly:z.boolean(),
  checked:z.boolean(),
  mediaId:z.string().uuid().optional(),
});
export type ImportDraft=z.infer<typeof importDraftSchema>;
export type ImportCandidate={draft:ImportDraft;sourceNumber?:number;optionIds?:string[];visualRequired?:boolean;page:number|null;sheet:string|null;confidence:number|null;warnings:string[];crop:{x:number;y:number;width:number;height:number}|null};
export type ImportJob={id:string;original_filename:string;size_bytes:number;strand:ImportDraft["strand"];topic:string;status:"uploading"|"starting"|"queued"|"processing"|"review"|"committed"|"failed";progress:number;extraction_method:string|null;error:string|null;created_at:string;revision:number;imported_count:number;duplicate_count:number};
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
const str=(v:unknown,max:number)=>typeof v==="string"?v.slice(0,max):"";
export function validSubjectImportName(filename:string){return SUBJECT_IMPORT_EXTENSIONS.some(ext=>filename.toLowerCase().endsWith("."+ext));}
export function normalizeImportCandidates(items:ProcessingImportItem[], defaults:{strand:ImportDraft["strand"];topic:string;filename:string}):ImportCandidate[]{
  const questions=items.filter(i=>i.item_type==="question");
  if(questions.length>MAX_SUBJECT_IMPORT_ROWS)throw new Error("More than 500 questions detected. Split the document into smaller parts.");
  return questions.map((item,index)=>{
    const p=obj(item.payload), payload=obj(p.payload), answer=obj(p.answer_key);
    const originalOptions=Array.isArray(payload.options)?payload.options:[];
    const options=originalOptions.slice(0,8).map((o,i)=>typeof o==="string"?{id:o,text:o}:{id:str(obj(o).id,100)||String(i),text:str(obj(o).text,500)});
    const keys=Array.isArray(answer.correct)?answer.correct:[];
    const positions=keys.map(k=>options.findIndex(o=>o.id===k||o.text===k));
    const validKeys=positions.length>0&&positions.every(i=>i>=0)&&new Set(positions).size===positions.length;
    const context=obj(p.import_context);
    const warnings:Array<string>=[];
    if(new Set(options.map(o=>o.id.toLowerCase())).size!==options.length)warnings.push("Duplicate source option labels; verify the original and repair the choices manually.");
    if(originalOptions.length>6)warnings.push("More than six options; edit manually before publishing.");
    if(!validKeys)warnings.push("No unambiguous extracted answer. Enter a verified answer.");
    if(Array.isArray(context.assets)&&context.assets.length)warnings.push("Source contains visual assets. Check whether the question needs an image or table.");
    if(Array.isArray(p.import_warnings))warnings.push(...p.import_warnings.filter((w):w is string=>typeof w==="string").map(w=>w.slice(0,1000)));
    if(options.length<2)warnings.push("Non-choice question: choose its type and provide a source and model answer, or rewrite its options.");
    const kind=positions.length>1&&validKeys?"multi_select":options.length<2?"source_written":"single";
    const reference=defaults.filename+(item.page?" · p. "+item.page:item.sheet?" · "+item.sheet:"");
    return {visualRequired:p.visual_required===true,sourceNumber:typeof p.source_question_number==="number"&&Number.isInteger(p.source_question_number)?p.source_question_number:undefined,optionIds:options.map(o=>o.id),draft:{index,selected:false,strand:defaults.strand,topic:defaults.topic,kind,prompt:str(p.prompt,5000),options:options.map(o=>o.text),key:validKeys?positions.map(i=>String.fromCharCode(65+i)).join(", "):"",sourceText:"",sourceReference:reference.slice(0,1000),explanation:str(p.explanation,5000),examOnly:false,checked:false},page:item.page??null,sheet:item.sheet??null,confidence:typeof item.confidence==="number"?item.confidence:null,warnings,crop:item.crop??null};
  });
}
export function draftToQuestion(d:ImportDraft,workspace:Pick<Workspace,"id"|"subject">){
  if((workspace.subject==="english")!==(d.strand==="english"))throw new Error("Wrong subject.");
  const parts=d.key.trim().split(/[\s,;→]+/).filter(Boolean);
  const indexes=parts.map(p=>/^[A-Fa-f]$/.test(p)?p.toUpperCase().charCodeAt(0)-65:/^[1-6]$/.test(p)?Number(p)-1:-1);
  const answer=d.kind==="source_written"?d.key:d.kind==="single"?(indexes.length===1?indexes[0]:-1):indexes;
  return subjectQuestionSchema.parse({workspaceId:workspace.id,strand:d.strand,topic:d.topic,kind:d.kind,prompt:d.prompt,options:d.kind==="source_written"?[]:d.options,answer,sourceText:d.sourceText,sourceReference:d.sourceReference,explanation:d.explanation,examOnly:d.examOnly,mediaId:d.mediaId});
}
export function readyImportRows(drafts:ImportDraft[],candidates:ImportCandidate[],workspace:Pick<Workspace,"id"|"subject">){
  const selected=drafts.filter(d=>d.selected);
  if(!selected.length)throw new Error("Select at least one reviewed question.");
  if(new Set(selected.map(d=>d.index)).size!==selected.length)throw new Error("Duplicate review row.");
  return selected.map(d=>{
    const candidate=candidates.find(c=>c.draft.index===d.index);
    if(!candidate||!d.checked)throw new Error("Confirm source and answer verification for every selected question.");
    if(candidate.visualRequired&&!d.mediaId)throw new Error("Attach the original question image before publishing a visual question.");
    return draftToQuestion(d,workspace);
  });
}

/** Map an explicitly numbered key by the printed question number, never extraction order.
 * Reject malformed or duplicate keys rather than guessing; changed option lists
 * and duplicate source numbers or labels require individual review. */
export function applyNumberedImportKeys(drafts:ImportDraft[], candidates:ImportCandidate[], input:string){
  const answers=new Map<number,string>();
  const pairs=input.trim().split(/[\s,;]+/).filter(Boolean);
  // Accept 1A, 1-A, 1:A and 1. A (with optional spaces).
  const normalized=input.trim().replace(/(\d+)\s*[.:)\-]?\s*([A-Fa-f])(?=\s|[,;]|$)/g,"$1:$2");
  if(!pairs.length)throw new Error("Enter a numbered answer key.");
  for(const token of normalized.split(/[\s,;]+/).filter(Boolean)){
    const m=/^(\d+):([A-Fa-f])$/.exec(token);
    if(!m)throw new Error("Invalid answer entry: "+token);
    const n=Number(m[1]);if(!Number.isSafeInteger(n)||n<1||answers.has(n))throw new Error("Invalid or repeated question number: "+m[1]);
    answers.set(n,m[2].toUpperCase());
  }
  const applied=new Set<number>();
  const result=drafts.map(d=>{
    const c=candidates.find(c=>c.draft.index===d.index), n=c?.sourceNumber;
    if(!c||n==null||!answers.has(n)||candidates.filter(c=>c.sourceNumber===n).length!==1||d.kind!=="single"||JSON.stringify(d.options)!==JSON.stringify(c.draft.options))return d;
    const ids=c.optionIds??[];
    const matches=ids.map((id,i)=>id.toUpperCase()===answers.get(n)?i:-1).filter(i=>i>=0);
    if(new Set(ids.map(id=>id.toUpperCase())).size!==ids.length||matches.length!==1||!d.options[matches[0]])return d;
    applied.add(n);
    return {...d,key:String.fromCharCode(65+matches[0]),checked:false,selected:false};
  });
  return {drafts:result,applied:applied.size,unmatched:[...answers.keys()].filter(n=>!applied.has(n))};
}
