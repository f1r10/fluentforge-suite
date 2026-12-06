import { z } from "zod";
import type { Answer, SubjectQuestion } from "./subjects";

export type SubjectExam = { id: string; workspace_id: string; title: string; mode: "dim_2027" | "custom"; duration_minutes: number; question_ids: string[]; active: boolean; self_student_id?: string | null };
export type SubjectExamAttempt = { id: string; workspace_id: string; exam_id: string; student_id: string; started_at: string; deadline_at: string; submitted_at: string | null; answers: Record<string, Answer>; grades: Record<string, number | null>; feedback: Record<string, string> };
export type ExamSession = { attempt: SubjectExamAttempt; exam: SubjectExam; questions: SubjectQuestion[]; reviewKeys?: Record<string,{answer:Answer;explanation:string}>; serverTime: string };
export const examSchema = z.object({
  workspaceId: z.string().uuid(),
  title: z.string().trim().min(1).max(150),
  mode: z.enum(["dim_2027", "custom"]),
  duration: z.number().int().min(1).max(180),
  questionIds: z.array(z.string().uuid()).min(1).max(60).refine(ids => new Set(ids).size === ids.length),
});
export function examSummary(attempt: SubjectExamAttempt, count: number) {
  const values = Object.values(attempt.grades);
  return { answered: Object.keys(attempt.answers).length, total: count, pending: values.filter(v => v === null).length, score: values.reduce<number>((sum,v) => sum + (v ?? 0), 0) };
}
export function questionDistribution(questions: SubjectQuestion[]) {
  return { closed: questions.filter(q => q.kind === "single").length, coded: questions.filter(q => q.kind === "chronology" || q.kind === "multi_select").length, written: questions.filter(q => q.kind === "source_written").length };
}

export const selfExamSchema=z.object({
 workspaceId:z.string().uuid(),requestId:z.string().uuid(),
 count:z.number().int().min(1).max(60),duration:z.number().int().min(1).max(180),
 strand:z.enum(["","az_history","world_history","english"]).default(""),
 topic:z.string().trim().max(150).default(""),
 kinds:z.array(z.enum(["single","multi_select","chronology","source_written"])).min(1).max(4).refine(v=>new Set(v).size===v.length),
 history:z.enum(["all","unanswered","incorrect"]).default("all"),
});

export type SelfExamFilters=Omit<z.infer<typeof selfExamSchema>,"workspaceId"|"requestId">;
