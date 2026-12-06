import {describe,expect,it} from "vitest";
import {examSchema,examSummary,questionDistribution,type SubjectExamAttempt} from "@/lib/subject-exams";
import type {SubjectQuestion} from "@/lib/subjects";
describe("subject exams",()=>{
  it("rejects duplicate questions and invalid duration",()=>{
    const id="a1b2c3d4-1234-4567-8123-123456789abc";
    const base={workspaceId:id,title:"History",mode:"custom",duration:60,questionIds:[id]};
    expect(examSchema.safeParse(base).success).toBe(true);
    expect(examSchema.safeParse({...base,questionIds:[id,id]}).success).toBe(false);
    expect(examSchema.safeParse({...base,duration:0}).success).toBe(false);
  });
  it("distinguishes official format components",()=>{
    const q={id:"x",workspace_id:"w",strand:"az_history",topic:"x",kind:"single",prompt:"x",options:[],source_text:"",source_reference:"",active:true} as SubjectQuestion;
    expect(questionDistribution([q,{...q,kind:"chronology"},{...q,kind:"multi_select"},{...q,kind:"source_written"}])).toEqual({closed:1,coded:2,written:1});
  });
  it("keeps pending written grades separate from the current practice score",()=>{
    const a={answers:{a:1,b:"response"},grades:{a:1,b:null,c:0}} as unknown as SubjectExamAttempt;
    expect(examSummary(a,3)).toEqual({answered:2,total:3,pending:1,score:1});
  });
});
