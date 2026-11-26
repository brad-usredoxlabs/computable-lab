import type { SequenceService } from './SequenceService.js';
import { object } from '../revisions/RecordRevisionService.js';

export class SequenceProjectError extends Error {
  constructor(message: string, public status = 422) { super(message); }
}

/** Filing is never a substitute for permission to read a selected source. */
export function sequenceProjectIds(payload: unknown): string[] {
  const p = object(payload);
  if (Object.hasOwn(p, 'projectIds')) {
    if (!Array.isArray(p.projectIds) || p.projectIds.some(id => typeof id !== 'string' || !id.trim()) || new Set(p.projectIds).size !== p.projectIds.length) {
      throw new SequenceProjectError('Choose distinct saved project IDs, or an empty project list for unfiled work.');
    }
    return [...p.projectIds] as string[];
  }
  const legacy = p.studyId ?? object(p.links).studyId;
  return typeof legacy === 'string' && legacy ? [legacy] : [];
}

export function hasSequenceProjectScope(payload: unknown): boolean {
  const p = object(payload);
  return Object.hasOwn(p, 'projectIds') || typeof p.studyId === 'string' || typeof object(p.links).studyId === 'string';
}

/** Compatibility studyId is a projection; exact origins remain in pinned sources. */
export function sequenceProjectFields(payload: unknown) {
  const projectIds = sequenceProjectIds(payload);
  return { projectIds, ...(projectIds[0] ? { studyId: projectIds[0] } : {}) };
}

export function sequenceProjectLinks(payload: unknown) {
  const projectIds = sequenceProjectIds(payload);
  return { projectIds, ...(projectIds[0] ? { links: { studyId: projectIds[0] } } : {}) };
}

export async function resolveSequenceProjects(service: SequenceService, selection: unknown, fallback?: unknown) {
  const projectIds = sequenceProjectIds(hasSequenceProjectScope(selection) ? selection : fallback);
  for (const id of projectIds) {
    const record = await service.read(id);
    if (object(record.payload).kind !== 'study') throw new SequenceProjectError('Select a readable saved project.');
  }
  return sequenceProjectFields({ projectIds });
}

/** Defaults are resolved into the reviewed request, never into the input sequences. */
export function defaultSequenceProject(raw: Record<string, any>, activeProjectId?: string): Record<string, any> {
  if (!activeProjectId) return raw;
  const nested = raw.operation === 'save_sequence' || raw.operation === 'create_oligo' ? 'sequence'
    : raw.operation === 'save_assay' ? 'assay' : raw.operation === 'save_oligo' ? 'oligo' : null;
  if (nested) return hasSequenceProjectScope(raw[nested]) ? raw : { ...raw, [nested]: { ...raw[nested], projectIds: [activeProjectId] } };
  if (!['import_sequences', 'save_collection', 'save_conservation_intervals', 'prepare_primer_design', 'prepare_specificity', 'prepare_oligo_placement', 'run_mafft', 'run_blastn', 'run_virtual_pcr'].includes(raw.operation) || hasSequenceProjectScope(raw)) return raw;
  return { ...raw, projectIds: [activeProjectId] };
}
