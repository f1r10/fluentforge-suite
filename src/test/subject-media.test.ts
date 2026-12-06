import {describe,it,expect} from "vitest";
import {subjectMediaMime,subjectMediaSignature} from "@/lib/subject-media";
describe("private subject media",()=>{
 it("allows only supported non-scriptable image/document extensions",()=>{expect(subjectMediaMime("map.PNG")).toBe("image/png");expect(subjectMediaMime("test.svg")).toBeNull();expect(subjectMediaMime("pdf.html")).toBeNull();expect(subjectMediaMime("foo.pdf")).toBe("application/pdf");});
 it("checks actual file signatures instead of trusting MIME",()=>{const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0]);expect(subjectMediaSignature(png,"image/png")).toBe(true);expect(subjectMediaSignature(png,"application/pdf")).toBe(false);expect(subjectMediaSignature(new TextEncoder().encode("<html>test</html>"),"image/jpeg")).toBe(false);});
});
