import {z} from 'zod';

export const LECTURE_MARKER='MINIMA_LECTURE_V1';
export const RELAY_LECTURE='MINIMA_KG_LECTURE_V1';
const lectureWireSchema=z.strictObject({
  title:z.string().trim().min(1).max(72), summary:z.string().trim().min(1).max(320),
  html:z.string().min(1).max(4700), css:z.string().max(2300), js:z.string().min(1).max(2200),
  cues:z.array(z.string().trim().min(1).max(700)).min(1).max(8),
}).refine(v=>JSON.stringify(v).length<=10800 &&
  !/<\/\s*script|[\u0000]/iu.test(v.js) && !/<\/\s*style|[\u0000]/iu.test(v.css));
// Slack formats this one literal as a link even in some fenced replies. No other URLs are unwrapped.
export const lectureSchema=lectureWireSchema.transform(v=>({...v,
  js:v.js.replace(/<http:\/\/www\.w3\.org\/2000\/svg(?:\|[^<>\r\n]{1,128})?>/gu,'http://www.w3.org/2000/svg'),
}));
export type Lecture=z.infer<typeof lectureSchema>;
export function readLectureReply(text:string):Lecture|undefined{
  if(!text.startsWith(LECTURE_MARKER+'\n')||text.length>11000)return;
  try{
    const p=lectureSchema.safeParse(JSON.parse(text.slice(LECTURE_MARKER.length)));
    return p.success?p.data:undefined;
  }catch{return;}
}
export const lectureFrameSchema=z.strictObject({
  cue:z.number().int().min(0).max(7), seconds:z.number().min(0).max(180),
  duration:z.number().min(0).max(180).optional(),progress:z.number().min(0).max(1), static:z.boolean(),
});
export type LectureFrame=z.infer<typeof lectureFrameSchema>;
