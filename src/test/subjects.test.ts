import { describe, expect, it } from "vitest";
import { gradeSubjectAnswer, subjectQuestionSchema, canAccessSubjectWorkspace, type TeacherQuestion, type Workspace } from "@/lib/subjects";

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

describe("subject workspace authorization", () => {
  const workspace: Workspace = { id: "history-a", subject: "history", title: "History", curriculum_year: 2027, teacher_id: "teacher-a" };
  it("isolates teachers and never lets student membership grant write privileges", () => {
    expect(canAccessSubjectWorkspace({ role: "owner" }, workspace, false, true)).toBe(true);
    expect(canAccessSubjectWorkspace({ role: "teacher", teacherId: "teacher-a" }, workspace, false, true)).toBe(true);
    expect(canAccessSubjectWorkspace({ role: "teacher", teacherId: "teacher-b" }, workspace, true, false)).toBe(false);
    expect(canAccessSubjectWorkspace({ role: "student", studentId: "student-a" }, workspace, true, false)).toBe(true);
    expect(canAccessSubjectWorkspace({ role: "student", studentId: "student-a" }, workspace, true, true)).toBe(false);
    expect(canAccessSubjectWorkspace({ role: "student", studentId: "student-a" }, workspace, false, false)).toBe(false);
  });
});

it("scores coded multiple selections independent of order and rejects duplicates", () => {
  const q: TeacherQuestion = { ...question, kind: "multi_select", answer_key: [0, 2] };
  expect(gradeSubjectAnswer(q, [2, 0])).toBe(1);
  expect(gradeSubjectAnswer(q, [0, 1])).toBe(0);
  expect(() => gradeSubjectAnswer(q, [0, 0])).toThrow();
});

it("rejects a teacher assigned to the wrong subject and legacy student in a scoped workspace",()=>{
const workspace:Workspace={id:"w",subject:"history",title:"History",curriculum_year:2027,teacher_id:"t"};
expect(canAccessSubjectWorkspace({role:"teacher",teacherId:"t",subject:"english"},workspace,true,false)).toBe(false);
expect(canAccessSubjectWorkspace({role:"student",studentId:"s",legacyAccess:true},workspace,true,false)).toBe(false);
});
