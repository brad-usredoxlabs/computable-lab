import type { ScientistIntent } from '../compiler/scientistIntent/types.js';
import {
  answeredQuantities,
  destinationCounts,
  loadQuantityPolicy,
  type AnswerTurns,
} from './reconcileDraftQuantities.js';

export interface Derivation {
  path: string;
  rule: 'explicit-count-per-destination' | 'confirmed-quantity';
  input: string;
  value: number;
}

type Fields = Record<string, unknown>;

// Work on a copy. The caller must revalidate any changes before compilation.
export function reconcileProposal(doc: ScientistIntent, statements: string[], answers: AnswerTurns) {
  const proposal = structuredClone(doc);
  const derived: Derivation[] = [];
  const diagnostics: string[] = [];
  const materials = new Map<string, Array<{ fields: Fields; path: string }>>();
  function bind(fields: Fields, path: string) {
    if (typeof fields.material !== 'string') return;
    const label = fields.material.trim().toLowerCase();
    materials.set(label, [...(materials.get(label) ?? []), { fields, path }]);
  }
  function requireValue(fields: Fields, key: string, fact: Derivation) {
    if (fields[key] === undefined) {
      fields[key] = fact.value;
      derived.push(fact);
    } else if (fields[key] !== fact.value)
      diagnostics.push(fact.path + ' must preserve the stated value ' + fact.value);
  }
  const policy = loadQuantityPolicy();
  proposal.actions.forEach((action, index) => {
    const fields = action as unknown as Fields;
    const path = '/actions/' + index;
    bind(fields, path);
    if (Array.isArray(fields.composition))
      fields.composition.forEach((item, i) => bind(item, path + '/composition/' + i));
    if (proposal.actions.filter((a) => a.action === action.action).length !== 1) return;
    for (const [key, value] of answeredQuantities(action.action, answers, policy)) {
      if (value <= 0 || (key === 'volumeUl' && fields.volume !== undefined)) continue;
      const pattern = policy.quantityStatementPatterns?.[key];
      if (pattern && statements.slice(1).some((text) => new RegExp(pattern, 'i').test(text))) continue;
      requireValue(fields, key, {
        path: path + '/' + key,
        rule: 'confirmed-quantity',
        input: action.action + '.' + key,
        value,
      });
    }
  });
  const counts = destinationCounts(statements.join('\n'));
  for (const [label, values] of counts) {
    const targets = materials.get(label);
    if (targets?.length !== 1 || new Set(values).size !== 1) continue;
    const { fields, path } = targets[0]!;
    requireValue(fields, 'count', {
      path: path + '/count',
      rule: 'explicit-count-per-destination',
      input: label,
      value: values[0]!,
    });
  }
  return { proposal, derived, diagnostics };
}
