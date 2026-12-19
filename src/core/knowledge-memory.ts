import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1).max(max);
const folderId = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,115}$/);
const id = z.string().uuid();
const category = z.enum(['strong-points','weak-points','recall-gaps','conceptual-misunderstandings','mistake-patterns','learning-progress','learning-preferences','goals']);
const tags = z.array(text(64)).max(10);
const observation = text(350).optional();

export const memorySearchSchema = z.strictObject({
  scope: z.enum(['global','chapter']).optional(), folderId: folderId.optional(), subjectId: folderId.optional(),
  chapterId: folderId.optional(), category: category.optional(), concept: text(64).optional(),
  query: text(120).optional(), folderQuery: text(100).optional(), related: z.boolean().optional(), includeEvidence: z.boolean().optional(), limit: z.number().int().min(1).max(100).optional(),
});
export const memoryOpsSchema = z.array(z.discriminatedUnion('op', [
  z.strictObject({op:z.literal('create'),folderId,text:text(600),tags:tags.optional(),observation}),
  z.strictObject({op:z.literal('update'),id,folderId:folderId.optional(),text:text(600).optional(),tags:tags.optional(),observation}),
  z.strictObject({op:z.literal('resolve'),id,observation}),
  z.strictObject({op:z.literal('remove'),id}),
  z.strictObject({op:z.literal('alias'),concept:text(64),alias:text(64)}),
  z.strictObject({op:z.literal('connect'),from:text(64),to:text(64),relation:text(64)}),
])).max(8);
export const memoryEditSchema = z.strictObject({id,text:text(600)});
export const memoryDeleteSchema = z.strictObject({id});
export const memoryClearSchema = z.strictObject({folderId:folderId.optional()});

export type MemorySearch = z.infer<typeof memorySearchSchema>;
export type MemoryOp = z.infer<typeof memoryOpsSchema>[number];
export type MemoryFolder = {id:string; parentId:string|null; kind:'subject'|'chapter'|'category'|'global'; name:string; position:number};
export type MemoryEntry = {id:string; folderId:string; text:string; tags:string[]; observations:string[]; updatedAt:string};
export type MemoryResult = {matches:MemoryEntry[]; relatedConcepts:string[]; folders?:MemoryFolder[]};
export type DailyKnowledgeUpdate = { category:string; chapter?:string; summary?:string; change:'created'|'updated'|'resolved'|'deleted' };
