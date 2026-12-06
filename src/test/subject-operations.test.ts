import {describe,it,expect} from "vitest";
import {csvCell,csvRows} from "@/lib/subject-operations";
describe("scoped exports",()=>{
 it("escapes quotes and blocks formula injection",()=>{expect(csvCell('a"b')).toBe('"a""b"');expect(csvCell("=1+1")).toBe("\"'=1+1\"");expect(csvCell(" \t@SUM(A1)")).toBe("\"' \t@SUM(A1)\"");expect(csvRows(["name"],[["Azərbaycan"]])).toBe('\uFEFF"name"\r\n"Azərbaycan"');});
});
