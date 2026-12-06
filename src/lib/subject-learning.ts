import { z } from "zod";

export const timelineEntry = z.object({ date: z.string().trim().min(1).max(80), event: z.string().trim().min(1).max(500) });
export const MAX_SUBJECT_PDF_BYTES=5*1024*1024;
export const lessonSchema = z.object({
  workspaceId: z.string().uuid(),
  strand: z.enum(["az_history","world_history","english"]),
  topic: z.string().trim().min(1).max(150),
  title: z.string().trim().min(1).max(150),
  body: z.string().trim().min(1).max(20000),
  reference: z.string().trim().max(1000).default(""),
  position: z.number().int().min(0).max(100000).default(0),
  materialKind:z.enum(["library","reading","listening","vocabulary"]).default("library"),
  attachment:z.object({name:z.string().trim().min(1).max(200).regex(/\.pdf$/i),base64:z.string().min(8).max(Math.ceil(MAX_SUBJECT_PDF_BYTES/3)*4).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).optional(),
  timeline: z.array(timelineEntry).max(100).default([]),
});
export type LessonInput = z.infer<typeof lessonSchema>;
export type SubjectLesson = { id:string; workspace_id:string; strand:LessonInput["strand"]; topic:string; title:string; body:string; reference:string; timeline:LessonInput["timeline"]; position:number; material_kind:LessonInput["materialKind"]; attachment_name:string|null; active:boolean };
export type TopicProgress = { strand:string;topic:string;question_count:number;graded_count:number;mean_score:number|null;student_count:number };
export function parseTimeline(text:string): LessonInput["timeline"] {
  return text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(line=>{
    const separator=line.indexOf("|");
    if(separator<1) throw new Error("Each timeline line must contain a date and an event separated by |.");
    return timelineEntry.parse({date:line.slice(0,separator),event:line.slice(separator+1)});
  });
}
export function rankTopicProgress(rows:TopicProgress[]) {
  // 0 is a real failed score; null means insufficient practice, not zero mastery.
  return [...rows].sort((a,b)=>{
    if(a.mean_score===null && b.mean_score!==null)return 1;
    if(b.mean_score===null && a.mean_score!==null)return -1;
    return (Number(a.mean_score)-Number(b.mean_score)) || a.topic.localeCompare(b.topic,"az");
  });
}
