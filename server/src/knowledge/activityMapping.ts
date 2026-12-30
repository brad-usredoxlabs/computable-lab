import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { object } from '../revisions/RecordRevisionService.js';
import { termKey } from './paper/PaperSearchTerms.js';

const mapping = z
  .object({
    activities: z.record(z.string(), z.string()),
    roles: z.record(z.string(), z.object({ predicate: z.string(), targetKey: z.string() })),
  })
  .parse(
    parse(readFileSync(new URL('../../../config/ingestion/activity-mappings.yaml', import.meta.url), 'utf8')),
  );

export function activityMapping(p: Record<string, unknown>, title?: string) {
  const predicate = object(p.predicate);
  const target = object(p.object ?? p.term);
  const key = String(target.id ?? '');
  if (
    predicate.kind === 'ontology' &&
    predicate.id === 'RO:0000087' &&
    target.kind === 'ontology' &&
    Object.hasOwn(mapping.roles, key)
  )
    return mapping.roles[key]!;
  const relation = String(p.relation ?? '');
  const id = Object.hasOwn(mapping.activities, relation) ? mapping.activities[relation] : predicate.id;
  return {
    predicate: typeof id === 'string' ? id : relation,
    targetKey: termKey(String(target.label || title || key)),
  };
}
