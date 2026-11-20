import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { AgentClarificationAnswer, AgentResult, EditorContext, JourneyCheckpointRef } from '../ai/types.js';
import { deriveContextCacheKey, type AiSurface } from '../ai/systemPrompt.js';
import { clarificationsFromUnresolvedFacts, factRequestId, foldAnswersIntoShorthand, holdShorthandIntent, parseShorthandForChat, peekHeldShorthandIntent, type HeldShorthandIntent } from '../ai/shorthandChat.js';
import { NOUN_CREATION_RETURN_TYPE } from '../compiler/journey/nounCreateResume.js';
import { loadJourneyDocument, NOUN_CREATION_JOURNEY_ID } from '../compiler/journey/journeyDeclarationDoors.js';
import { restoreCheckpoint } from '../compiler/journey/checkpointRestoreCheck.js';
import { object, token, withRecordLock } from '../revisions/RecordRevisionService.js';
import type { RecordStore } from '../store/types.js';
import type { ContextDelta, PendingIntentCheckpoint } from '../compiler/journey/checkpointContract.js';
import { expandWellTokens } from '../ai/wellRange.js';
import { PendingIntentStore } from './PendingIntentStore.js';

/** Connect the current compiler hold to the existing thread checkpoint. The
 * compiler and record handlers continue to own proposals and domain writes. */
export class CreationJourneyCheckpoint {
  constructor(private readonly rootDir: string, private readonly records: RecordStore) {}

  async run(actor: string, prompt: string, surface: AiSurface, context: EditorContext, compile: (context: EditorContext, answers?: AgentClarificationAnswer[]) => Promise<AgentResult>, answers?: AgentClarificationAnswer[]): Promise<AgentResult> {
    // The compiler's held-intent map is scoped to the conversation. Keep its
    // restore, compile and capture together when two tabs return concurrently.
    return withRecordLock(this.records, `journey:${deriveContextCacheKey(surface, context)}`, async () => {
      const restored = await this.restore(actor, prompt, surface, context);
      let scopedAnswers = answers;
      if (restored.materialReturn || restored.journeyReturn||restored.recordReturn) {
        const binding = restored.materialReturn;
        const returned = binding ?? restored.journeyReturn??restored.recordReturn!;
        const checkpoint = await this.store(actor, returned.checkpoint!).load(returned.checkpoint!.checkpointId);
        const requestIds = checkpoint?.restoration_state.request_ids;
        const acceptedId = restored.recordReturn?.recordId??binding?.preparation?.instanceId ?? binding?.formulation?.specId ?? (binding ? binding.productId??binding.materialId : restored.journeyReturn?.productId);
        if (!Array.isArray(requestIds) || !answers?.some(answer => requestIds.includes(answer.requestId) && answer.ref?.kind === 'record' && answer.ref.id === acceptedId && answer.ref.type === (restored.recordReturn?.recordKind??(binding?.preparation ? 'material-instance' : binding?.formulation ? 'material-spec' : (binding ? binding.productId : restored.journeyReturn?.productId) ? 'vendor-product' : 'material'))))
          throw new Error('The clarification answer does not match the record accepted for this request.');
        // A hydrated chat can carry answers from earlier, completed operations.
        // Only the parked intent's own questions may participate in its fold.
        const held = checkpoint?.restoration_state.held_intent as HeldShorthandIntent | undefined;
        const allowed = new Set([...(requestIds as string[]), ...(held?.clarifications.map(factRequestId) ?? [])]);
        scopedAnswers = answers?.filter(answer => allowed.has(answer.requestId));
      }
      const result = await compile(restored, scopedAnswers);
      await this.capture(actor, prompt, surface, restored, result);
      if ((restored.journeyReturn || restored.materialReturn||restored.recordReturn) && result.success && result.events?.length) {
        await this.acknowledge(actor, restored);
        if(restored.materialReturn&&restored.journeyReturn){const {materialReturn: _material,...labwareContext}=restored;await this.acknowledge(actor,labwareContext);}
      }
      return result;
    });
  }

  private store(actor: string, ref: JourneyCheckpointRef) {
    return new PendingIntentStore({
      rootDir: this.rootDir, userId: actor, endpoint: ref.endpoint, threadId: ref.threadId,
      ...(ref.scope ? { scope: ref.scope } : {}),
      originCheck: checkpoint => restoreCheckpoint(checkpoint, this.records),
    });
  }

  async capture(actor: string, prompt: string, surface: AiSurface, context: EditorContext, result: AgentResult): Promise<void> {
    const thread = context.journeyThread;
    const absent = result.clarificationRequests?.filter(request => (request.kind === 'labware' || request.kind === 'material') && (request.absence || request.journey));
    if (!thread || !absent?.length) return;
    const held = peekHeldShorthandIntent(deriveContextCacheKey(surface, context));
    if (!held) return;
    for(const kind of new Set(absent.map(request=>request.kind))){
    const requests=absent.filter(request=>request.kind===kind);
    const material = kind === 'material';
    const expectedReturnType = material ? NOUN_CREATION_RETURN_TYPE : 'LabwareDefinitionReference';
    const declaration = object(loadJourneyDocument(material ? NOUN_CREATION_JOURNEY_ID : 'journey-labware-definition'));
    const checkpointRef = object(declaration.return_contract).checkpoint_ref;
    if (typeof checkpointRef !== 'string') throw new Error('The creation journey has no declared checkpoint.');
    const ref: JourneyCheckpointRef = {
      checkpointId: `${checkpointRef}:${thread.messageId}`, endpoint: thread.endpoint, threadId: thread.threadId,
      ...(thread.scope ? { scope: thread.scope } : {}),
    };
    const store = this.store(actor, ref);
    const prior = await store.load(ref.checkpointId);
    if (!prior) {
      const recordIds = [context.runId, context.eventGraphId].filter((id): id is string => Boolean(id));
      const revisions = [];
      for (const id of new Set(recordIds)) {
        const record = await this.records.get(id);
        const revision = record && token(record);
        if (!revision) throw new Error(`Cannot park the request without the saved revision of ${id}.`);
        revisions.push({ record_id: id, revision });
      }
      const savedContext = structuredClone(context);
      delete savedContext.journeyReturn;
      delete savedContext.materialReturn;
      const checkpoint: PendingIntentCheckpoint = {
        checkpoint_id: ref.checkpointId, journey_ref: String(declaration.journey_id), revision: String(declaration.revision),
        thread_ref: thread.threadId, request_anchor: { message_id: thread.messageId, verbatim_text: prompt },
        pending_intent: { intent_id: held.doc.intentId, intent_revision: '1' },
        unresolved_slots: [{ name: material ? 'material' : 'labware', semantic_type: expectedReturnType }],
        origin: { surface, route: thread.originRoute, active_tab: surface, record_revisions: revisions },
        restoration_state: { context: savedContext, held_intent: structuredClone(held), request_ids: requests.map(item => item.id) },
        expected_return_type: expectedReturnType, status: 'pending', concurrency_version: 1,
      };
      const saved = await store.save(checkpoint);
      if (!saved.ok) throw new Error(saved.diagnostics.map(diagnostic => diagnostic.message).join(' '));
    }
    const saved = await store.load(ref.checkpointId);
    if (!saved) throw new Error('The creation checkpoint could not be read back.');
    ref.originRecordRevisions = saved.origin.record_revisions;
    for (const request of requests) request.pendingCheckpoint = ref;
    }
  }

  async restore(actor: string, prompt: string, surface: AiSurface, context: EditorContext): Promise<EditorContext> {
    const returned = context.materialReturn ?? context.journeyReturn??context.recordReturn;
    if (!returned) return context;
    if (!returned.checkpoint) throw new Error('Reopen the creation request to recover its saved origin.');
    const thread = context.journeyThread;
    if (!thread || thread.threadId !== returned.checkpoint.threadId || thread.endpoint !== returned.checkpoint.endpoint ||
        (thread.scope ?? '') !== (returned.checkpoint.scope ?? ''))
      throw new Error('Return to the original conversation before previewing this instruction.');
    const checkpoint = await this.store(actor, returned.checkpoint).load(returned.checkpoint.checkpointId);
    if (!checkpoint || !['pending', 'resumable', 'resumed'].includes(checkpoint.status))
      throw new Error('The saved creation request is unavailable or was cancelled.');
    if (checkpoint.request_anchor.verbatim_text !== prompt || checkpoint.origin.surface !== surface)
      throw new Error('This return belongs to a different original instruction or work surface.');
    // A composed return may carry more than one native identity layer. Each
    // bookmark must belong to this same original instruction and thread.
    for(const binding of [context.materialReturn,context.journeyReturn]){
      if(!binding)continue;
      const ref=binding.checkpoint;
      if(!ref||ref.endpoint!==thread.endpoint||ref.threadId!==thread.threadId||(ref.scope??'')!==(thread.scope??''))throw new Error('A composed return belongs to another conversation.');
      const source=await this.store(actor,ref).load(ref.checkpointId);
      if(!source||source.request_anchor.verbatim_text!==prompt||source.origin.surface!==surface||source.pending_intent.intent_id!==checkpoint.pending_intent.intent_id)throw new Error('A composed return belongs to another original instruction.');
      const check=await restoreCheckpoint(source,this.records);if(!check.restorable)throw new Error(check.message);
    }
    const origin = await restoreCheckpoint(checkpoint, this.records);
    if (!origin.restorable) throw new Error(origin.message);
    if(context.recordReturn){const ref=context.recordReturn,record=await this.records.get(ref.recordId);if(!record||object(record.payload).kind!==ref.recordKind||token(record)!==ref.revision)throw new Error('The returned local record changed. Review its saved identity.');}
    if (context.materialReturn) {
      const binding = context.materialReturn;
      const material = await this.records.get(binding.materialId);
      const product = binding.productId ? await this.records.get(binding.productId) : null;
      if (checkpoint.expected_return_type !== NOUN_CREATION_RETURN_TYPE || !material || object(material.payload).kind !== 'material' ||
          token(material) !== binding.materialRevision || Boolean(binding.productId) !== Boolean(binding.productRevision) ||
          (binding.productId && (!product || object(product.payload).kind !== 'vendor-product' ||
            object(object(product.payload).material_ref).id !== material.recordId || token(product) !== binding.productRevision)))
        throw new Error('The returned material or product changed. Review the saved records again.');
      if(binding.formulation){
        const f=binding.formulation,[spec,recipe]=await Promise.all([this.records.get(f.specId),this.records.get(f.recipeId)]);
        if(!spec||!recipe||object(spec.payload).kind!=='material-spec'||object(recipe.payload).kind!=='recipe'||token(spec)!==f.specRevision||token(recipe)!==f.recipeRevision||object(object(spec.payload).material_ref).id!==material.recordId||object(object(recipe.payload).output_material_spec_ref).id!==spec.recordId)throw new Error('The planned formulation or recipe changed. Review the saved records again.');
      }
      if (binding.preparation) {
        const p=binding.preparation;
        const [spec,recipe,instance,derivation]=await Promise.all([p.specId,p.recipeId,p.instanceId,p.derivationId].map(id=>this.records.get(id)));
        if(!spec||!recipe||!instance||!derivation||object(spec.payload).kind!=='material-spec'||object(recipe.payload).kind!=='recipe'||
          object(instance.payload).kind!=='material-instance'||object(derivation.payload).kind!=='material-derivation'||
          token(spec)!==p.specRevision||token(recipe)!==p.recipeRevision||token(instance)!==p.instanceRevision||token(derivation)!==p.derivationRevision||
          object(object(spec.payload).material_ref).id!==material.recordId||object(object(recipe.payload).output_material_spec_ref).id!==spec.recordId||
          object(object(instance.payload).material_spec_ref).id!==spec.recordId||object(object(instance.payload).material_ref).id!==material.recordId||
          object(object(instance.payload).derivation_ref).id!==derivation.recordId||
          !Array.isArray(object(derivation.payload).outputs)||!(object(derivation.payload).outputs as unknown[]).some(output=>object(output).id===instance.recordId))
          throw new Error('The prepared stock, recipe or formulation changed. Review the saved records again.');
      }
    }
    if(context.journeyReturn) {
      const labware = context.journeyReturn;
      const [product, definition] = await Promise.all([
        this.records.get(labware.productId), this.records.get(labware.definitionId),
      ]);
      if (!product || !definition || object(product.payload).kind !== 'vendor-product' ||
          object(definition.payload).kind !== 'labware-definition' ||
          object(object(product.payload).labware_definition_ref).id !== definition.recordId ||
          token(product) !== labware.productRevision || token(definition) !== labware.definitionRevision)
        throw new Error('The returned product or definition changed. Review the saved records again.');
    }
    const held = checkpoint.restoration_state.held_intent as HeldShorthandIntent | undefined;
    const original = held ? parseShorthandForChat(held.yaml) : null;
    if (!held || !original || original.intentId !== checkpoint.pending_intent.intent_id)
      throw new Error('The original compiler intent could not be restored.');
    const restored = checkpoint.restoration_state.context as EditorContext;
    // Revalidate the saved compiler document under the current wire schema.
    // Older normalizers may have omitted a now-declared quantity from `doc`;
    // the verbatim YAML remains the source, including prior folded answers.
    let recovered = { ...structuredClone(held), doc: original };
    if (context.materialReturn?.preparation||context.materialReturn?.formulation) {
      const binding=context.materialReturn,sourceId=binding.preparation?.instanceId??binding.formulation!.specId;
      const instance = await this.records.get(sourceId);
      const recipe=await this.records.get((binding.preparation??binding.formulation)!.recipeId);
      const parameters=object((object(recipe?.payload).steps as unknown[]|undefined)?.[0]);
      const planned=object(parameters.parameters);
      const policy = object(parse(readFileSync(new URL('../../../config/drafting/preparation-return.yaml', import.meta.url), 'utf8')));
      if (typeof object(instance?.payload).name !== 'string' || typeof policy.sourceArgument !== 'string' ||
          !Array.isArray(policy.replacesArguments) || !policy.replacesArguments.every(item => typeof item === 'string'))
        throw new Error('The prepared-stock return contract is unavailable.');
      recovered.acceptedSource = { recordId: sourceId, label: String(object(instance?.payload).name),
        argument: policy.sourceArgument, replacesArguments: policy.replacesArguments as string[] };
      const density=object(object(instance?.payload).concentration??object(object(instance?.payload).formulation).concentration);
      const state=binding.preparation?object(object(instance?.payload).biological_state):planned;
      if(density.basis===object(policy.countedSource).densityBasis){
        if(typeof state.density_origin!=='string'||typeof state.growth_mode!=='string')throw new Error('Review the source density origin and growth mode before seeding.');
        recovered.acceptedSource.counted={density:density as unknown as import('../materials/concentration.js').Concentration,densityOrigin:state.density_origin,growthMode:state.growth_mode};
      }

    }
    const selection = restored.selectedWells;
    // The native selection is already explicit user input. Fold it through
    // the declared wells control when the held single action omitted that
    // slot, rather than asking the model to restate the selected addresses.
    if (selection && !Array.isArray(selection) && selection.wells.length && recovered.doc.actions.length === 1) {
      const action = object(recovered.doc.actions[0]);
      const selectedLabware = restored.labwares.find(item => item.labwareId === selection.labwareId);
      const sameLabware = action.labware === selection.labwareId || (selectedLabware && action.labware === selectedLabware.name);
      const slots = clarificationsFromUnresolvedFacts(recovered.clarifications).filter(request => request.clarifyControl?.kind === 'wells');
      const ordered = [...selection.wells].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const literal = `${ordered[0]}:${ordered[ordered.length - 1]}`;
      const expanded = expandWellTokens([literal]);
      const selected = new Set(selection.wells);
      const exactRectangle = expanded.length === selected.size && expanded.every(well => selected.has(well));
      if (sameLabware && slots.length === 1 && exactRectangle) {
        const folded = foldAnswersIntoShorthand(recovered, [{ requestId: slots[0]!.id, label: literal }]);
        if (folded) recovered = { ...recovered, yaml: folded.yaml, doc: folded.doc,
          answeredSlots: [...(recovered.answeredSlots ?? []), ...folded.answeredSlots] };
      }
    }
    holdShorthandIntent(deriveContextCacheKey(surface, restored), recovered);
    return {...restored,...(context.materialReturn?{materialReturn:context.materialReturn}:{}),...(context.journeyReturn?{journeyReturn:context.journeyReturn}:{}),...(context.recordReturn?{recordReturn:context.recordReturn}:{})};
  }

  async acknowledge(actor: string, context: EditorContext): Promise<void> {
    const returned = context.materialReturn ?? context.journeyReturn??context.recordReturn;
    if (!returned?.checkpoint) return;
    const store = this.store(actor, returned.checkpoint);
    const checkpoint = await store.load(returned.checkpoint.checkpointId);
    if (!checkpoint) throw new Error('The creation checkpoint was removed before preview acknowledgement.');
    const binding = context.materialReturn;
    const labware = context.journeyReturn;
    const recordId = context.recordReturn?.recordId??(binding ? binding.materialId : labware!.definitionId);
    const revision = context.recordReturn?.revision??(binding ? binding.materialRevision : labware!.definitionRevision);
    const productId=binding?.productId??labware?.productId,productRevision=binding?.productRevision??labware?.productRevision;
    const delta: ContextDelta = {
      delta_id: `${checkpoint.checkpoint_id}:${binding?.preparation?.instanceId ?? binding?.formulation?.specId ?? productId ?? recordId}`,
      entries: [{ kind: 'unresolved-slot', canonical_value: `record:${binding?.preparation?.instanceId ?? binding?.formulation?.specId ?? recordId}`, semantic_type: checkpoint.expected_return_type,
        source_records: [{ record_id: recordId, revision }, ...(productId && productRevision ? [{ record_id: productId, revision: productRevision }] : []),
          ...(binding?.formulation?[{record_id:binding.formulation.specId,revision:binding.formulation.specRevision},{record_id:binding.formulation.recipeId,revision:binding.formulation.recipeRevision}]:[]),
          ...(binding?.preparation ? [{record_id:binding.preparation.specId,revision:binding.preparation.specRevision},{record_id:binding.preparation.recipeId,revision:binding.preparation.recipeRevision},{record_id:binding.preparation.instanceId,revision:binding.preparation.instanceRevision},{record_id:binding.preparation.derivationId,revision:binding.preparation.derivationRevision}] : [])],
        source_journey_ref: checkpoint.journey_ref, source_step_id: checkpoint.unresolved_slots[0]!.name, evidence: [],
        epistemic_status: 'user-selected', accepted_by: { actor, at: new Date().toISOString() } }],
    };
    if (checkpoint.status === 'resumed') {
      const prior = checkpoint.context_deltas?.find(item => item.delta_id === delta.delta_id);
      if (!prior || JSON.stringify(prior.entries[0]?.source_records) !== JSON.stringify(delta.entries[0]?.source_records))
        throw new Error('A different completion already owns this creation request.');
      return;
    }
    const result = await store.resume(checkpoint.checkpoint_id, {
      expectedVersion: checkpoint.concurrency_version, receiptId: delta.delta_id, resumedAt: new Date().toISOString(),
      resumedBy: actor, outcome: 'Original instruction restored for preview. Changes await Apply.', delta,
    });
    if (!result.ok) throw new Error(result.diagnostics.map(diagnostic => diagnostic.message).join(' '));
  }
}
