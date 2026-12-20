import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, extname } from 'node:path';
import { z } from 'zod';

export const hash = (input: string | Buffer) => createHash('sha256').update(input).digest('hex');
const text = z.string().trim().min(1);
const base = z.object({ id: text, question: text });
const page = z.number().int().positive();
export const suite = z
  .strictObject({
    version: z.literal(1),
    split: z.enum(['development', 'held-out']),
    documents: z
      .array(z.strictObject({ path: text, sha256: z.string().regex(/^[a-f0-9]{64}$/), family: text }))
      .min(1),
    discovery: z.array(base.extend({ source: text.nullable(), page: page.optional() }).strict()).min(1),
    comprehension: z
      .array(
        base
          .extend({ source: text, page, answers: z.array(text).min(1).nullable(), evidence: text.nullable() })
          .strict(),
      )
      .min(1),
  })
  .superRefine((s, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    const docs = new Set(s.documents.map((d) => d.path));
    if (docs.size !== s.documents.length) fail('Duplicate source');
    const ids = new Set<string>();
    for (const c of [...s.discovery, ...s.comprehension]) {
      if (ids.has(c.id)) fail('Duplicate case ID');
      ids.add(c.id);
      if (c.source !== null && !docs.has(c.source)) fail('Source is outside split');
      if (c.source === null && c.page) fail('Absent result cannot have a page');
    }
    for (const c of s.comprehension) {
      if ((c.answers === null) !== (c.evidence === null)) fail('Check answer and evidence');
    }
  });
export type Suite = z.infer<typeof suite>;
export type Doc = Suite['documents'][number];
export type Row = { id: string; pass: boolean; ms: number; [field: string]: unknown };
export function inventory(
  root: string,
  relative = 'protocols',
): { path: string; sha256: string; bytes: number; format: string }[] {
  const path = join(root, relative);
  const info = lstatSync(path);
  if (info.isSymbolicLink()) throw Error('Symbolic links are not supported in the benchmark corpus');
  if (info.isDirectory())
    return readdirSync(path)
      .sort()
      .flatMap((n) => inventory(root, join(relative, n)));
  if (!info.isFile()) throw Error('Expected a regular file');
  return [
    {
      path: relative,
      sha256: hash(readFileSync(path)),
      bytes: info.size,
      format: extname(relative).toLowerCase(),
    },
  ];
}
export function checkSplits(dev: Suite, held: Suite) {
  if (dev.split !== 'development' || held.split !== 'held-out') throw Error('Wrong split');
  if (
    dev.documents.some((d) =>
      held.documents.some((h) => h.family === d.family || h.sha256 === d.sha256 || h.path === d.path),
    )
  )
    throw Error('A source or family occurs in both splits');
}
export const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
export const replySchema = z.strictObject({ answer: text.nullable(), quote: text.nullable() });
export function grade(c: Suite['comprehension'][number], response: unknown, passage: string) {
  const { answer, quote } = replySchema.parse(response);
  const correct =
    c.answers === null
      ? answer === null
      : answer !== null && c.answers.some((a) => normalize(a) === normalize(answer));
  const cited =
    c.evidence === null
      ? quote === null
      : quote !== null &&
        normalize(passage).includes(normalize(quote)) &&
        normalize(quote).includes(normalize(c.evidence));
  return {
    correct,
    cited,
    pass: correct && cited,
    unsupported: answer !== null && (!cited || c.answers === null),
  };
}
export function retrievalScore(
  c: Suite['discovery'][number],
  hits: { source: string; page?: number | undefined }[],
) {
  if (!c.source) return { pass: hits.length === 0, abstained: hits.length === 0 };
  const docs = [...new Set(hits.map((h) => h.source))];
  const rank = docs.indexOf(c.source) + 1;
  const pageHit =
    c.page === undefined
      ? undefined
      : hits.slice(0, 3).some((h) => h.source === c.source && h.page === c.page);
  return {
    rank: rank || null,
    top1: rank === 1,
    top3: rank > 0 && rank <= 3,
    pageHit,
    pass: rank > 0 && rank <= 3 && pageHit !== false,
  };
}
