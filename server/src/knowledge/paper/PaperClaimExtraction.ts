import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { paperPolicy } from './PaperAcquisition.js';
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
        lastLine: z.number().int().positive().optional(),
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
const limits = paperPolicy.claimExtraction;
const responseFormat = {
  type: 'json_schema' as const,
  json_schema: {
    name: 'paper_findings',
    schema: z.toJSONSchema(z.object({ claims: z.array(proposalSchema).max(limits.findingsPerBatch) }), {
      io: 'input',
    }),
  },
};
export interface ExtractionInput {
  vocabulary?: typeof roles;
  pages: PaperPage[];
  original: string;
  selections: { id: string; label: string; page: number; quote: string }[];
}
export type PaperExtractor = (input: ExtractionInput) => Promise<{ claims: Proposal[]; gaps: string[] }>;
interface NumberedLine {
  page: number;
  line: number;
  text: string;
}
const commonWords = new Set(
  'a an and are as at be by did do does for from how in is it of on or that the their these this to was were what which with'.split(
    ' ',
  ),
);
const tokens = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// Rank short passages across the entire document before applying the context budget.
// Retain nearby lines for column labels, figure captions and comparisons.
function focusedLines(pages: PaperPage[], original: string) {
  const query = new Set(tokens(original).filter((word) => !commonWords.has(word)));
  const windows: { rows: NumberedLine[]; hits: string[] }[] = [];
  for (const page of pages) {
    const lines = page.text
      .split(/\r\n?|\n/)
      .map((text, i) => ({ page: page.pageNumber, line: i + 1, text }));
    for (let start = 0; start < lines.length; start += 5) {
      const words = new Set(
        tokens(
          lines
            .slice(start, start + 5)
            .map((row) => row.text)
            .join(' '),
        ),
      );
      const hits = [...query].filter((word) => words.has(word));
      windows.push({ rows: lines.slice(Math.max(0, start - 2), start + 7), hits });
    }
  }
  const counts = new Map<string, number>();
  for (const window of windows) for (const hit of window.hits) counts.set(hit, (counts.get(hit) ?? 0) + 1);
  const ranked = windows
    .filter((w) => w.hits.length)
    .map((w) => ({
      ...w,
      score: w.hits.reduce((n, term) => n + Math.log1p(windows.length / counts.get(term)!), 0),
    }))
    .sort((a, b) => b.score - a.score);
  const selected = new Map<string, NumberedLine>();
  let size = 0;
  // A wording with no literal matches can still be relevant (synonyms, for example).
  // Sample an opening window from each page before considering the remaining windows.
  const candidates = ranked.length ? ranked : [...windows.filter((w) => w.rows[0]?.line === 1), ...windows];
  for (const { rows } of candidates) {
    const extra = rows.filter((r) => !selected.has(r.page + '/' + r.line));
    const chars = extra.reduce((n, r) => n + JSON.stringify([r.page, r.line, r.text]).length, 0);
    if (size + chars > limits.focusedInputChars) continue;
    for (const r of extra) selected.set(r.page + '/' + r.line, r);
    size += chars;
  }
  return [...selected.values()].sort((a, b) => a.page - b.page || a.line - b.line);
}

export function paperExtractor(client: InferenceClient, config: InferenceConfig): PaperExtractor {
  return async ({ pages, original, selections, vocabulary = roles }) => {
    if (!selections.length && !pages.some((page) => page.text.trim()))
      return { claims: [], gaps: ['The PDF has no extracted text to review. Choose a text-readable copy.'] };
    const batches: string[][] = [[]],
      gaps: string[] = [];
    let used = 0;
    // Preserve original line numbers even when a long paper needs several model calls.
    const focused = original.trim() ? focusedLines(pages, original) : [];

    if (original.trim()) {
      batches[0] = focused.map((r) => JSON.stringify([r.page, r.line, r.text]));
    } else
      for (const page of pages) {
        const lines = page.text.split(/\r\n?|\n/);
        for (const [i, line] of lines.entries()) {
          const row = JSON.stringify([page.pageNumber, i + 1, line]);
          if (row.length > limits.batchInputChars) {
            gaps.push(
              'Page ' +
                page.pageNumber +
                ', extracted line ' +
                (i + 1) +
                ' is too long for automatic review.',
            );
            continue;
          }
          if (used + row.length > limits.batchInputChars && batches.at(-1)!.length) {
            batches.push([]);
            used = 0;
          }
          batches.at(-1)!.push(row);
          used += row.length;
        }
      }
    const claims: Proposal[] = [];
    for (const [i, lines] of batches.slice(0, limits.maxBatches).entries()) {
      const parsed = await completeKnowledgeClaims(
        client,
        config,
        [
          { role: 'system', content: prompt },
          {
            role: 'user',
            content: JSON.stringify({
              original,
              vocabulary,
              predicates: paperPredicates.getAll().map(({ id, label }) => ({ id, label })),
              selections: selections.slice(0, 24).map((s) => ({ ...s, quote: s.quote.slice(0, 1000) })),
              lines,
            }),
          },
        ],
        undefined,
        {
          maxTokens: Math.min(limits.maxOutputTokens, config.maxTokens ?? limits.maxOutputTokens),
          enableThinking: false,
          allowEmpty: true,
          responseFormat,
        },
      );
      if ('error' in parsed) {
        gaps.push(
          'Extraction batch ' +
            (i + 1) +
            ': ' +
            ('clarificationNeeded' in parsed && parsed.clarificationNeeded
              ? 'No structured claims returned.'
              : parsed.error),
        );
        if (parsed.error.startsWith('Inference error:')) {
          if (i + 1 < batches.length)
            gaps.push(
              'Extraction stopped before the remaining passages. You can retry or attach evidence manually.',
            );
          break;
        }
        continue;
      }
      if (parsed.claims.length > limits.findingsPerBatch)
        gaps.push('Additional candidate findings in batch ' + (i + 1) + ' need review.');
      for (const raw of parsed.claims.slice(0, limits.findingsPerBatch)) {
        // JSON models frequently represent an omitted optional field with null.
        const row = proposalSchema.safeParse(
          JSON.parse(JSON.stringify(raw), (_key, v) => (v === null ? undefined : v)),
        );
        if (row.success) {
          for (const item of row.data.evidence) {
            if (
              item.quote ||
              item.selectionId ||
              item.purpose ||
              !item.page ||
              !item.firstLine ||
              !item.lastLine
            )
              continue;
            if (item.lastLine < item.firstLine || item.lastLine - item.firstLine >= 8) continue;
            const page = pages.find((p) => p.pageNumber === item.page);
            const excerpt = page?.text.split(/\r\n?|\n/).slice(item.firstLine - 1, item.lastLine);
            if (
              excerpt?.length === item.lastLine - item.firstLine + 1 &&
              excerpt.every((line, i) =>
                lines.includes(JSON.stringify([item.page, item.firstLine! + i, line])),
              )
            ) {
              item.quote = excerpt.join('\n');
              item.startColumn = 0;
            }
          }
          claims.push(row.data);
        } else gaps.push('An incomplete model proposal in batch ' + (i + 1) + ' needs manual review.');
      }
    }
    if (batches.length > limits.maxBatches)
      gaps.push('Additional pages exceed the extraction budget and need review.');
    if (!claims.length && !gaps.length)
      gaps.push(
        'No supported findings were returned for the reviewed passages. You can add your wording as a finding and select evidence in the PDF.',
      );
    return { claims, gaps };
  };
}
