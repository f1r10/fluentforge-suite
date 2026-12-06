import { describe, expect, it } from "vitest";
import { gradeSubjectAnswer, subjectQuestionSchema, type TeacherQuestion } from "@/lib/subjects";

const question: TeacherQuestion = { id: "q", workspace_id: "w", strand: "az_history", topic: "Chronology", kind: "single", prompt: "?", source_text: "", source_reference: "", options: ["A", "B", "C"], active: true, answer_key: 1, explanation: "" };
describe("subject questions", () => {
  it("grades single choice on the server and rejects invalid choices", () => {
    expect(gradeSubjectAnswer(question, 1)).toBe(1);
    expect(gradeSubjectAnswer(question, 0)).toBe(0);
    expect(() => gradeSubjectAnswer(question, 8)).toThrow();
  });
  it("validates complete chronological permutations", () => {
    const q: TeacherQuestion = { ...question, kind: "chronology", answer_key: [2, 0, 1] };
    expect(gradeSubjectAnswer(q, [2, 0, 1])).toBe(1);
    expect(gradeSubjectAnswer(q, [0, 1, 2])).toBe(0);
    expect(() => gradeSubjectAnswer(q, [2, 2, 1])).toThrow();
  });
  it("keeps written source answers pending for manual review", () => {
    expect(gradeSubjectAnswer({ ...question, kind: "source_written", answer_key: "rubric" }, "evidence")).toBeNull();
    expect(() => gradeSubjectAnswer({ ...question, kind: "source_written" }, 1)).toThrow();
  });
  it("rejects invalid question keys and missing sources", () => {
    const base = { workspaceId: "a1b2c3d4-1234-4567-8123-123456789abc", strand: "az_history", topic: "Topic", prompt: "Prompt", options: ["A", "B"] };
    expect(subjectQuestionSchema.safeParse({ ...base, kind: "single", answer: 1 }).success).toBe(true);
    expect(subjectQuestionSchema.safeParse({ ...base, kind: "single", answer: 2 }).success).toBe(false);
    expect(subjectQuestionSchema.safeParse({ ...base, kind: "chronology", answer: [1, 1] }).success).toBe(false);
    expect(subjectQuestionSchema.safeParse({ ...base, kind: "source_written", options: [], answer: "rubric" }).success).toBe(false);
  });
});
