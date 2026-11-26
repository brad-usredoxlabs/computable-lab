import type { AppContext } from '../server.js';
import { contentHash, object, RecordRevisionService } from '../revisions/RecordRevisionService.js';
import { SequenceService, SequenceError } from './SequenceService.js';
import { readConservationAlignment, readConservationSet } from './ConservationWorkspace.js';
import { readPrimerDecision } from './PrimerDesignWorkspace.js';
import { readSpecificityDecision } from './SpecificityWorkspace.js';

export const GENOMICS_HANDOFF_SCHEMA = 'https://computable-lab.com/schema/computable-lab/sequence-analysis/genomics-handoff.schema.yaml';
type Pin = {kind: 'record'; type: 'record-revision'; id: string};
type Source = {ref: Pin; recordId: string; payload: Record<string, any>};

/** Inspection only. The producing native owner still certifies completion. */
export async function inspectGenomicsHandoff(ctx: AppContext, actor: string, raw: unknown) {
  const validation = ctx.validator.validate(raw, GENOMICS_HANDOFF_SCHEMA);
  if (!validation.valid) throw new SequenceError(validation.errors.map(e => `${e.path}: ${e.message}`).join('; '));
  const handoff = raw as Record<string, any>;
  const reader = new SequenceService(ctx, actor).forReading();
  const revisions = new RecordRevisionService(ctx.store);
  const sources = new Map<string, Source>();
  const read = async (ref: Pin, kinds: string[]): Promise<Source> => {
    const envelope = await reader.read(ref.id);
    if (object(envelope.payload).kind !== 'record-revision') throw new SequenceError('Handoffs require saved source revisions.');
    const revision = await revisions.read(ref), payload = object(revision.payload.snapshot);
    if (!kinds.includes(String(payload.kind))) throw new SequenceError(`Expected ${kinds.join(' or ')}, got ${String(payload.kind)}.`);
    const source = {ref, recordId: revision.payload.sourceRecordId, payload};
    sources.set(ref.id, source);
    return source;
  };
  const same = (a: unknown, b: unknown) => contentHash(a) === contentHash(b);
  const matches = (ref: unknown, target: Source) => object(ref).id === (object(ref).type === 'record-revision' ? target.ref.id : target.recordId);
  const collection = async (ref: Pin) => {
    const source = await read(ref, ['sequence-collection']);
    for (const member of source.payload.members) await read(member, ['sequence']);
    return source;
  };
  const assay = async (ref: Pin) => {
    const source = await read(ref, ['assay-definition']);
    for (const role of source.payload.oligos ?? []) {
      const oligo = await read(role.oligoRef, ['oligo-spec']);
      await read(oligo.payload.sequenceRef, ['sequence']);
    }
    return source;
  };

  switch (handoff.handoffType) {
    case 'library': await collection(handoff.collectionRef); break;
    case 'alignment': {
      const run = await read(handoff.runRef, ['analysis-run']);
      const artifact = await read(handoff.artifactRef, ['analysis-output-artifact']);
      await collection(handoff.collectionRef);
      await readConservationAlignment(reader, ctx, handoff.artifactRef.id, {producingRunRef: handoff.runRef});
      if (!same(object(run.payload.inputs).queries, handoff.collectionRef) || !matches(artifact.payload.runRef, run)) throw new SequenceError('The alignment handoff does not match its pinned inputs and producing run.');
      break;
    }
    case 'regions':
      await read(handoff.regionSetRef, ['conservation-region-set']);
      await readConservationSet(reader, ctx, handoff.regionSetRef.id);
      break;
    case 'assay': {
      const source = await assay(handoff.assayRef);
      const roles = source.payload.oligos ?? [];
      if (roles.length !== Object.keys(handoff.oligoRefs).length || !roles.every((role: any) => same(role.oligoRef, handoff.oligoRefs[role.role]))) throw new SequenceError('The handoff oligos do not match the exact assay roles.');
      if (handoff.designDecisionRef) {
        const design = await readPrimerDecision(reader, ctx, handoff.designDecisionRef.id);
        if (!same(design.payload.assayRef, handoff.assayRef)) throw new SequenceError('The design decision belongs to another assay revision.');
      }
      for (const ref of handoff.evidenceRefs ?? []) await read(ref, ['evidence','specificity-decision','primer-design-decision','analysis-output-artifact']);
      break;
    }
    case 'specificity': {
      await read(handoff.decisionRef, ['specificity-decision']);
      await read(handoff.scopeRef, ['specificity-scope']);
      await assay(handoff.assayRef);
      const decision = await readSpecificityDecision(reader, ctx, handoff.decisionRef.id);
      if (!same(decision.payload.assayRef, handoff.assayRef) || !same(decision.payload.scopeRef, handoff.scopeRef)) throw new SequenceError('The findings belong to another assay or comparator scope.');
      break;
    }
    case 'material': {
      const oligo = await read(handoff.oligoRef, ['oligo-spec']);
      await read(oligo.payload.sequenceRef, ['sequence']);
      const spec = await read(handoff.materialSpecRef, ['material-spec']);
      if (!matches(oligo.payload.materialSpecRef, spec)) throw new SequenceError('The oligo has no reviewed link to this material specification.');
      if (handoff.instanceRef) {
        const instance = await read(handoff.instanceRef, ['material-instance']);
        if (!matches(instance.payload.material_spec_ref, spec)) throw new SequenceError('The physical instance belongs to another material specification.');
      }
      break;
    }
    case 'run-evidence': {
      const run = await read(handoff.runRef, ['run']);
      const definition = await assay(handoff.assayRef);
      if (!matches(run.payload.assayRef, definition)) throw new SequenceError('The run has no reviewed binding to this assay revision.');
      for (const ref of handoff.materialRefs) await read(ref, ['material-instance','aliquot']);
      for (const ref of handoff.evidenceRefs) await read(ref, ['evidence']);
      break;
    }
  }
  return {handoff, sources: [...sources.values()], evidenceLimits: ['Typed source inspection does not run an engine, establish physical availability or approve assay fitness for use.']};
}
