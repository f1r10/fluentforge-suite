export type AnalyticsRow={student_id:string;username:string;first_name:string;last_name:string;active:boolean;responses:number;pending:number;graded_questions:number;mastery:number|null;submitted_exams:number;running_exams:number;completed_lessons:number};
export type AnalyticsReport={total:number;active_students:number;responses:number;pending:number;mastery:number|null;graded_questions:number;completed_lessons:number;submitted_exams:number;rows:AnalyticsRow[];daily:{day:string;responses:number;mean_score:number|null}[]};
export type MonitorStatus="all"|"running"|"submitted"|"overdue"|"review";
export type MonitorRow={id:string;student_id:string;exam_id:string;title:string;username:string;first_name:string;last_name:string;started_at:string;deadline_at:string;submitted_at:string|null;question_count:number;answered:number;pending:number;score:number;status:Exclude<MonitorStatus,"all">};
export type MonitorReport={total:number;running:number;overdue:number;review:number;submitted:number;server_time:string;rows:MonitorRow[]};
export type TrashKind="question"|"lesson"|"exam"|"media"|"topic"|"group"|"catalog"|"notification";
export type TrashRow={id:string;kind:TrashKind;title:string;date:string;restored_id:string|null};
export type AuditRow={id:number;entity_type:string;entity_id:string;action:string;created_at:string};
export function csvCell(value:unknown){
 let text=value==null?"":typeof value==="object"?JSON.stringify(value):String(value);
 // Prevent spreadsheet formula injection, including leading control characters.
 let index=0;
 while(index<text.length&&(text.charCodeAt(index)<=32||/\s/.test(text[index]!)))index++;
 if("=+-@".includes(text[index]??"\uFFFF"))text="'"+text;
 return '"'+text.replaceAll('"','""')+'"';
}
export function csvRows(headers:string[],rows:unknown[][]){return "\uFEFF"+[headers,...rows].map(r=>r.map(csvCell).join(",")).join("\r\n");}
