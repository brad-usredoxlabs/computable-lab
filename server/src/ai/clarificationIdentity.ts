import {createHash} from 'node:crypto';
import {canonicalLabelKey} from '../materials/termId.js';
import type {ScientistIntentUnresolvedFact} from '../compiler/scientistIntent/types.js';

/** Stable wire identity, independent of compiler initialization or a page. */
export function factRequestId(fact: ScientistIntentUnresolvedFact): string {
  const key = JSON.stringify([
    fact.actionLocation?.actionIndex ?? null,
    fact.actionLocation?.action ?? null,
    fact.actionLocation?.argument ?? null,
    fact.reason,
    canonicalLabelKey(fact.label),
  ]);
  return `unresolved-c-${createHash('sha1').update(key).digest('hex').slice(0, 10)}`;
}
