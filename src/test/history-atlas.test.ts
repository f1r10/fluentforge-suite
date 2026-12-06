import {describe,it,expect} from "vitest";
import {eventsForYear,validAtlasYear,atlasQueryUrl,polygonPath,polityColor} from "@/lib/history-atlas";
describe("Historical atlas",()=>{
it("uses the requested exact snapshot without interpolation",()=>{expect(validAtlasYear(1918)).toBe(true);expect(validAtlasYear(0)).toBe(false);expect(validAtlasYear(-3401)).toBe(false);expect(new URL(atlasQueryUrl(1918)).searchParams.get("where")).toBe("Year = 1918 AND Type = 'POLITY'");expect(()=>atlasQueryUrl(NaN)).toThrow();});
it("separates Azerbaijani and world historical events",()=>{expect(eventsForYear(1918,"az_history")).toHaveLength(5);expect(eventsForYear(1918,"world_history")).toHaveLength(3);expect(eventsForYear(1900)).toEqual([]);expect(eventsForYear(1918).every(e=>e.source.startsWith("https://"))).toBe(true);});
it("renders closed SVG polygon paths and validates fill",()=>{expect(polygonPath({geometry:{type:"Polygon",coordinates:[[[0,0],[1,1],[0,0]]]},properties:{OBJECTID:1,Year:1918,Name:"test",AreaSqKM:1,Type:"POLITY",Color:null,Wikipedia:null,Wikidata:null,SeshatID:null}})).toContain("M360.00 180.00");expect(polityColor("0x112233")).toBe("#112233");expect(polityColor("url(x)")).toBe("#82939a");});
});
