import type { AgentClarificationAnswer, AgentResult, EditorContext, JourneyCheckpointRef } from '../ai/types.js';
import { deriveContextCacheKey, type AiSurface } from '../ai/systemPrompt.js';
import { clarificationsFromUnresolvedFacts, foldAnswersIntoShorthand, holdShorthandIntent, parseShorthandForChat, peekHeldShorthandIntent, type HeldShorthandIntent } from '../ai/shorthandChat.js';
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

  async run(actor: string, prompt: string, surface: AiSurface, context: EditorContext, compile: (context: EditorContext) => Promise<AgentResult>, answers?: AgentClarificationAnswer[]): Promise<AgentResult> {
    // The compiler's held-intent map is scoped to the conversation. Keep its
    // restore, compile and capture together when two tabs return concurrently.
    return withRecordLock(this.records, `journey:${deriveContextCacheKey(surface, context)}`, async () => {
      const restored = await this.restore(actor, prompt, surface, context);
      if (restored.materialReturn) {
        const binding = restored.materialReturn;
        const checkpoint = await this.store(actor, binding.checkpoint).load(binding.checkpoint.checkpointId);
        const requestIds = checkpoint?.restoration_state.request_ids;
        const acceptedId = binding.productId ?? binding.materialId;
        if (!Array.isArray(requestIds) || !answers?.some(answer => requestIds.includes(answer.requestId) && answer.ref?.kind === 'record' && answer.ref.id === acceptedId && answer.ref.type === (binding.productId ? 'vendor-product' : 'material')))
          throw new Error('The clarification answer does not match the material accepted for this request.');
      }
      const result = await compile(restored);
      await this.capture(actor, prompt, surface, restored, result);
      if ((restored.journeyReturn || restored.materialReturn) && result.success && result.events?.length) await this.acknowledge(actor, restored);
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
    const absent = result.clarificationRequests?.filter(request => (request.kind === 'labware' || request.kind === 'material') && request.absence);
    if (!thread || !absent?.length) return;
    const held = peekHeldShorthandIntent(deriveContextCacheKey(surface, context));
    if (!held) return;
    const material = absent[0]!.kind === 'material';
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
        restoration_state: { context: savedContext, held_intent: structuredClone(held), request_ids: absent.filter(item => item.kind === absent[0]!.kind).map(item => item.id) },
        expected_return_type: expectedReturnType, status: 'pending', concurrency_version: 1,
      };
      const saved = await store.save(checkpoint);
      if (!saved.ok) throw new Error(saved.diagnostics.map(diagnostic => diagnostic.message).join(' '));
    }
    const saved = await store.load(ref.checkpointId);
    if (!saved) throw new Error('The creation checkpoint could not be read back.');
    ref.originRecordRevisions = saved.origin.record_revisions;
    for (const request of absent.filter(item => item.kind === absent[0]!.kind)) request.pendingCheckpoint = ref;
  }

  async restore(actor: string, prompt: string, surface: AiSurface, context: EditorContext): Promise<EditorContext> {
    const returned = context.materialReturn ?? context.journeyReturn;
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
    const origin = await restoreCheckpoint(checkpoint, this.records);
    if (!origin.restorable) throw new Error(origin.message);
    if (context.materialReturn) {
      const binding = context.materialReturn;
      const material = await this.records.get(binding.materialId);
      const product = binding.productId ? await this.records.get(binding.productId) : null;
      if (checkpoint.expected_return_type !== NOUN_CREATION_RETURN_TYPE || !material || object(material.payload).kind !== 'material' ||
          token(material) !== binding.materialRevision || Boolean(binding.productId) !== Boolean(binding.productRevision) ||
          (binding.productId && (!product || object(product.payload).kind !== 'vendor-product' ||
            object(object(product.payload).material_ref).id !== material.recordId || token(product) !== binding.productRevision)))
        throw new Error('The returned material or product changed. Review the saved records again.');
    } else {
      const labware = context.journeyReturn!;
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
    if (!held || parseShorthandForChat(held.yaml).intentId !== checkpoint.pending_intent.intent_id)
      throw new Error('The original compiler intent could not be restored.');
    const restored = checkpoint.restoration_state.context as EditorContext;
    let recovered = structuredClone(held);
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
    return context.materialReturn ? { ...restored, materialReturn: context.materialReturn } : { ...restored, journeyReturn: context.journeyReturn! };
  }

  async acknowledge(actor: string, context: EditorContext): Promise<void> {
    const returned = context.materialReturn ?? context.journeyReturn;
    if (!returned?.checkpoint) return;
    const store = this.store(actor, returned.checkpoint);
    const checkpoint = await store.load(returned.checkpoint.checkpointId);
    if (!checkpoint) throw new Error('The creation checkpoint was removed before preview acknowledgement.');
    const binding = context.materialReturn;
    const labware = context.journeyReturn;
    const recordId = binding ? binding.materialId : labware!.definitionId;
    const revision = binding ? binding.materialRevision : labware!.definitionRevision;
    const delta: ContextDelta = {
      delta_id: `${checkpoint.checkpoint_id}:${returned.productId ?? recordId}`,
      entries: [{ kind: 'unresolved-slot', canonical_value: `record:${recordId}`, semantic_type: checkpoint.expected_return_type,
        source_records: [{ record_id: recordId, revision }, ...(returned.productId && returned.productRevision ? [{ record_id: returned.productId, revision: returned.productRevision }] : [])],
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
