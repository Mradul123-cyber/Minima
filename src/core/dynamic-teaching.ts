import { z } from 'zod';
import { validTeachingPath } from './teaching-path';

const id = z.string().regex(/^[a-z][a-z0-9_-]{0,23}$/u);
const safeText = (max:number) => z.string().trim().min(1).max(max).refine(s=>!/[<>\u0000-\u001f]/u.test(s));
const n = z.number().min(-960).max(960);
const xy = z.tuple([n,n]);
const xyz = z.tuple([n,n,n]);
const vector = z.union([xy,xyz]);
const tone = z.enum(['ink','muted','mint','gold','coral']);
const path = z.string().min(2).max(550).refine(validTeachingPath);
const svgStyle = { tone:tone.optional() };
const radius=z.number().min(1).max(240);
const fontSize=z.number().min(12).max(56).optional();
const primitive = z.discriminatedUnion('k',[
  z.strictObject({id,k:z.literal('line'),a:xy,b:xy,dash:z.boolean().optional(),...svgStyle}),
  z.strictObject({id,k:z.literal('circle'),at:xy,r:z.number().positive().max(300),fill:z.boolean().optional(),...svgStyle}),
  z.strictObject({id,k:z.literal('path'),d:path,fill:z.boolean().optional(),...svgStyle}),
  z.strictObject({id,k:z.literal('label'),at:xy,text:safeText(75),size:fontSize,...svgStyle}),
  z.strictObject({id,k:z.literal('ink'),at:xy,text:safeText(75),size:fontSize,
    mark:z.enum(['underline','circle','arrow']).optional(),end:xy.optional(),r:radius.optional(),
    strokes:z.array(path).min(1).max(8).optional(),...svgStyle}),
  z.strictObject({id,k:z.literal('sphere'),at:xy,r:radius,text:safeText(12).optional(),...svgStyle}),
  z.strictObject({id,k:z.literal('rod'),a:xy,b:xy,r:radius.optional(),...svgStyle}),
  z.strictObject({id,k:z.literal('vessel'),at:xy,w:z.number().min(40).max(480),h:z.number().min(40).max(300),
    level:z.number().min(0).max(1).optional(),...svgStyle}),
]);
const shape=z.union([primitive,z.strictObject({id,k:z.literal('group'),nodes:z.array(primitive).min(1).max(24)})]);
const meshStyle = {tone:tone.optional()};
const size = z.number().positive().max(20);
const mesh = z.discriminatedUnion('k',[
  z.strictObject({id,k:z.literal('sphere'),at:xyz,r:size,...meshStyle}),
  z.strictObject({id,k:z.literal('box'),at:xyz,size:z.tuple([size,size,size]),...meshStyle}),
  z.strictObject({id,k:z.literal('segment'),a:xyz,b:xyz,r:size.optional(),...meshStyle}),
  z.strictObject({id,k:z.literal('label'),at:xyz,text:safeText(75),...meshStyle}),
]);
const visual = z.discriminatedUnion('k',[
  z.strictObject({id,k:z.literal('svg'),alt:safeText(125),nodes:z.array(shape).min(1).max(30)}),
  z.strictObject({id,k:z.literal('3d'),alt:safeText(125),nodes:z.array(mesh).min(1).max(24)}),
  z.strictObject({id,k:z.literal('ref'),alt:safeText(125),key:id,rev:z.number().int().min(1).max(9999),tone:tone.optional()}),
]);

// Time is relative to the audio segment, not a guessed TTS duration.
const tick = z.number().int().min(0).max(1000);
const common = {id,c:z.number().int().min(0).max(9),at:tick,to:tick.optional()};
const action = z.discriminatedUnion('k',[
  z.strictObject({...common,k:z.enum(['show','hide','focus','write'])}),
  z.strictObject({...common,k:z.literal('move'),by:vector}),
  z.strictObject({...common,k:z.literal('transform'),rotate:z.union([n,xyz]).optional(),scale:z.number().positive().max(8).optional()}),
]);
const schema = z.strictObject({
  v:z.literal(1), visuals:z.array(visual).max(4).optional(),
  hidden:z.array(id).max(24).optional(), actions:z.array(action).max(60).optional(),
  scenes:z.array(z.strictObject({c:common.c,figure:id.optional(),blocks:z.array(z.number().int().min(0).max(7)).max(8),
    title:safeText(72).optional(),accent:safeText(42).optional(),layout:z.enum(['left','right','stack']).optional()})).min(1).max(8).optional(),
});
export type DynamicTeaching = z.infer<typeof schema>;
export type Drawing = Extract<z.infer<typeof visual>,{k:'svg'}>;
export type Primitive = z.infer<typeof primitive>;
export type DrawingNode = z.infer<typeof shape>;
export type TeachingScene = NonNullable<DynamicTeaching['scenes']>[number];
export type DynamicTeachingAction = z.infer<typeof action>;
export type TeachingSlots = { blocks:number; notes:boolean; visual:boolean; cues:number };

// Optional capability hint, independent of the base prompt and voice directive.
export const drawingGuide = [
  'Direct English visuals in this same board. Optional extra d (<=6000 chars, base board separately <=3900):',
  '{v:1,visuals:[{id,k:"svg",alt,nodes}],actions:[{id,k,c,at,to}],scenes?:[{c,figure:id,blocks:[0,1],title?,accent?,layout?}]}.',
  'Scenes start at cue c (first 0), layout right/left/stack. All ids unique lowercase. 480x300, leave margins.',
  'Nodes {id,k,tone?,...}: sphere at:[x,y] r text?, rod a b, vessel at(center) w h level(0..1), line a b dash?, path d(SVG) fill?, circle at r fill?, label/ink at text size?, ink mark:arrow/underline end or circle r, group nodes (one level). Tones ink/mint/gold/muted/coral.',
  'Actions target id or block-N: show/write (auto-hidden until then), hide, focus, move by:[dx,dy], transform rotate:degrees or scale. c=cue index, 0<=at<to<=1000 within spoken cue. Time each change to its meaning. Use separate short math blocks for distinct equations, not one wide line. No code.'
].join(' ');

// No lookups, external sources, HTML, scripts, loaders, or effects occur during validation.
export function readDynamicTeaching(value:unknown, slots:TeachingSlots): DynamicTeaching|undefined {
  const parsed=schema.safeParse(value);
  if(!parsed.success) return;
  const d=parsed.data;
  if(JSON.stringify(d).length>6000) return;
  const targets=new Map<string,{dims:0|2|3;canWrite:boolean}>();
  const reserved=/^(?:title|visual|notes|block-\d+)$/u;
  const add=(key:string,dims:0|2|3,canWrite:boolean)=>{
    if(reserved.test(key)||targets.has(key))return false;
    targets.set(key,{dims,canWrite});
    return true;
  };
  targets.set('title',{dims:0,canWrite:true});
  if(slots.notes)targets.set('notes',{dims:0,canWrite:true});
  if(slots.visual)targets.set('visual',{dims:0,canWrite:false});
  for(let i=0;i<slots.blocks;i++)targets.set('block-'+i,{dims:0,canWrite:true});
  for(const vis of d.visuals??[]){
    const dims=vis.k==='3d'?3:2;
    if(!add(vis.id,dims,false))return;
    if(vis.k==='ref')continue;
    for(const node of vis.nodes){
      if(!add(node.id,dims,vis.k==='svg'))return;
      if(node.k==='group')for(const child of node.nodes)if(!add(child.id,2,true))return;
    }
  }
  if(targets.size>115)return;
  let previous=-1;
  for(const scene of d.scenes??[]){
    if(scene.c<=previous||(previous===-1&&scene.c!==0)||scene.c>=Math.max(1,slots.cues)||
      scene.blocks.some(i=>i>=slots.blocks)||new Set(scene.blocks).size!==scene.blocks.length||
      (scene.figure&&!d.visuals?.some(v=>v.id===scene.figure)))return;
    previous=scene.c;
  }
  if(new Set(d.hidden??[]).size!==(d.hidden?.length??0)||d.hidden?.some(key=>!targets.has(key)))return;
  for(const step of d.actions??[]){
    const target=targets.get(step.id);
    if(!target||step.c>=slots.cues||(step.to!==undefined&&step.to<=step.at))return;
    if(step.k==='write'&&!target.canWrite)return;
    if(step.k==='move'&&step.by.length!==target.dims)return;
    if(step.k==='transform'){
      if(!target.dims||(step.rotate===undefined&&step.scale===undefined))return;
      if(step.rotate!==undefined&&(typeof step.rotate==='number'?2:3)!==target.dims)return;
    }
  }
  return d;
}

// Recover individual incomplete directions only when the remaining program
// validates in full. Never repair unknown versions or oversized input.
export function recoverDrawing(value:unknown,slots:TeachingSlots){
  const candidate=schema.extend({
    visuals:z.array(z.unknown()).max(4).optional(),actions:z.array(z.unknown()).max(60).optional(),
  }).safeParse(value);
  if(!candidate.success||JSON.stringify(candidate.data).length>6000)return;
  const data=candidate.data;
  const visuals=data.visuals?.map(v=>{
    if(!v||typeof v!=='object'||!('nodes' in v)||!Array.isArray(v.nodes)||v.nodes.length>30||!('k' in v)||v.k!=='svg')return v;
    return {...v,nodes:v.nodes.filter(n=>shape.safeParse(n).success)};
  });
  const base=readDynamicTeaching({...data,visuals,actions:undefined},slots);
  if(!base)return;
  const actions=data.actions?.filter(a=>readDynamicTeaching({...base,actions:[a]},slots));
  if(data.actions?.length&&!actions?.length)return;
  return readDynamicTeaching({...base,actions},slots);
}

/** Resolve one cue onto the actual playback clock, even when later TTS clips have not arrived. */
export function teachingCueActions(plan:DynamicTeaching, cue:number, durationMs:number) {
  if(!Number.isInteger(cue)||cue<0||cue>9||!Number.isFinite(durationMs)||durationMs<=0)return [];
  return (plan.actions??[]).filter(a=>a.c===cue).map(action=>({
    action, startMs:durationMs*action.at/1000, endMs:durationMs*(action.to??action.at)/1000,
  })).sort((a,b)=>a.startMs-b.startMs);
}
