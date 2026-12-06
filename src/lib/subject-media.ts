export const MAX_SUBJECT_MEDIA_BYTES=20*1024*1024;
export const SUBJECT_MEDIA_MIME={"png":"image/png","jpg":"image/jpeg","jpeg":"image/jpeg","webp":"image/webp","pdf":"application/pdf"} as const;
export type SubjectMediaMime=(typeof SUBJECT_MEDIA_MIME)[keyof typeof SUBJECT_MEDIA_MIME];
export type SubjectMedia={id:string;title:string;original_filename:string;kind:"image"|"document";mime_type:SubjectMediaMime;size_bytes:number;source_reference:string;created_at:string;archived_at:string|null};
export function subjectMediaMime(filename:string):SubjectMediaMime|null{
 const ext=filename.trim().toLowerCase().split(".").at(-1)??"";
 return Object.prototype.hasOwnProperty.call(SUBJECT_MEDIA_MIME,ext)?SUBJECT_MEDIA_MIME[ext as keyof typeof SUBJECT_MEDIA_MIME]:null;
}
export function subjectMediaSignature(bytes:Uint8Array,mime:SubjectMediaMime){
 const ascii=(start:number,length:number)=>String.fromCharCode(...bytes.slice(start,start+length));
 if(bytes.length<12)return false;
 if(mime==="application/pdf")return ascii(0,5)==="%PDF-";
 if(mime==="image/png")return [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
 if(mime==="image/jpeg")return bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 return mime==="image/webp"&&ascii(0,4)==="RIFF"&&ascii(8,4)==="WEBP";
}
