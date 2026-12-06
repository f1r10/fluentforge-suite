import { z } from "zod";
import type { Answer, SubjectQuestion } from "./subjects";

export type SubjectExam = { id: string; workspace_id: string; title: string; mode: "dim_2027" | "custom"; duration_minutes: number; question_ids: string[]; active: boolean };
export type SubjectExamAttempt = { id: string; workspace_id: string; exam_id: string; student_id: string; started_at: string; deadline_at: string; submitted_at: string | null; answers: Record<string, Answer>; grades: Record<string, number | null>; feedback: Record<string, string> };
export type ExamSession = { attempt: SubjectExamAttempt; exam: SubjectExam; questions: SubjectQuestion[]; serverTime: string };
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
