import { isDraftAddress, projectDraftLayout, type DraftContainer } from './draftLayout.js';
import type { IntendedUse } from '../../agent-runtime/ScientificIntent.js';
import { UNRESOLVED_ARGUMENTS_CODE } from '../resolution/resolveNounsPass.js';
import type { ScientistIntentCompileResult } from './compileScientistIntent.js';
import type { ScientistIntent, ScientistIntentUnresolvedFact } from './types.js';
import { defaultScientistIntentVocabulary } from './vocabulary.js';

export interface DraftRequirement {
  label: string;
  reason: string;
  location?: NonNullable<ScientistIntentUnresolvedFact['actionLocation']>;
  domain: 'material' | 'labware' | 'other';
  requiredFor: 'current-request' | 'inventory-binding' | 'event-generation';
  rule: 'compiler' | 'unresolved-inventory-identity' | 'layout-only';
}

export interface RequirementsReview {
  intendedUse: IntendedUse;
  operation: 'project-preview';
  graphDraft?: import('../../ai/graphDraft.js').GraphDraft;
  requirements: DraftRequirement[];
  containers?: DraftContainer[];
}

// Classify questions, never change the compiler outcome, terminal artifacts,
// or binding evidence. Even an entirely deferred draft remains unbound.
export function assessPreviewRequirements(
  compiled: ScientistIntentCompileResult,
  intendedUse: IntendedUse | undefined,
  deferInventoryFor: readonly ('explore' | 'design')[] | undefined,
  facts: readonly ScientistIntentUnresolvedFact[] = compiled.clarifications,
  doc?: ScientistIntent,
  onDeck = false,
): { required: readonly ScientistIntentUnresolvedFact[]; review?: RequirementsReview } {
  if (!intendedUse || compiled.outcome !== 'needs-clarification' || !facts.length) return { required: facts };
  const preview =
    deferInventoryFor?.some((use) => use === intendedUse) &&
    compiled.diagnostics.every((d) => d.severity !== 'error' || d.code === UNRESOLVED_ARGUMENTS_CODE);
  const vocabulary = defaultScientistIntentVocabulary();
  const required: ScientistIntentUnresolvedFact[] = [];
  // The drawing can represent explicit source addresses even though the
  // executable pattern cannot. Only defer when projection retains every
  // address on the named source. Keep all other diagnostics in force.
  const layoutCandidates = new Set(facts.filter(fact => {
    const loc = fact.actionLocation;
    if (!preview || !doc || fact.reason !== 'unrealized-declared-argument' ||
        loc?.actionIndex === undefined || loc.action !== 'serial_dilution' || loc.argument !== 'sourceWells') return false;
    const action = doc.actions[loc.actionIndex];
    const wells = action?.sourceWells;
    return action?.action === loc.action && !!action.source?.trim() &&
      Array.isArray(wells) && wells.length > 0 && wells.every(isDraftAddress) && String(wells) === fact.label;
  }));
  const containers = preview && doc ? projectDraftLayout(doc, facts.filter(f => !layoutCandidates.has(f))) : [];
  const requirements = facts.map((fact): DraftRequirement => {
    const loc = fact.actionLocation;
    if (loc && layoutCandidates.has(fact) && containers.some(container =>
      container.mentions.some(m => m.actionIndex === loc.actionIndex && m.role === 'source' &&
        m.positions.length > 0 && !m.unresolved.length))) {
      return {domain:'labware', label:fact.label, reason:fact.reason, location:loc,
        requiredFor:'event-generation', rule:'layout-only'};
    }
    const declared =
      loc?.action && loc.argument
        ? vocabulary.argContracts(loc.action).find((c) => c.name === loc.argument)?.domain
        : undefined;
    const domains = Array.isArray(declared) ? declared : [declared];
    const domain =
      domains.length === 1 && (domains[0] === 'material' || domains[0] === 'labware') ? domains[0] : 'other';
    // A concept/product distinction with the same display name can stay
    // unresolved on a drawing. Neither candidate becomes an accepted binding.
    const candidates = fact.candidates ?? [];
    const sameNamePair = domain === 'material' && fact.reason === 'ambiguous-noun' &&
      candidates.length === 2 && candidates.every(c => c.ref && c.label.trim()) &&
      candidates[0]!.label === candidates[1]!.label &&
      ['concept','vendor-product'].every(level => candidates.some(c =>
        'referentLevel' in c && c.referentLevel === level));
    const defer =
      preview &&
      domain !== 'other' &&
      (sameNamePair || (fact.reason === 'unknown-noun' && !candidates.some(c => c.ref))) &&
      !!fact.label.trim() &&
      'journey' in fact &&
      !!fact.journey &&
      !('readings' in fact);
    if (!defer) required.push(fact);
    return {
      domain,
      label: fact.label,
      reason: fact.reason,
      ...(loc ? { location: loc } : {}),
      requiredFor: defer ? 'inventory-binding' : 'current-request',
      rule: defer ? 'unresolved-inventory-identity' : 'compiler',
    };
  });

  // A design in the editor needs an editable result. Once ordinary
  // questions are resolved, keep the original binding questions available
  // for the next answer turn. Layout-only cases still use graph review.
  if (onDeck && intendedUse === 'design' && !required.length &&
      requirements.every(r => r.requiredFor === 'inventory-binding')) {
    required.push(...facts);
    for (const requirement of requirements) {
      requirement.requiredFor = 'current-request';
      requirement.rule = 'compiler';
    }
  }

  return {
    required,
    review: {
      intendedUse,
      operation: 'project-preview',
      requirements,
      ...(containers.length ? { containers } : {}),
    },
  };
}
