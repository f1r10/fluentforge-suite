import {describe,it,expect} from "vitest";
import {normalizeImportCandidates,draftToQuestion,readyImportRows,validSubjectImportName} from "@/lib/subject-import";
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
