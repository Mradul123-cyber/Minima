import { z } from 'zod';

const description = { alt: z.string().trim().min(1).max(125), caption: z.string().trim().min(1).max(125).optional() };
const axis = z.number().min(-100).max(100);
const point = z.number().min(-10).max(10);
const index = z.number().int().min(0).max(15);
const tone = z.enum(['mint', 'gold', 'ink', 'muted', 'coral']);
const graphModel = z.strictObject({
  kind: z.literal('graph'),
  ...description,
  coefficients: z.array(z.number().min(-10000).max(10000)).min(1).max(5),
  domain: z.tuple([axis, axis]),
  cursor: axis.optional(),
  showTangent: z.boolean().optional(),
});
const moleculeModel = z.strictObject({
  kind: z.literal('molecule'),
  ...description,
  atoms: z.array(z.strictObject({
    label: z.string().trim().min(1).max(12),
    at: z.tuple([point, point, point]),
    tone: tone.optional(),
  })).min(2).max(16),
  bonds: z.array(z.tuple([index, index])).min(1).max(32),
});

export const interactiveModel = z.discriminatedUnion('kind', [graphModel, moleculeModel]).superRefine((model, ctx) => {
  if (model.kind === 'graph') {
    const [lo, hi] = model.domain;
    if (hi - lo < .001) ctx.addIssue({ code: 'custom', path: ['domain'], message: 'Requires an increasing domain' });
    if (model.cursor !== undefined && (model.cursor < lo || model.cursor > hi))
      ctx.addIssue({ code: 'custom', path: ['cursor'], message: 'Cursor must be inside domain' });
    return;
  }
  const coords = new Set(model.atoms.map(atom => atom.at.join(',')));
  if (coords.size !== model.atoms.length) ctx.addIssue({ code: 'custom', path: ['atoms'], message: 'Duplicate atom position' });
  const seen = new Set<string>();
  for (const [i, [a, b]] of model.bonds.entries()) {
    const key = a < b ? a + ':' + b : b + ':' + a;
    if (a === b || Math.max(a, b) >= model.atoms.length || seen.has(key))
      ctx.addIssue({ code: 'custom', path: ['bonds', i], message: 'Invalid or duplicate bond' });
    seen.add(key);
  }
});

export type GraphModel = z.infer<typeof graphModel>;
export type MoleculeModel = z.infer<typeof moleculeModel>;