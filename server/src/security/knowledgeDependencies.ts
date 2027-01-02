import type { SourcePin } from '../provenance/types.js';
import { object } from '../revisions/RecordRevisionService.js';

export function pinsIn(value: unknown): SourcePin[] {
  if (!value || typeof value !== 'object') return [];
  const p = object(value);
  if (
    p.kind === 'record' &&
    typeof p.id === 'string' &&
    typeof p.type === 'string' &&
    typeof p.contentHash === 'string' &&
    object(p.revisionRef).type === 'record-revision'
  )
    return [p as unknown as SourcePin];
  return Object.values(value).flatMap(pinsIn);
}

/** Only source-bearing fields participate. Output backlinks would create cycles. */
export function knowledgeDependencyIds(value: unknown): string[] {
  const p = object(value);
  let sources: unknown;
  switch (p.kind) {
    case 'assertion': {
      const pins = object(object(p.outcome).referenceComparison).pins;
      return Array.isArray(pins) ? pins.map(pin => String(object(pin).recordId)) : [];
    }
    case 'derivation-model':
      sources = p.previous;
      break;
    case 'record-revision':
      return knowledgeDependencyIds(p.snapshot);
    case 'paper-observation':
      sources = [p.experiment, p.measurement, p.reported, p.qualitative, p.derivation, p.runResult];
      break;
    case 'measurement-definition':
      sources = [p.pool, p.target, p.fractionOf];
      break;
    case 'calculation':
    case 'run-prediction':
    case 'dataset-definition':
    case 'dataset-export':
      sources = p;
      break;
    case 'measurement':
      sources = p.comparisonResult;
      break;
    case 'evidence':
      if (p.predictionAssessment) sources = [p.predictionAssessment, p.sources];
      break;
    case 'analysis-run':
      if (p.datasetDefinition) sources = [p.datasetDefinition, p.frozenInputRefs];
      break;
    case 'analysis-output-artifact':
      if (p.datasetDefinition) sources = [p.datasetDefinition, p.sourceRelations, p.runRef];
      break;
  }
  return [...new Set(pinsIn(sources).flatMap((ref) => [ref.id, ref.revisionRef.id]))];
}

export function frozenKnowledgeRecord(payload: unknown): boolean {
  const p = object(payload);
  switch (p.kind) {
    case 'derivation-model':
      return Boolean(p.formulaFamily);
    case 'calculation':
    case 'run-prediction':
    case 'dataset-definition':
    case 'dataset-export':
      return true;
    case 'analysis-run':
    case 'analysis-output-artifact':
      return Boolean(p.datasetDefinition);
    case 'evidence':
      return Boolean(p.predictionAssessment);
    case 'paper-observation':
      return Boolean(p.runResult);
    default:
      return false;
  }
}
