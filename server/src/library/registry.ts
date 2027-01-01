import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

export function registry(input: unknown) {
  const { families } = z
    .object({ families: z.record(z.string(), z.array(z.string().regex(/^[a-z][a-z_-]*$/)).min(1)) })
    .parse(input);
  const types = new Map<string, string>();
  for (const [family, values] of Object.entries(families))
    for (const value of values) {
      if (types.has(value)) throw Error('Duplicate library type ' + value);
      types.set(value, family);
    }
  if (!types.has('other')) throw Error('Missing library fallback');
  return types;
}
export const types = registry(
  parse(readFileSync(new URL('../../../config/ingestion/library.yaml', import.meta.url), 'utf8')),
);
