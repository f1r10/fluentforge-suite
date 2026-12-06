export type SubjectTopic={id:string;strand:"english"|"az_history"|"world_history";name:string;parent_id:string|null;grade:number|null;period:string;description:string;archived_at:string|null;created_at:string};
export type SubjectGroup={id:string;name:string;description:string;archived_at:string|null;created_at:string};
export type SubjectGroupMember={student_id:string;students:{username:string;first_name:string;last_name:string;status?:string}|null;active:boolean};
export function topicDisplayPath(topic:SubjectTopic,topics:SubjectTopic[]){
 const byId=new Map(topics.map(t=>[t.id,t]));const seen=new Set<string>();const names:string[]=[];
 let current:SubjectTopic|undefined=topic;
 while(current&&!seen.has(current.id)&&names.length<20){seen.add(current.id);names.unshift(current.name);current=current.parent_id?byId.get(current.parent_id):undefined;}
 return names.join(" / ");
}
