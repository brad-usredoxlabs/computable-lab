import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { paperPredicates } from './PaperPublication.js';
import { completeKnowledgeClaims } from '../../api/handlers/KnowledgeAIHandlers.js';
import type { InferenceClient } from '../../ai/types.js';
import type { InferenceConfig } from '../../config/types.js';
import type { PaperPage } from './PaperEvidence.js';

const roleSchema = z
  .object({
    label: z.string().min(1),
    shape: z.enum(['term', 'term-or-pool']),
    prefixes: z.array(z.string()),
  })
  .strict();
export const roles = z
  .record(z.string(), z.record(z.string(), roleSchema))
  .parse(
    parse(readFileSync(new URL('../../../../config/ingestion/paper-roles.yaml', import.meta.url), 'utf8')),
  );
const prompt = readFileSync(
  new URL('../../../../config/ingestion/paper-claims-prompt.md', import.meta.url),
  'utf8',
);
const words = z.string().trim().min(1).max(2000);
const term = z.object({ surface: words, term: words, curie: z.string().optional() });
export const proposalSchema = z.object({
  statement: words,
  proposition: z.object({ subject: words, predicate: words, subjectCurie: words.optional() }).optional(),
  qualifiers: z.array(words).max(24).default([]),
  objectType: words.optional(),
  phrase: words.optional(),
  bindings: z
    .array(term.extend({ role: words, members: z.array(term).max(16).optional() }))
    .max(32)
    .default([]),
  evidence: z
    .array(
      z.object({
        selectionId: z.string().optional(),
        page: z.number().int().positive().optional(),
        quote: z.string().min(1).max(16000).optional(),
        label: words.optional(),
        firstLine: z.number().int().positive().optional(),
        startColumn: z.number().int().nonnegative().optional(),
        purpose: z.enum(['component-fold', 'total-fold']).optional(),
      }),
    )
    .max(48)
    .default([]),
  comparison: words.optional(),
  gaps: z.array(words).max(32).default([]),
});
export type Proposal = z.infer<typeof proposalSchema>;
export interface ExtractionInput {
  pages: PaperPage[];
  original: string;
  selections: { id: string; label: string; page: number; quote: string }[];
}
export type PaperExtractor = (input: ExtractionInput) => Promise<{ claims: Proposal[]; gaps: string[] }>;
export function paperExtractor(client: InferenceClient, config: InferenceConfig): PaperExtractor {
  return async ({ pages, original, selections }) => {
    const batches: string[][] = [[]],
      gaps: string[] = [];
    let used = 0;
    // Preserve original line numbers even when a long paper needs several model calls.
    for (const page of pages) {
      const lines = page.text.split(/\r\n?|\n/);
      for (const [i, line] of lines.entries()) {
        const row = JSON.stringify([page.pageNumber, i + 1, line]);
        if (row.length > 20000) {
          gaps.push(
            'Page ' + page.pageNumber + ', extracted line ' + (i + 1) + ' is too long for automatic review.',
          );
          continue;
        }
        if (used + row.length > 20000 && batches.at(-1)!.length) {
          batches.push([]);
          used = 0;
        }
        batches.at(-1)!.push(row);
        used += row.length;
      }
    }
    const claims: Proposal[] = [];
    for (const [i, lines] of batches.slice(0, 24).entries()) {
      const parsed = await completeKnowledgeClaims(client, config, [
        { role: 'system', content: prompt },
        {
          role: 'user',
          content: JSON.stringify({
            original,
            vocabulary: roles,
            predicates: paperPredicates.getAll().map(({ id, label }) => ({ id, label })),
            selections,
            lines,
          }),
        },
      ]);
      if ('error' in parsed) {
        gaps.push(
          'Extraction batch ' +
            (i + 1) +
            ': ' +
            ('clarificationNeeded' in parsed && parsed.clarificationNeeded
              ? 'No structured claims returned.'
              : parsed.error),
        );
        continue;
      }
      if (parsed.claims.length > 8)
        gaps.push('Additional candidate findings in batch ' + (i + 1) + ' need review.');
      for (const raw of parsed.claims.slice(0, 8)) {
        const row = proposalSchema.safeParse(raw);
        if (row.success) claims.push(row.data);
        else gaps.push('An incomplete model proposal in batch ' + (i + 1) + ' needs manual review.');
      }
    }
    if (batches.length > 24)
      gaps.push('Extraction covered the first 24 text batches. Additional pages need review.');
    return { claims, gaps };
  };
}
