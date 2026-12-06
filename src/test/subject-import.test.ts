import {describe,it,expect} from "vitest";
import {normalizeImportCandidates,draftToQuestion,readyImportRows,validSubjectImportName,applyNumberedImportKeys} from "@/lib/subject-import";
const workspace={id:"e00556b6-6b52-4b15-a44e-3c98627e2101",subject:"history" as const};
const defaults={strand:"az_history" as const,topic:"Republic",filename:"history.pdf"};
const payload={prompt:"When?",payload:{options:[{id:"a",text:"1918"},{id:"c",text:"1920"},{id:"d",text:"1922"}]},answer_key:{correct:["c"]}};
describe("scoped document import",()=>{
 it("maps extracted keys by original ID, not ordinal letter",()=>{
  const [c]=normalizeImportCandidates([{item_type:"question",payload,page:3,confidence:.9}],defaults);
  expect(c!.draft.key).toBe("B");expect(c!.draft.checked).toBe(false);expect(c!.draft.sourceReference).toBe("history.pdf · p. 3");
  expect(draftToQuestion(c!.draft,workspace).answer).toBe(1);
 });
 it("never guesses missing answers or implicitly publishes",()=>{
  const [c]=normalizeImportCandidates([{item_type:"question",payload:{...payload,answer_key:{correct:[]}}}],defaults);
  expect(c!.draft.key).toBe("");expect(()=>draftToQuestion(c!.draft,workspace)).toThrow();
  expect(()=>readyImportRows([{...c!.draft,key:"A",selected:true}], [c!],workspace)).toThrow();
  expect(readyImportRows([{...c!.draft,key:"A",selected:true,checked:true}], [c!],workspace)).toHaveLength(1);
 });
 it("rejects foreign subjects, repeated rows, unsupported files and oversized batches",()=>{
  const [c]=normalizeImportCandidates([{item_type:"question",payload}],defaults);
  const draft={...c!.draft,checked:true,selected:true};
  expect(()=>draftToQuestion({...draft,strand:"english"},workspace)).toThrow();
  expect(()=>readyImportRows([draft,draft],[c!],workspace)).toThrow();
  expect(validSubjectImportName("test.PDF")).toBe(true);expect(validSubjectImportName("test.html")).toBe(false);
  expect(()=>normalizeImportCandidates(Array.from({length:501},()=>({item_type:"question" as const,payload})),defaults)).toThrow();
 });
});

describe("numbered booklet review",()=>{
 it("matches printed numbers rather than extraction order and resets verification",()=>{
   const [a,b]=normalizeImportCandidates([{item_type:"question",payload:{...payload,source_question_number:17}},{item_type:"question",payload:{...payload,source_question_number:2}}],defaults);
   const r=applyNumberedImportKeys([{...a!.draft,checked:true,selected:true},b!.draft],[a!,b!],"2-d; 17: c; 9A");
   expect(r.applied).toBe(2);expect(r.unmatched).toEqual([9]);expect(r.drafts.map(d=>d.key)).toEqual(["B","C"]);
   expect(r.drafts[0]!.checked).toBe(false);expect(r.drafts[0]!.selected).toBe(false);
 });
 it("rejects duplicate answer entries and ambiguous source numbering",()=>{
   const [a,b]=normalizeImportCandidates([{item_type:"question",payload:{...payload,source_question_number:2}},{item_type:"question",payload:{...payload,source_question_number:2}}],defaults);
   expect(()=>applyNumberedImportKeys([a!.draft,b!.draft],[a!,b!],"2A 2C")).toThrow();
   expect(applyNumberedImportKeys([a!.draft,b!.draft],[a!,b!],"2C").applied).toBe(0);
   expect(applyNumberedImportKeys([{...a!.draft,options:["edited",...a!.draft.options.slice(1)]}],[a!],"2C").applied).toBe(0);
 });
 it("requires source media for visual candidates even when the answer was verified",()=>{
   const [a]=normalizeImportCandidates([{item_type:"question",payload:{...payload,visual_required:true,source_question_number:44}}],defaults);
   const d={...a!.draft,selected:true,checked:true};
   expect(()=>readyImportRows([d],[a!],workspace)).toThrow("Attach the original question image");
 });
});
