export const DEFAULT_DAILY_REPORT_HOUR=7;
export const isDailyReportHour=(value:unknown):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>=5&&value<=13;
export type DailyReportRecord={date:string;status:'pending'|'ready'|'no-data'|'failed';reply?:string};
export type DailyReportSnapshot={enabled:boolean;hour:number;yesterday:string;canGenerate:boolean;dates:string[];selected?:DailyReportRecord};
export type DailyReportActivity={observedMinutes:number;productiveMinutes:number;distractingMinutes:number;uncertainMinutes:number};
export type DailyKnowledgeUpdate={category:string;chapter?:string;summary?:string;change:'created'|'updated'|'resolved'|'deleted'};
