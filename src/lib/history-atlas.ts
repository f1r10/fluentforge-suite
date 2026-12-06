// Cliopatria aligned v1.2 public read-only layer (CC BY 4.0).
// Bennett et al., Scientific Data 12, 247 (2025), UC Merced GIS Center alignment.
export const ATLAS_SOURCE="https://ucmerced-giscenter.github.io/cliopatria/";
const ENDPOINT="https://services2.arcgis.com/wx8u046p68e0iGuj/arcgis/rest/services/Aligned_Cliopatria_v1_2_WGS84/FeatureServer/0/query";
type Point=[number,number];
type Properties={OBJECTID:number;Year:number;Name:string|null;AreaSqKM:number|null;Color:string|null;Type:string|null;Wikipedia:string|null;Wikidata:string|null;SeshatID:string|null};
export type AtlasFeature={properties:Properties;geometry:{type:"Polygon";coordinates:Point[][]}|{type:"MultiPolygon";coordinates:Point[][][]}};
export type HistoryEvent={year:number;date:string;strand:"az_history"|"world_history";title:string;description:string;significance:string;source:string};
export const HISTORY_EVENTS:HistoryEvent[]=[
{year:1918,date:"1918-03-03",strand:"world_history",title:"Brest-Litovsk sülhü",description:"Sovet Rusiyası Mərkəzi dövlətlərlə ayrıca sülh müqaviləsi bağladı və Birinci dünya müharibəsinin Şərq cəbhəsindən çıxdı.",significance:"Müharibənin gedişinə və Şərqi Avropada siyasi sərhədlərə təsir göstərdi.",source:"https://actualites.musee-armee.fr/expositions-en/1918-armistices-episode-3/?lang=en"},
{year:1918,date:"1918-05-28",strand:"az_history",title:"Azərbaycan Xalq Cümhuriyyətinin elan edilməsi",description:"Azərbaycan Milli Şurası Tiflisdə İstiqlal Bəyannaməsini qəbul etdi və müstəqil respublikanı elan etdi.",significance:"Azərbaycanın müasir dövlətçilik tarixində parlamentli respublikanın əsasını qoydu.",source:"https://axc.preslib.az/en/page/41rUR0xeMH"},
{year:1918,date:"1918-06-04",strand:"az_history",title:"Batum müqaviləsi",description:"Azərbaycan Xalq Cümhuriyyəti və Osmanlı dövləti dostluq müqaviləsi imzaladı.",significance:"Yeni respublikanın xarici əlaqələrinin formalaşması baxımından əhəmiyyətli idi.",source:"https://axc.preslib.az/en/page/shSvZwk4be"},
{year:1918,date:"1918-09-15",strand:"az_history",title:"Bakının azad edilməsi",description:"Qafqaz İslam Ordusu Bakı şəhərinə nəzarəti ələ aldı.",significance:"Cümhuriyyət hökumətinin Bakıda fəaliyyət göstərməsi üçün şərait yarandı.",source:"https://axc.preslib.az/en/page/shSvZwk4be"},
{year:1918,date:"1918-10-30",strand:"world_history",title:"Mudros barışığı",description:"Osmanlı dövləti ilə Antanta arasında atəşkəs razılaşması imzalandı.",significance:"Osmanlı dövlətinin Birinci dünya müharibəsində iştirakına son qoydu.",source:"https://anzacportal.dva.gov.au/wars-and-missions/ww1/politics/armistice"},
{year:1918,date:"1918-11-09",strand:"az_history",title:"Üçrəngli dövlət bayrağının qəbul edilməsi",description:"Azərbaycan Xalq Cümhuriyyətinin üçrəngli bayrağı qəbul edildi.",significance:"Müstəqil dövlətin rəmzlərindən biri formalaşdı.",source:"https://axc.preslib.az/en/page/shSvZwk4be"},
{year:1918,date:"1918-11-11",strand:"world_history",title:"Kompyen barışığı",description:"Almaniya ilə müttəfiqlər arasında atəşkəs imzalandı; Qərb cəbhəsində döyüşlər dayandı.",significance:"1919-cu il sülh konfransına və müharibədən sonrakı siyasi düzənə yol açdı.",source:"https://www.diplomatie.gouv.fr/en/node/3751/the-armistice-of-11-november-1918-and-the-quai-d-orsay"},
{year:1918,date:"1918-12-07",strand:"az_history",title:"Azərbaycan parlamentinin açılması",description:"Azərbaycan Xalq Cümhuriyyətinin parlamentinin ilk iclası keçirildi.",significance:"Qanunverici hakimiyyət və siyasi təmsilçilik institutları inkişaf etdi.",source:"https://axc.preslib.az/en/page/shSvZwk4be"}
];
export function eventsForYear(year:number,strand?:HistoryEvent["strand"]){return HISTORY_EVENTS.filter(e=>e.year===year&&(!strand||e.strand===strand)).sort((a,b)=>a.date.localeCompare(b.date));}
export function validAtlasYear(year:number){return Number.isInteger(year)&&year>=-3400&&year<=2024&&year!==0;}
export function atlasQueryUrl(year:number,offset=0){
  if(!validAtlasYear(year)||!Number.isInteger(offset)||offset<0||offset>10000)throw new Error("Invalid atlas request");
  const p=new URLSearchParams({f:"geojson",where:"Year = "+year+" AND Type = 'POLITY'",outFields:"OBJECTID,Year,Name,AreaSqKM,Color,Type,Wikipedia,Wikidata,SeshatID",returnGeometry:"true",outSR:"4326",maxAllowableOffset:"0.12",geometryPrecision:"3",orderByFields:"OBJECTID ASC",resultRecordCount:"500",resultOffset:String(offset)});
  return ENDPOINT+"?"+p.toString();
}
export async function fetchAtlasYear(year:number,signal?:AbortSignal):Promise<AtlasFeature[]>{
  const result:AtlasFeature[]=[];
  for(let offset=0;offset<=2500;offset+=500){
    const r=await fetch(atlasQueryUrl(year,offset),{signal,credentials:"omit",referrerPolicy:"no-referrer"});
    if(!r.ok)throw new Error("Historical map service unavailable");
    const json=await r.json();
    if(json.error||json.type!=="FeatureCollection"||!Array.isArray(json.features))throw new Error("Invalid historical map response");
    const valid=json.features.filter((f:AtlasFeature)=>f?.properties?.Year===year&&["Polygon","MultiPolygon"].includes(f?.geometry?.type));
    result.push(...valid);
    if(json.features.length<500)return result;
  }
  throw new Error("Historical map exceeds safe page limit");
}
export function polygonPath(feature:AtlasFeature){
  const polygons=feature.geometry.type==="Polygon"?[feature.geometry.coordinates]:feature.geometry.coordinates;
  return polygons.flatMap(p=>p.map(ring=>ring.filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=180&&Math.abs(y)<=90).map(([x,y],i)=>(i?"L":"M")+((x+180)*2).toFixed(2)+" "+((90-y)*2).toFixed(2)).join(" ")+" Z")).join(" ");
}
export function polityColor(color:string|null){return typeof color==="string"&&/^(#|0x)[0-9a-f]{6}$/i.test(color)?"#"+color.replace(/^(#|0x)/i,""):"#82939a";}

export type YearReference={title:string;url:string;language:"az"|"en"};
export async function fetchYearReferences(year:number,language:"az"|"en",signal?:AbortSignal):Promise<YearReference[]>{
  if(!validAtlasYear(year))throw new Error("Invalid year");
  const title=year<0?(language==="az"?"E.ə. "+Math.abs(year):Math.abs(year)+" BC"):String(year);
  const params=new URLSearchParams({action:"query",format:"json",origin:"*",list:"search",srsearch:language==="az"?title+" Azərbaycan tarix":title+" world history",srlimit:"12",srprop:"",utf8:"1"});
  const result=await fetch("https://"+language+".wikipedia.org/w/api.php?"+params.toString(),{credentials:"omit",referrerPolicy:"no-referrer",signal});
  if(!result.ok)throw new Error("Reference search unavailable");
  const json=await result.json();
  if(json.error||!Array.isArray(json.query?.search))throw new Error("Reference search unavailable");
  return json.query.search.filter((r:unknown):r is {pageid:number;title:string}=>!!r&&typeof r==="object"&&"pageid" in r&&Number.isInteger(r.pageid)&&"title" in r&&typeof r.title==="string").map((r:{pageid:number;title:string})=>({title:r.title,url:"https://"+language+".wikipedia.org/?curid="+r.pageid,language}));
}
