import { canInspectPrompts, withInferenceDiagnostics } from '../../ai/inferenceDiagnostics.js';
import { createConnection, type Socket } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
/**
 * REST handlers for the AI agent endpoints.
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import type {
  AgentOrchestrator,
  EditorContext,
  AgentEvent,
  ConversationHistoryMessage,
  FileAttachment,
  AgentClarificationAnswer,
  AgentProtocolExtractedEvent,
} from '../../ai/types.js';
import { extractVendorProtocolCandidateFromInput } from '../../ingestion/vendor-protocol/VendorProtocolCandidateService.js';
import type { ProtocolCandidate } from '../../ingestion/vendor-protocol/types.js';
import { type UploadedFile } from '../../ai/FileContentExtractor.js';
import { deriveContextCacheKey } from '../../ai/systemPrompt.js';
import { clearHeldShorthandIntent, clearAcceptedShorthandBindings } from '../../ai/shorthandChat.js';
import type { PromptWarmupManager } from '../../ai/warm/PromptWarmupManager.js';
import type { CreationJourneyCheckpoint } from '../../ai-threads/CreationJourneyCheckpoint.js';
import type {NativeReadTools} from '../../ai/NativeReadTools.js';

export interface DraftEventsBody {
  prompt: string;
  context: EditorContext;
  history?: ConversationHistoryMessage[];
  attachments?: FileAttachment[];
  clarificationAnswers?: AgentClarificationAnswer[];
  /**
   * When true, only the deterministic pipeline runs (no LLM call).
   * Used by the event-editor dock's Precompile mode and required when AI is
   * not configured.
   */
  deterministicOnly?: boolean;
  /** Per-request thinking-mode override for OpenAI-compatible reasoning models. */
  enableThinking?: boolean;
  /**
   * L2-INTENTID-REDRAFT-1 (leg B): the surface the event-editor chat ran on.
   * The live event-editor pane posts to THIS legacy endpoint and (post-fix)
   * carries its surface so the orchestrator's shorthand arm engages: without
   * it the fallback `surface ?? 'default'` (AgentOrchestrator.ts:1288) made
   * `surfaceDraftsShorthand('default')` false (the DATA list is
   * [run-workspace, event-editor]) and the ENTIRE answer-fold / identity-carry
   * arm was silently dead. Absent => byte-identical legacy behavior ('default').
   * Optional + conditional-spread pass-through (exactOptionalPropertyTypes).
   */
  surface?: AiSurface;
}

export type AiSurface =
  | 'event-editor'
  | 'run-workspace'
  | 'materials'
  | 'formulations'
  | 'ingestion'
  | 'sequences'
  | 'literature'
  | 'protocol-ide';

export interface AssistBody {
  prompt: string;
  surface: AiSurface;
  context: Record<string, unknown>;
  history?: ConversationHistoryMessage[];
  clarificationAnswers?: AgentClarificationAnswer[];
  enableThinking?: boolean;
  /** Protocol-planning step context → rendered so the AI adapts/ghosts ONE step. */
  protocolStepContext?: {
    stepId: string;
    stepLabel: string;
    highlightedSection: string;
    selectedText?: string;
  };
  /**
   * PB-CH-4 — the structured working focus (the step ChatContextHeader shows).
   * Rides the request TOP-LEVEL (like protocolStepContext) and renders as the
   * WORKING FOCUS prompt block only when present. NOT folded into `context`
   * (per-turn churn would break the KV warm prefix).
   */
  workingFocus?: {
    protocolId: string;
    stepId: string;
    label: string;
    ordinal?: number;
  };
}

/**
 * Body for POST /ai/context/warm — the event editor's client-assembled
 * context, sent on Accept and after debounced graph edits so the server can
 * pre-warm the (system prompt + graph) prefix on the idle GPU while the user
 * types their next prompt.
 */
export interface WarmContextBody {
  context: EditorContext;
  history?: ConversationHistoryMessage[];
  /**
   * The surface the NEXT real request will send (e.g. 'workspace.deck').
   * The warm must render through the same prompt builder as that request —
   * a warm rendered for the wrong surface produces a prefix that never
   * matches and the KV cache misses silently.
   */
  surface?: AiSurface;
}

/**
 * SH-QC-1-OQ1 — body for POST /ai/shorthand/cancel. It carries the SAME
 * conversation identity the held shorthand intent is keyed by: the surface +
 * context the assist request sent. The handler re-derives the key with the
 * orchestrator's own `deriveContextCacheKey` — there is no second key scheme
 * and no client-supplied raw key.
 */
export interface ShorthandCancelBody {
  context: Record<string, unknown>;
  /** The surface the held conversation ran on (same value the assist sent). */
  surface?: AiSurface;
}

export interface AIHandlers {
  draftEvents(
    request: FastifyRequest<{ Body: DraftEventsBody }>,
    reply: FastifyReply,
  ): Promise<unknown>;
  draftEventsStream(
    request: FastifyRequest<{ Body: DraftEventsBody }>,
    reply: FastifyReply,
  ): Promise<void>;
  assistStream(
    request: FastifyRequest<{ Body: AssistBody }>,
    reply: FastifyReply,
  ): Promise<void>;
  warmContext(
    request: FastifyRequest<{ Body: WarmContextBody }>,
    reply: FastifyReply,
  ): Promise<unknown>;
  warmContextStatus(
    request: FastifyRequest<{ Querystring: { key?: string } }>,
    reply: FastifyReply,
  ): Promise<unknown>;
  /**
   * SH-QC-1-OQ1. Optional on the interface (exactOptionalPropertyTypes:
   * absent OR value, never undefined) because the server.ts facade object
   * implements AIHandlers and is outside this item's owned files — a
   * REQUIRED member would add a new typecheck error there. Both SHIPPED
   * factories (createAIHandlers, createDeterministicOnlyAIHandlers) always
   * provide it, and routes.ts registers the route only when present, so a
   * handler-less facade simply has no cancel route (never a bind of
   * undefined).
   */
  shorthandCancel?(
    request: FastifyRequest<{ Body: ShorthandCancelBody }>,
    reply: FastifyReply,
  ): Promise<unknown>;
}

/**
 * Map a ProtocolCandidate (from VendorProtocolCandidateService) to the
 * AgentProtocolExtractedEvent shape expected by the SSE stream consumer.
 */
function buildProtocolExtractedEvent(
  candidate: ProtocolCandidate,
  sha256: string,
): AgentProtocolExtractedEvent {
  return {
    type: 'protocol_extracted' as const,
    candidate: {
      title: candidate.title,
      ...(candidate.scope ? { scope: candidate.scope } : {}),
      materials: candidate.materials.map((m) => {
        const entry: { label: string; role?: string; confidence?: number } = { label: m.label };
        if (m.role) entry.role = m.role;
        if (m.confidence != null) entry.confidence = m.confidence;
        return entry;
      }),
      labware: candidate.labware.map((l) => {
        const entry: { label: string; role?: string } = { label: l.label };
        if (l.role) entry.role = l.role;
        return entry;
      }),
      equipment: candidate.equipment.map((e) => ({
        label: e.label,
      })),
      steps: candidate.steps.map((s) => ({
        ...(s.stepNumber ? { stepNumber: s.stepNumber } : {}),
        text: s.sourceText,
        ...(s.materials.length ? { materials: s.materials } : {}),
        ...(s.labware.length ? { labware: s.labware } : {}),
        ...(s.equipment.length ? { equipment: s.equipment } : {}),
        ...(s.notes.length ? { notes: s.notes } : {}),
        ...(s.confidence ? { confidence: s.confidence } : {}),
      })),
      diagnostics: candidate.diagnostics.map((d) => ({
        code: d.code,
        severity: d.severity,
        message: d.message,
      })),
    },
    sourcePdf: {
      ...(candidate.source.title ? { title: candidate.source.title } : {}),
      ...(candidate.source.vendor ? { vendor: candidate.source.vendor } : {}),
      sha256,
    },
  };
}

/**
 * SH-QC-1-OQ1 — POST /ai/shorthand/cancel handler. EXPORTED module-level and
 * SHARED by both handler families AND by routes.ts: `heldIntents` is
 * module-level in shorthandChat.ts, so the clear is correct whether or not a
 * model is configured, and the route must exist even when server.ts wires the
 * delegating AIHandlers facade (which implements the optional member by
 * absence — the facade file is outside this item's ownership).
 *
 * The conversation key is RE-DERIVED with the orchestrator's own
 * `deriveContextCacheKey` (systemPrompt.ts — the single derivation the
 * take/fold sites use at AgentOrchestrator.ts:1267/:1751), from the same
 * surface + context identity the assist request sent, built through
 * assistStream's editorContext defaults (the warmContext mirror precedent).
 * No second key scheme, no raw-key passthrough.
 *
 * Idempotent: an already-clear conversation answers 200 {cleared:false}.
 * Scope: clears ONLY this conversation's hold AND its accepted bindings —
 * never a broadcast clear. REVISE-GHOST-1 fix 1 (advc cycle-1 D2): the Cancel
 * leg clears BOTH per-conversation stores a shorthand proposal keeps —
 * heldIntents (SH-QC-1-OQ1) and acceptedBindings (the OQ-1 reuse hint) — so a
 * CANCELLED proposal's answered bindings die with it and can never leak into
 * the next proposal. Touches nothing else: no stream abort, no state beyond
 * those two maps (the smallest honest fix). Auth: none beyond what the sibling
 * /ai/* registrations already require (they carry no route-level hook) —
 * matched exactly, no new policy.
 */
export async function shorthandCancel(
  request: FastifyRequest<{ Body: ShorthandCancelBody }>,
  reply: FastifyReply,
): Promise<unknown> {
  const { context, surface } = request.body ?? {};
  if (!context || typeof context !== 'object') {
    reply.status(400);
    return { error: 'INVALID_REQUEST', message: 'context is required' };
  }
  // Mirror assistStream's editorContext defaults byte-for-byte: the held key
  // was derived from the context the orchestrator received, so the cancel
  // must derive from the same shape or it clears the wrong (or no) entry.
  const editorContext: EditorContext = {
    labwares: [],
    eventSummary: '',
    vocabPackId: 'general',
    availableVerbs: [],
    ...context,
  };
  const key = deriveContextCacheKey(surface, editorContext);
  // REVISE-GHOST-1 fix 1 (advc cycle-1 D2): the Cancel leg clears BOTH stores
  // the shorthand proposal keeps for this conversation — the held intent
  // (SH-QC-1-OQ1) and the accepted {label,ref} bindings (the OQ-1 reuse hint).
  // `cleared` is honest about either: true when ANYTHING was cleared.
  const clearedHold = clearHeldShorthandIntent(key);
  const clearedBindings = clearAcceptedShorthandBindings(key);
  return { cleared: clearedHold || clearedBindings };
}

// Only clients that discard these frames before recording the conversation
// advertise support. Bypass durable task events for this connection-only feed.
function liveModelSink(request: FastifyRequest, reply: FastifyReply, actor: string) {
  if (request.headers['x-cl-live-model'] !== '1') return {};
  const runtime = process.env.XDG_RUNTIME_DIR || '/run/user/' + process.getuid?.();
  const path = join(runtime, 'cl-qwen-output-' + actor + '.sock');
  let monitor: Socket | undefined;
  let checked = false;
  const inspect = request.headers['x-cl-prompt-inspection'] === '1' &&
    canInspectPrompts(actor)
  return {
    ...(inspect ? {onPromptInspection(frame: import('../../ai/promptInspection.js').PromptFrame) {
      if (!reply.raw.destroyed && !reply.raw.writableEnded)
        reply.raw.write('data: '+JSON.stringify({type:'prompt_inspection',frame})+'\n\n')
    }} : {}),
    onLocalModelOutput(text: string) {
    if (!checked && !reply.raw.destroyed && !reply.raw.writableEnded) {
      checked = true;
      if (/^[\w-]+$/.test(actor) && existsSync(path)) {
        monitor = createConnection(path);
        monitor.on('error', () => monitor?.destroy());
        reply.raw.once('close', () => monitor?.end());
      }
    }
    if (monitor && !monitor.destroyed && !monitor.writableEnded) monitor.write(text);
    if (!reply.raw.destroyed && !reply.raw.writableEnded) {
      reply.raw.write(`data: ${JSON.stringify({ type: 'thinking', text })}\n\n`);
    }
  } };
}

/**
 * Create AI handlers backed by the given orchestrator.
 *
 * PB-CH-8: the optional `resolveLedgerActor` seam supplies the RESOLVED request
 * user (production passes `ctx.localIdentityService.resolveRequestUser`) so a
 * `query_workstate_history` turn runs against a resolved identity. Omitted or
 * unresolved ⇒ the ledger REFUSES the read (OQ1 ruling: never a raw-header
 * fallback for ledger reads).
 */
export function createAIHandlers(
  orchestrator: AgentOrchestrator,
  getWarmup?: () => PromptWarmupManager | undefined,
  resolveLedgerActor?: (request: FastifyRequest) => Promise<string | null>,
  journeyCheckpoints?: CreationJourneyCheckpoint,
  chatTasks?: import('../../agent-runtime/ChatTaskService.js').ChatTaskService,
): AIHandlers {
  return {
    async draftEvents(
      request: FastifyRequest<{ Body: DraftEventsBody }>,
      reply: FastifyReply,
    ) {
      const { prompt, context, history, attachments, deterministicOnly, enableThinking, clarificationAnswers } = request.body;

      if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
        reply.status(400);
        return { error: 'INVALID_REQUEST', message: 'prompt is required' };
      }

      try {
        const result = await orchestrator.run({
          prompt,
          context,
          ...(history ? { history } : {}),
          ...(attachments ? { attachments } : {}),
          ...(clarificationAnswers ? { clarificationAnswers } : {}),
          ...(deterministicOnly !== undefined ? { deterministicOnly } : {}),
          ...(!deterministicOnly ? { forceDraftTool: true } : {}),
          ...(enableThinking !== undefined ? { enableThinking } : {}),
        });
        return result;
      } catch (err) {
        request.log.error(err, 'Agent orchestrator failed');
        reply.status(500);
        return {
          error: 'AGENT_ERROR',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async draftEventsStream(
      request: FastifyRequest<{ Body: DraftEventsBody }>,
      reply: FastifyReply,
    ) {
      const origin = typeof request.headers.origin === 'string' ? request.headers.origin : '*';
      const contentType = request.headers['content-type'] ?? '';

      let prompt: string;
      let context: EditorContext;
      let history: ConversationHistoryMessage[] | undefined;
      let attachments: FileAttachment[] | undefined;
      let deterministicOnly: boolean | undefined;
      let enableThinking: boolean | undefined;
      let clarificationAnswers: AgentClarificationAnswer[] | undefined;
      // L2-INTENTID-REDRAFT-1 (leg B): the event-editor surface, read from the
      // body when present and passed to the orchestrator when present — the
      // legacy endpoint predates the field, so it is OPTIONAL and rides
      // conditional spread (absent, never undefined). Mirrors the assistStream
      // parse idiom (fields['surface'] / body.surface).
      let surface: AiSurface | undefined;

      if (contentType.includes('multipart/form-data')) {
        // Parse multipart form-data so the event-editor surface can send
        // file uploads the same way other surfaces do.
        const parts = request.parts();
        const fields: Record<string, string> = {};
        const files: UploadedFile[] = [];
        for await (const part of parts) {
          if (part.type === 'field') {
            fields[part.fieldname] = part.value as string;
          } else if (part.type === 'file') {
            const chunks: Buffer[] = [];
            for await (const chunk of part.file) chunks.push(chunk);
            files.push({
              originalName: part.filename ?? 'unknown',
              mimeType: part.mimetype ?? 'application/octet-stream',
              sizeBytes: Buffer.concat(chunks).length,
              buffer: Buffer.concat(chunks),
            });
          }
        }
        prompt = fields['prompt'] ?? '';
        context = fields['context'] ? JSON.parse(fields['context']) as EditorContext : ({} as EditorContext);
        history = fields['history'] ? JSON.parse(fields['history']) as ConversationHistoryMessage[] : undefined;
        attachments = files.length > 0
          ? files.map((f) => ({ name: f.originalName, mime_type: f.mimeType, content: f.buffer }))
          : undefined;
        deterministicOnly = fields['deterministicOnly'] === 'true' ? true : undefined;
        enableThinking = fields['enableThinking'] === 'true' ? true : fields['enableThinking'] === 'false' ? false : undefined;
        clarificationAnswers = fields['clarificationAnswers'] ? JSON.parse(fields['clarificationAnswers']) as AgentClarificationAnswer[] : undefined;
        surface = fields['surface'] ? (fields['surface'] as AiSurface) : undefined;
      } else {
        const body = request.body;
        prompt = body.prompt;
        context = body.context;
        history = body.history;
        attachments = body.attachments;
        deterministicOnly = body.deterministicOnly;
        enableThinking = body.enableThinking;
        clarificationAnswers = body.clarificationAnswers;
        surface = body.surface;
      }

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': origin,
        'Vary': 'Origin',
      });

      const sendEvent = (event: AgentEvent) => {
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      sendEvent({ type: 'status', message: 'Received — preparing agent…' });

      try {
        const actor = resolveLedgerActor ? await resolveLedgerActor(request).catch(() => null) : null;
        if(chatTasks&&context.journeyThread&&!actor)throw new Error('Select or sign in as a lab user before starting a conversation task.');
        let forwardEvent=sendEvent,discussionInstruction:string|undefined,nativeReadTool:NativeReadTools['execute']|undefined;
        // Share the opt-in monitor socket across all objectives in this request.
        const liveSink = actor && context.journeyThread ? liveModelSink(request, reply, actor) : {};
        const compile = (restoredContext: EditorContext, resumeAnswers = clarificationAnswers) => orchestrator.run({
          prompt,
          context: {...restoredContext,...(discussionInstruction?{agentDiscussionInstruction:discussionInstruction}:{})},
          ...(nativeReadTool?{nativeReadTool}:{}),
          ...(history ? { history } : {}),
          ...(attachments ? { attachments } : {}),
          ...(resumeAnswers ? { clarificationAnswers: resumeAnswers } : {}),
          ...(deterministicOnly !== undefined ? { deterministicOnly } : {}),
          ...(!deterministicOnly&&!discussionInstruction ? { forceDraftTool: true } : {}),
          ...(enableThinking !== undefined ? { enableThinking } : {}),
          // L2-INTENTID-REDRAFT-1 (leg B): the event-editor surface, conditional
          // spread — absent (not undefined) when the body carried none, so a
          // legacy body's run() args are byte-identical to before.
          ...(surface ? { surface } : {}),
          ...(actor ? { ledgerActor: actor } : {}),
          ...liveSink,
          ...(typeof request.headers['x-cl-thinking-level'] === 'string'
            ? { chatThinkingLevel: request.headers['x-cl-thinking-level'] } : {}),
          onEvent: event=>forwardEvent(event),
        });
        const execute = async (forward=sendEvent,discussion?:string,effectiveContext=context,readTool?:NativeReadTools['execute']) => {forwardEvent=forward;discussionInstruction=discussion;nativeReadTool=readTool;return actor && journeyCheckpoints&&!discussion
          ? await journeyCheckpoints.run(actor, prompt, surface ?? 'event-editor', effectiveContext, compile, clarificationAnswers)
          : await compile(effectiveContext)};
        const result = await withInferenceDiagnostics(liveSink, 'Turn ' + (context.journeyThread?.messageId ?? ''), () =>
          actor && chatTasks ? chatTasks.run(actor,prompt,surface??'event-editor',context,execute,sendEvent,clarificationAnswers) : execute());

        sendEvent({ type: 'done', result });
      } catch (err) {
        // L2-CHAT-1 gatefix1 D2: the streamed error event is the ONLY visible
        // trace of this failure otherwise — the SSE 200-then-error-event
        // contract is deliberate, so a failed draft turn never 5xx's. Land the
        // error in backend.log so status monitoring can see it.
        request.log.error(err, `draft-events/stream failed (prompt=${prompt.slice(0, 120)})`);
        sendEvent({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        reply.raw.end();
      }
    },

    async assistStream(
      request: FastifyRequest<{ Body: AssistBody }>,
      reply: FastifyReply,
    ) {
      const origin = typeof request.headers.origin === 'string' ? request.headers.origin : '*';
      const contentType = request.headers['content-type'] ?? '';

      let prompt: string;
      let surface: string;
      let context: Record<string, unknown>;
      let history: ConversationHistoryMessage[] | undefined;
      let enableThinking: boolean | undefined;
      let clarificationAnswers: AgentClarificationAnswer[] | undefined;
      let protocolStepContext: NonNullable<AssistBody['protocolStepContext']> | undefined;
      let workingFocus: NonNullable<AssistBody['workingFocus']> | undefined;
      let fileAttachments: FileAttachment[] = [];
      let uploadedFiles: UploadedFile[] = [];

      if (contentType.includes('multipart/form-data')) {
        // Parse multipart form data
        const parts = request.parts();
        const fields: Record<string, string> = {};

        for await (const part of parts) {
          if (part.type === 'field') {
            fields[part.fieldname] = part.value as string;
          } else if (part.type === 'file') {
            const chunks: Buffer[] = [];
            for await (const chunk of part.file) {
              chunks.push(chunk);
            }
            const buffer = Buffer.concat(chunks);
            uploadedFiles.push({
              originalName: part.filename ?? 'unknown',
              mimeType: part.mimetype ?? 'application/octet-stream',
              sizeBytes: buffer.length,
              buffer,
            });
          }
        }

        prompt = fields['prompt'] ?? '';
        surface = fields['surface'] ?? '';
        context = fields['context'] ? JSON.parse(fields['context']) : {};
        history = fields['history'] ? JSON.parse(fields['history']) : undefined;
        enableThinking = fields['enableThinking'] === 'true' ? true : undefined;
        clarificationAnswers = fields['clarificationAnswers'] ? JSON.parse(fields['clarificationAnswers']) as AgentClarificationAnswer[] : undefined;
        protocolStepContext = fields['protocolStepContext'] ? JSON.parse(fields['protocolStepContext']) as NonNullable<AssistBody['protocolStepContext']> : undefined;
        workingFocus = fields['workingFocus'] ? JSON.parse(fields['workingFocus']) as NonNullable<AssistBody['workingFocus']> : undefined;

        // Convert to FileAttachment[] for the pipeline (do NOT extract content for inlining)
        fileAttachments = uploadedFiles.map((f) => ({
          name: f.originalName,
          mime_type: f.mimeType,
          content: f.buffer,
        }));
      } else {
        // Standard JSON body
        const body = request.body;
        prompt = body.prompt;
        surface = body.surface;
        context = body.context;
        history = body.history;
        enableThinking = body.enableThinking;
        clarificationAnswers = body.clarificationAnswers;
        protocolStepContext = body.protocolStepContext;
        workingFocus = body.workingFocus;
      }

      if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
        reply.status(400);
        reply.send({ error: 'INVALID_REQUEST', message: 'prompt is required' });
        return;
      }

      if (!surface || typeof surface !== 'string') {
        reply.status(400);
        reply.send({ error: 'INVALID_REQUEST', message: 'surface is required' });
        return;
      }

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': origin,
        'Vary': 'Origin',
      });

      const sendEvent = (event: AgentEvent) => {
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      // ----------------------------------------------------------------
      // Auto-extract protocol candidates from PDF attachments before
      // the orchestrator runs, so the candidate is ready to stream.
      // ----------------------------------------------------------------
      async function extractProtocolFromPdfs(): Promise<void> {
        const pdfFiles = uploadedFiles.filter(
          (f) => f.mimeType === 'application/pdf' || f.originalName.toLowerCase().endsWith('.pdf'),
        );
        if (pdfFiles.length === 0) return;

        for (const pf of pdfFiles) {
          try {
            sendEvent({ type: 'status', message: `Extracting protocol from "${pf.originalName}"...` });
            const result = await extractVendorProtocolCandidateFromInput({
              workspaceRoot: '',
              contentBase64: pf.buffer.toString('base64'),
              fileName: pf.originalName,
              persist: false,
            });
            const c = result.candidate;

            const event: AgentProtocolExtractedEvent = buildProtocolExtractedEvent(c, result.source.sha256);
            sendEvent(event);
          } catch (extractionErr) {
            request.log.warn(extractionErr, `Protocol extraction failed for ${pf.originalName}`);
            sendEvent({ type: 'status', message: `Protocol extraction from "${pf.originalName}" failed.` });
          }
        }
      }

      // Build an EditorContext-compatible object from the surface context.
      const editorContext: EditorContext = {
        labwares: [],
        eventSummary: '',
        vocabPackId: 'general',
        availableVerbs: [],
        ...context,
        ...(protocolStepContext ? { protocolStepContext } : {}),
        // PB-CH-4: focus rides the top-level and renders as the WORKING FOCUS
        // block; conditional spread — never `{workingFocus: undefined}`
        // (exactOptionalPropertyTypes, server tsconfig:13).
        ...(workingFocus ? { workingFocus } : {}),
      };

      // NOTE: File attachments are passed directly to orchestrator.run(),
      // NOT inlined into the LLM messages. The extract_entities pass
      // is the sole consumer of attachment content.

      try {
        sendEvent({ type: 'status', message: `Processing ${surface} request...` });

        // PB-CH-8 (OQ1 ruling): resolve the ledger actor BEFORE the turn runs.
        // A resolved user rides into the orchestrator; an unresolved one is
        // null — the ledger refuses, never falls back to the header 'default'.
        const ledgerActor = resolveLedgerActor
          ? await resolveLedgerActor(request).catch(() => null)
          : null;
        if(chatTasks&&editorContext.journeyThread&&!ledgerActor)throw new Error('Select or sign in as a lab user before starting a conversation task.');

        if ((editorContext.journeyReturn || editorContext.materialReturn) && (!ledgerActor || !journeyCheckpoints))
          throw new Error('The creation return requires a resolved user and checkpoint storage.');
        let forwardEvent=sendEvent,discussionInstruction:string|undefined,nativeReadTool:NativeReadTools['execute']|undefined;
        const liveSink = ledgerActor && editorContext.journeyThread ? liveModelSink(request, reply, ledgerActor) : {};
        const compile = (restoredContext: EditorContext, resumeAnswers = clarificationAnswers) => orchestrator.run({
          prompt,
          context: {...restoredContext,...(discussionInstruction?{agentDiscussionInstruction:discussionInstruction}:{})},
          ...(nativeReadTool?{nativeReadTool}:{}),
          surface: surface as AiSurface,
          ...(history ? { history } : {}),
          ...(fileAttachments.length > 0 ? { attachments: fileAttachments } : {}),
          ...(resumeAnswers ? { clarificationAnswers: resumeAnswers } : {}),
          ...(enableThinking !== undefined ? { enableThinking } : {}),
          ...(ledgerActor !== null ? { ledgerActor } : {}),
          ...liveSink,
          ...(typeof request.headers['x-cl-thinking-level'] === 'string'
            ? { chatThinkingLevel: request.headers['x-cl-thinking-level'] } : {}),
          onEvent: event=>forwardEvent(event),
        });

        const execute = async (forward=sendEvent,discussion?:string,effectiveContext=editorContext,readTool?:NativeReadTools['execute']) => {
          forwardEvent=forward;discussionInstruction=discussion;nativeReadTool=readTool;
          if(!discussion)await extractProtocolFromPdfs();
          return ledgerActor && journeyCheckpoints&&!discussion
            ? await journeyCheckpoints.run(ledgerActor, prompt, surface as AiSurface, effectiveContext, compile, clarificationAnswers)
            : await compile(effectiveContext);
        };
        const result = await withInferenceDiagnostics(liveSink, 'Turn ' + (editorContext.journeyThread?.messageId ?? ''), () =>
          ledgerActor && chatTasks ? chatTasks.run(ledgerActor,prompt,surface as AiSurface,editorContext,execute,sendEvent,clarificationAnswers) : execute());

        sendEvent({ type: 'done', result });
      } catch (err) {
        sendEvent({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        reply.raw.end();
      }
    },

    async warmContext(
      request: FastifyRequest<{ Body: WarmContextBody }>,
      reply: FastifyReply,
    ) {
      const { context, history, surface } = request.body ?? {};
      if(history?.length || context?.journeyThread){
        return reply.code(202).send({accepted:false,reason:'Chat warming requires a committed conversation revision.'});
      }
      if (!context || typeof context !== 'object') {
        reply.status(400);
        return { error: 'INVALID_REQUEST', message: 'context is required' };
      }

      const warmup = getWarmup?.();
      const buildPrefixRequest = orchestrator.buildPrefixRequest?.bind(orchestrator);
      if (!warmup || !buildPrefixRequest) {
        reply.status(202);
        return { accepted: false, reason: 'warming disabled' };
      }

      // Mirror assistStream byte-for-byte: same context defaults, same
      // surface-aware prompt builder, run()'s own forceDraftTool default,
      // and the same derived cache_key — so the real request routes to the
      // slot this warm fills. Any drift here is a silent KV-cache miss.
      const editorContext: EditorContext = {
        ...context,
        labwares: context.labwares ?? [],
        eventSummary: context.eventSummary ?? '',
        vocabPackId: context.vocabPackId ?? 'general',
        availableVerbs: context.availableVerbs ?? [],
      };
      const key = deriveContextCacheKey(surface, editorContext);
      warmup.requestWarm({
        key,
        buildPrefix: () =>
          buildPrefixRequest({
            context: editorContext,
            ...(surface ? { surface } : {}),
            ...(history ? { history } : {}),
          }),
      });
      reply.status(202);
      // Key + current status let the client show a prefill indicator and
      // poll /ai/context/warm/status while the warm runs.
      return { accepted: true, key, status: warmup.status(key) };
    },

    async warmContextStatus(
      request: FastifyRequest<{ Querystring: { key?: string } }>,
      reply: FastifyReply,
    ) {
      const key = request.query?.key;
      if (!key) {
        reply.status(400);
        return { error: 'INVALID_REQUEST', message: 'key is required' };
      }
      const warmup = getWarmup?.();
      if (!warmup) return { key, status: { state: 'disabled' } };
      return { key, status: warmup.status(key) };
    },

    shorthandCancel,
  };
}

/**
 * Build a draft-events handler that only runs the deterministic portion of the
 * chatbot-compile pipeline (no LLM). Used when AI is not configured so the
 * event-editor's Precompile mode still works.
 *
 * The returned handlers reject any request without `deterministicOnly: true`
 * via the supplied `unavailableMessage` (the AI-unavailable 503).
 */
export function createDeterministicOnlyAIHandlers(deps: {
  runDeterministic: (args: {
    prompt: string;
    context: EditorContext;
    history?: ConversationHistoryMessage[];
    attachments?: FileAttachment[];
    onEvent: (event: AgentEvent) => void;
  }) => Promise<unknown>;
  unavailableMessage: () => string;
}): AIHandlers {
  const aiUnavailable = (reply: FastifyReply) => {
    reply.status(503);
    return { error: 'AI_UNAVAILABLE', message: deps.unavailableMessage() };
  };

  return {
    async draftEvents(request, reply) {
      const body = request.body;
      if (!body?.deterministicOnly) return aiUnavailable(reply);
      if (!body.prompt || typeof body.prompt !== 'string' || body.prompt.trim().length === 0) {
        reply.status(400);
        return { error: 'INVALID_REQUEST', message: 'prompt is required' };
      }
      try {
        const events: AgentEvent[] = [];
        const result = await deps.runDeterministic({
          prompt: body.prompt,
          context: body.context,
          ...(body.history ? { history: body.history } : {}),
          ...(body.attachments ? { attachments: body.attachments } : {}),
          onEvent: (event) => events.push(event),
        });
        return { ...(result as object), events };
      } catch (err) {
        reply.status(500);
        return { error: 'PIPELINE_ERROR', message: err instanceof Error ? err.message : String(err) };
      }
    },

    async draftEventsStream(request, reply) {
      const origin = typeof request.headers.origin === 'string' ? request.headers.origin : '*';
      const contentType = request.headers['content-type'] ?? '';

      let prompt: string;
      let context: EditorContext;
      let history: ConversationHistoryMessage[] | undefined;
      let attachments: FileAttachment[] | undefined;
      let deterministicOnly: boolean | undefined;

      if (contentType.includes('multipart/form-data')) {
        const parts = request.parts();
        const fields: Record<string, string> = {};
        const files: UploadedFile[] = [];
        for await (const part of parts) {
          if (part.type === 'field') {
            fields[part.fieldname] = part.value as string;
          } else if (part.type === 'file') {
            const chunks: Buffer[] = [];
            for await (const chunk of part.file) chunks.push(chunk);
            files.push({
              originalName: part.filename ?? 'unknown',
              mimeType: part.mimetype ?? 'application/octet-stream',
              sizeBytes: Buffer.concat(chunks).length,
              buffer: Buffer.concat(chunks),
            });
          }
        }
        prompt = fields['prompt'] ?? '';
        context = fields['context'] ? JSON.parse(fields['context']) as EditorContext : ({} as EditorContext);
        history = fields['history'] ? JSON.parse(fields['history']) as ConversationHistoryMessage[] : undefined;
        attachments = files.length > 0
          ? files.map((f) => ({ name: f.originalName, mime_type: f.mimeType, content: f.buffer }))
          : undefined;
        deterministicOnly = fields['deterministicOnly'] === 'true' ? true : undefined;
      } else {
        const body = request.body;
        prompt = body.prompt;
        context = body.context;
        history = body.history;
        attachments = body.attachments;
        deterministicOnly = body.deterministicOnly;
      }

      if (!deterministicOnly) {
        reply.status(503);
        await reply.send({ error: 'AI_UNAVAILABLE', message: deps.unavailableMessage() });
        return;
      }

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': origin,
        'Vary': 'Origin',
      });

      const sendEvent = (event: AgentEvent) => {
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      sendEvent({ type: 'status', message: 'Received — running deterministic precompile…' });

      try {
        const result = await deps.runDeterministic({
          prompt,
          context,
          ...(history ? { history } : {}),
          ...(attachments ? { attachments } : {}),
          onEvent: sendEvent,
        });
        sendEvent({ type: 'done', result: result as never });
      } catch (err) {
        sendEvent({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        reply.raw.end();
      }
    },

    async assistStream(_request, reply) {
      reply.status(503);
      await reply.send({ error: 'AI_UNAVAILABLE', message: deps.unavailableMessage() });
    },

    async warmContext(_request, reply) {
      // No LLM configured — nothing to warm.
      reply.status(202);
      return { accepted: false, reason: 'AI not configured' };
    },

    async warmContextStatus(request, _reply) {
      return { key: request.query?.key ?? '', status: { state: 'disabled' } };
    },

    // SH-QC-1-OQ1: heldIntents is module-level in shorthandChat.ts — the
    // cancel clear is correct even with no model configured (shared impl).
    shorthandCancel,
  };
}
