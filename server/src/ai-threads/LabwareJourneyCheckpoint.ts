import type { AgentResult, EditorContext, JourneyCheckpointRef } from '../ai/types.js';
import { deriveContextCacheKey, type AiSurface } from '../ai/systemPrompt.js';
import { holdShorthandIntent, parseShorthandForChat, peekHeldShorthandIntent, type HeldShorthandIntent } from '../ai/shorthandChat.js';
import { loadJourneyDocument } from '../compiler/journey/journeyDeclarationDoors.js';
import { restoreCheckpoint } from '../compiler/journey/checkpointRestoreCheck.js';
import { object, token, withRecordLock } from '../revisions/RecordRevisionService.js';
import type { RecordStore } from '../store/types.js';
import type { ContextDelta, PendingIntentCheckpoint } from '../compiler/journey/checkpointContract.js';
import { PendingIntentStore } from './PendingIntentStore.js';

/** Connect the current compiler hold to the existing thread checkpoint. The
 * compiler and record handlers continue to own proposals and domain writes. */
export class LabwareJourneyCheckpoint {
  constructor(private readonly rootDir: string, private readonly records: RecordStore) {}

  async run(actor: string, prompt: string, surface: AiSurface, context: EditorContext, compile: (context: EditorContext) => Promise<AgentResult>): Promise<AgentResult> {
    // The compiler's held-intent map is scoped to the conversation. Keep its
    // restore, compile and capture together when two tabs return concurrently.
    return withRecordLock(this.records, `journey:${deriveContextCacheKey(surface, context)}`, async () => {
      const restored = await this.restore(actor, prompt, surface, context);
      const result = await compile(restored);
      await this.capture(actor, prompt, surface, restored, result);
      if (restored.journeyReturn && result.success && result.events?.length) await this.acknowledge(actor, restored);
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
    const absent = result.clarificationRequests?.filter(request => request.kind === 'labware' && request.absence);
    if (!thread || !absent?.length) return;
    const held = peekHeldShorthandIntent(deriveContextCacheKey(surface, context));
    if (!held) return;
    const declaration = object(loadJourneyDocument('journey-labware-definition'));
    const checkpointRef = object(declaration.return_contract).checkpoint_ref;
    if (typeof checkpointRef !== 'string') throw new Error('The labware journey has no declared checkpoint.');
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
      const checkpoint: PendingIntentCheckpoint = {
        checkpoint_id: ref.checkpointId, journey_ref: String(declaration.journey_id), revision: String(declaration.revision),
        thread_ref: thread.threadId, request_anchor: { message_id: thread.messageId, verbatim_text: prompt },
        pending_intent: { intent_id: held.doc.intentId, intent_revision: '1' },
        unresolved_slots: [{ name: 'labware', semantic_type: 'LabwareDefinitionReference' }],
        origin: { surface, route: thread.originRoute, active_tab: surface, record_revisions: revisions },
        restoration_state: { context: savedContext, held_intent: structuredClone(held) },
        expected_return_type: 'LabwareDefinitionReference', status: 'pending', concurrency_version: 1,
      };
      const saved = await store.save(checkpoint);
      if (!saved.ok) throw new Error(saved.diagnostics.map(diagnostic => diagnostic.message).join(' '));
    }
    const saved = await store.load(ref.checkpointId);
    if (!saved) throw new Error('The creation checkpoint could not be read back.');
    ref.originRecordRevisions = saved.origin.record_revisions;
    for (const request of absent) request.pendingCheckpoint = ref;
  }

  async restore(actor: string, prompt: string, surface: AiSurface, context: EditorContext): Promise<EditorContext> {
    const returned = context.journeyReturn;
    if (!returned) return context;
    if (!returned.checkpoint) throw new Error('Reopen the creation request to recover its saved origin.');
    const checkpoint = await this.store(actor, returned.checkpoint).load(returned.checkpoint.checkpointId);
    if (!checkpoint || !['pending', 'resumable', 'resumed'].includes(checkpoint.status))
      throw new Error('The saved creation request is unavailable or was cancelled.');
    if (checkpoint.request_anchor.verbatim_text !== prompt || checkpoint.origin.surface !== surface)
      throw new Error('This return belongs to a different original instruction or work surface.');
    const origin = await restoreCheckpoint(checkpoint, this.records);
    if (!origin.restorable) throw new Error(origin.message);
    const [product, definition] = await Promise.all([
      this.records.get(returned.productId), this.records.get(returned.definitionId),
    ]);
    if (!product || !definition || object(product.payload).kind !== 'vendor-product' ||
        object(definition.payload).kind !== 'labware-definition' ||
        object(object(product.payload).labware_definition_ref).id !== definition.recordId ||
        token(product) !== returned.productRevision || token(definition) !== returned.definitionRevision)
      throw new Error('The returned product or definition changed. Review the saved records again.');
    const held = checkpoint.restoration_state.held_intent as HeldShorthandIntent | undefined;
    if (!held || parseShorthandForChat(held.yaml).intentId !== checkpoint.pending_intent.intent_id)
      throw new Error('The original compiler intent could not be restored.');
    const restored = checkpoint.restoration_state.context as EditorContext;
    holdShorthandIntent(deriveContextCacheKey(surface, restored), structuredClone(held));
    return { ...restored, journeyReturn: returned };
  }

  async acknowledge(actor: string, context: EditorContext): Promise<void> {
    const returned = context.journeyReturn;
    if (!returned?.checkpoint) return;
    const store = this.store(actor, returned.checkpoint);
    const checkpoint = await store.load(returned.checkpoint.checkpointId);
    if (!checkpoint) throw new Error('The creation checkpoint was removed before preview acknowledgement.');
    const delta: ContextDelta = {
      delta_id: `${checkpoint.checkpoint_id}:${returned.productId}`,
      entries: [{ kind: 'unresolved-slot', canonical_value: `record:${returned.definitionId}`, semantic_type: 'LabwareDefinitionReference',
        source_records: [{ record_id: returned.definitionId, revision: returned.definitionRevision }, { record_id: returned.productId, revision: returned.productRevision }],
        source_journey_ref: checkpoint.journey_ref, source_step_id: 'complete-definition', evidence: [],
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
      resumedBy: actor, outcome: 'Original instruction restored for preview. Deck placement awaits Apply.', delta,
    });
    if (!result.ok) throw new Error(result.diagnostics.map(diagnostic => diagnostic.message).join(' '));
  }
}
