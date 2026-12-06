import type {SubjectQuestion} from "./subjects";
import type {SubjectLesson} from "./subject-learning";
export type SubjectCatalog={id:string;title:string;description:string;visibility:"draft"|"assigned"|"all";archived_at:string|null;created_at:string};
export type CatalogItem={id:string;kind:"question"|"lesson";question_id:string|null;lesson_id:string|null;position:number;question?:SubjectQuestion;lesson?:SubjectLesson};
