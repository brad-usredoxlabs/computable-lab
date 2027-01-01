import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { object } from '../../revisions/RecordRevisionService.js';
import { sourcePathChild } from '../../jsonld/JsonLdProjector.js';
import type { ProjectedFact, ProjectedLink } from '../../graph-query/QualifiedProjection.js';

type SearchTerm = { key: string; ids?: string[]; labels: string[]; topic?: string };
export const paperVocabulary = (
  parse(
    readFileSync(new URL('../../../../config/ingestion/paper-find-terms.yaml', import.meta.url), 'utf8'),
  ) as { terms: SearchTerm[] }
).terms;
export function textKey(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[.?!]+$/u, '')
    .trim()
    .replace(/\s+/gu, ' ');
}
export function termKey(value: string) {
  const key = textKey(value);
  return (
    paperVocabulary.find(
      (term) =>
        term.labels.some((label) => textKey(label) === key) || term.ids?.some((id) => textKey(id) === key),
    )?.key ?? key
  );
}

function describe(term: Record<string, unknown>) {
  const label = String(term.label ?? term.unresolvedLabel ?? term.id ?? '');
  const identity = typeof term.id === 'string' ? term.id : '';
  const definition = identity
    ? paperVocabulary.find((row) => row.ids?.includes(identity))
    : paperVocabulary.find((row) => row.labels.some((l) => textKey(l) === textKey(label)));
  return { label, identity, termKey: definition?.key ?? textKey(label), topic: definition?.topic ?? '' };
}

/** A pooled measurement has one operational fraction. Each member retains its own address and role. */
export function projectPaperBindings(
  recordId: string,
  payload: Record<string, unknown>,
  facts: ProjectedFact[],
  links: ProjectedLink[],
) {
  for (const [bindingId, raw] of Object.entries(object(payload.bindings))) {
    const binding = object(raw),
      value = object(binding.value),
      role = String(binding.role);
    const path = sourcePathChild('$.bindings', bindingId) + '.value';
    const pool = Array.isArray(value.pooled) ? value.pooled.map((term) => describe(object(term))) : undefined;
    const composition = pool ? 'Pooled: ' + pool.map((t) => t.label).join(' / ') : 'Single binding';
    const emit = (term: ReturnType<typeof describe>, fieldPath: string, suffix: string) => {
      if (!term.label) return;
      const fields = { bindingId, role, ...term, composition };
      facts.push({
        id: recordId + '#' + bindingId + suffix,
        kind: 'semantic-binding',
        path: fieldPath,
        fields: Object.fromEntries(
          Object.entries(fields).map(([k, value]) => [k, { type: 'text' as const, value }]),
        ),
      });
      links.push({
        from: '$',
        relation: 'quantity_binding',
        target: fieldPath,
        fieldPath,
        mode: 'local',
        meaning: 'recorded-reference',
      });
    };
    if (!pool) {
      emit(describe(value), path, '');
      continue;
    }
    const topic = pool[0]?.topic ?? '';
    emit(
      {
        label: pool.map((term) => term.label).join(' / '),
        identity: '',
        termKey: '',
        topic: pool.every((term) => term.topic === topic) ? topic : '',
      },
      path,
      '',
    );
    pool.forEach((term, index) =>
      emit({ ...term, topic: '' }, sourcePathChild(path + '.pooled', String(index)), '/' + index),
    );
  }
}
