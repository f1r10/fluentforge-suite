import { z } from "zod";

export const SUBJECTS = [{ id: "english", label: "subject_english" }, { id: "history", label: "subject_history" }] as const;
export const subjectType = z.enum(["english","history"]);
export type SubjectType = z.infer<typeof subjectType>;
export function subjectPath(subject: SubjectType) { return subject === "english" ? "/english" as const : "/history" as const; }
export const HISTORY_PROGRAM = "https://dim.gov.az/az/metbuat/xeberler/abituriyentlerin-nezerine-6";
export const questionKind = z.enum(["single", "chronology", "multi_select", "source_written"]);
export const answerSchema = z.union([z.number().int().min(0).max(5), z.array(z.number().int().min(0).max(5)).min(2).max(6), z.string().trim().min(1).max(5000)]);
export type Answer = z.infer<typeof answerSchema>;

export const subjectQuestionSchema = z.object({
  workspaceId: z.string().uuid(),
  strand: z.enum(["az_history", "world_history", "english"]),
  topic: z.string().trim().min(1).max(150),
  kind: questionKind,
  prompt: z.string().trim().min(1).max(5000),
  sourceText: z.string().trim().max(10000).default(""),
  sourceReference: z.string().trim().max(1000).default(""),
  options: z.array(z.string().trim().min(1).max(500)).max(6),
  answer: answerSchema,
  explanation: z.string().trim().max(5000).default(""),
  examOnly: z.boolean().default(false),
  mediaId: z.string().uuid().optional(),
}).superRefine((q, ctx) => {
  const validOptions = q.options.length >= 2 && new Set(q.options.map((x) => x.toLowerCase())).size === q.options.length;
  const valid = q.kind === "single"
    ? validOptions && typeof q.answer === "number" && q.answer < q.options.length
    : q.kind === "chronology"
      ? validOptions && Array.isArray(q.answer) && q.answer.length === q.options.length && new Set(q.answer).size === q.options.length && q.answer.every((x) => x < q.options.length)
      : q.kind === "multi_select"
        ? validOptions && Array.isArray(q.answer) && q.answer.length >= 2 && q.answer.length < q.options.length && new Set(q.answer).size === q.answer.length && q.answer.every((x) => x < q.options.length)
        : q.options.length === 0 && typeof q.answer === "string" && !!q.sourceText;
  if (!valid) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["answer"], message: "Invalid options, answer key or source." });
});

export type SubjectQuestion = {
  id: string;
  workspace_id: string;
  strand: "az_history" | "world_history" | "english";
  topic: string;
  topic_id?: string;
  kind: z.infer<typeof questionKind>;
  prompt: string;
  source_text: string;
  source_reference: string;
  options: string[];
  active: boolean;
  exam_only?: boolean;
  media_id?: string | null;
  image_url?: string | null;
  image_name?: string;
};
export type TeacherQuestion = SubjectQuestion & { answer_key: Answer; explanation: string };
export type Workspace = { id: string; title: string; subject: SubjectType; curriculum_year: number; teacher_id: string };
export type SubjectTeacher = { id: string; username: string; display_name: string; enabled: boolean; subject: SubjectType };
export type SubjectAttempt = { id: string; question_id: string; student_id: string; submitted_answer: Answer; score: number | null; feedback: string | null; created_at: string };
export type SubjectEnrollment = { student_id: string; active: boolean; students: { username: string; first_name: string; last_name: string } | null };

export function gradeSubjectAnswer(question: TeacherQuestion, answer: Answer): number | null {
  if (question.kind === "source_written") {
    if (typeof answer !== "string" || !answer.trim()) throw new Error("Written answer required.");
    return null;
  }
  if (question.kind === "single") {
    if (typeof answer !== "number" || !Number.isInteger(answer) || answer < 0 || answer >= question.options.length) throw new Error("Invalid choice.");
    return answer === question.answer_key ? 1 : 0;
  }
  if (question.kind === "multi_select") {
    if (!Array.isArray(answer) || answer.length < 2 || new Set(answer).size !== answer.length || answer.some((x) => !Number.isInteger(x) || x < 0 || x >= question.options.length)) throw new Error("Invalid selection.");
    const key = question.answer_key;
    return Array.isArray(key) && answer.length === key.length && answer.every((x) => key.includes(x)) ? 1 : 0;
  }
  if (!Array.isArray(answer) || answer.length !== question.options.length || new Set(answer).size !== question.options.length || answer.some((x) => !Number.isInteger(x) || x < 0 || x >= question.options.length)) throw new Error("Submit a complete ordering.");
  const key = question.answer_key;
  return Array.isArray(key) && answer.every((x, i) => x === key[i]) ? 1 : 0;
}

export type SubjectActor = { role: "owner" } | { role: "teacher"; teacherId: string; subject?: SubjectType } | { role: "student"; studentId: string; legacyAccess?: boolean };

export function canAccessSubjectWorkspace(actor: SubjectActor, workspace: Workspace, activeEnrollment: boolean, write: boolean): boolean {
  if (actor.role === "owner") return true;
  if (actor.role === "teacher") return actor.teacherId === workspace.teacher_id && (!actor.subject || actor.subject === workspace.subject);
  return !write && activeEnrollment && actor.legacyAccess !== true;
}
