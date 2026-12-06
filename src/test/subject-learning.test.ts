import { describe,expect,it } from "vitest";
import { lessonSchema,parseTimeline,rankTopicProgress } from "@/lib/subject-learning";
describe("history learning materials",()=>{
  it("preserves teacher chronology and rejects malformed timeline entries",()=>{
    expect(parseTimeline("e.ə. 331 | Hadisə A\n1918 | Hadisə B")).toEqual([{date:"e.ə. 331",event:"Hadisə A"},{date:"1918",event:"Hadisə B"}]);
    expect(()=>parseTimeline("missing separator")).toThrow();
    expect(()=>parseTimeline("1918 | ")).toThrow();
  });
  it("validates notes and timeline bounds",()=>{
    const base={workspaceId:"a1b2c3d4-1234-4567-8123-123456789abc",strand:"az_history",topic:"Topic",title:"Lesson",body:"Content"};
    expect(lessonSchema.safeParse(base).success).toBe(true);
    expect(lessonSchema.safeParse({...base,body:" "}).success).toBe(false);
    expect(lessonSchema.safeParse({...base,position:-1}).success).toBe(false);
  });
  it("ranks weak topics while distinguishing zero from missing data",()=>{
    const base={strand:"az_history",question_count:4,graded_count:2,student_count:1};
    expect(rankTopicProgress([{...base,topic:"Strong",mean_score:1},{...base,topic:"New",mean_score:null},{...base,topic:"Weak",mean_score:0}]).map(x=>x.topic)).toEqual(["Weak","Strong","New"]);
  });
});