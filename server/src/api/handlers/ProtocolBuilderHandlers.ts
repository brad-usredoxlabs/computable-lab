/**
 * REST handler for protocol-builder endpoints.
 *
 * extract: accepts plain text, returns a structured protocol candidate summary.
 * redraft: accepts previous draft + user remarks, returns an updated draft via AI.
 * promote: promotes a draft event graph to a committed record.
 * exportProtocol: exports the draft as a JSON record file.
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import type { ApiError } from '../types.js';
import type { AgentOrchestrator, AgentResult, ChatMessage, InferenceClient } from '../../ai/types.js';
import type { EditorContext } from '../../ai/types.js';
import { createInferenceClient } from '../../ai/InferenceClient.js';
import {
  resolveThinkingLevel,
  thinkingLevelOptions,
  type ThinkingLevelDefinition,
} from '../../ai/thinkingLevels.js';
import { promoteVendorProtocolEventGraph } from '../../ingestion/vendor-protocol/VendorProtocolEventGraphPromotionService.js';
import type { VendorProtocolEventGraphDraftResult } from '../../ingestion/vendor-protocol/VendorProtocolEventGraphDraftService.js';
import {
  flagDraftsSupersededByReextract,
  upsertVendorProtocolCandidateRecord,
} from '../../ingestion/vendor-protocol/VendorProtocolCandidateService.js';
import type { AiChunkCandidateSummary } from '../../ingestion/vendor-protocol/VendorProtocolCandidateService.js';
import type { RecordStore } from '../../store/types.js';
import type { PlateEventPrimitive } from '../../compiler/biology/BiologyVerbExpander.js';

/**
 * Request body for the extract endpoint.
 */
interface ExtractProtocolBody {
  text: string;
  documentId?: string;
  vendor?: string;
  /** Config-declared thinking level id (ai...inference.thinkingLevels). */
  thinkingLevel?: string;
}

/** Request body for the streaming extract endpoint (same fields). */
interface ExtractProtocolStreamBody extends ExtractProtocolBody {}

/**
 * SSE events the streaming extraction emits. The browser renders them as a
 * progress log — a long extraction must never look like a hung one.
 */
type ExtractProtocolStreamEvent =
  | { type: 'start'; model: string; chunks: number; characters: number; thinkingLevel: string; thinkingParams: Record<string, unknown> }
  | { type: 'stage'; index: number; total: number; message: string }
  | { type: 'reasoning'; index: number; text: string }
  | { type: 'content'; index: number; chars: number }
  | { type: 'progress'; index: number; elapsedMs: number; reasoningChars: number; contentChars: number }
  | { type: 'chunk-done'; index: number; parsed: boolean; steps: number; elapsedMs: number; preview?: string }
  | { type: 'done'; candidate: AiProtocolCandidateSummary; source: ProtocolBuilderExtractResponse['source']; document: ProtocolBuilderExtractResponse['document']; elapsedMs: number; candidateRecordId?: string }
  | { type: 'error'; message: string; index?: number };

/** Invoked for each SSE event (tests inject a collector). */
type ExtractStreamEmitter = (event: ExtractProtocolStreamEvent) => void;

/**
 * Response shape — mirrors AiProtocolCandidateSummary from the frontend types.
 */
interface AiProtocolCandidateSummary {
  kind: 'vendor-protocol-candidate';
  title: string;
  scope?: string;
  materials?: Array<{ label: string; role?: string; confidence?: number }>;
  labware?: Array<{ label: string; role?: string }>;
  equipment?: Array<{ label: string }>;
  steps?: Array<{
    stepNumber?: number;
    text: string;
    materials?: string[];
    labware?: string[];
    equipment?: string[];
    notes?: string[];
    confidence?: number;
  }>;
  diagnostics?: Array<{
    code: string;
    severity: 'info' | 'warning' | 'error';
    message: string;
  }>;
}

interface ProtocolBuilderExtractResponse {
  candidate: AiProtocolCandidateSummary;
  source: {
    inputKind: 'text';
    fileName: string;
    sha256: string;
  };
  document: {
    pageCount: number;
    sectionCount: number;
    tableCount: number;
  };
}

/**
 * Request body for the redraft endpoint.
 */
interface RedraftRequest {
  sourceText: string;
  candidate: Record<string, unknown>;
  previousDraft?: { events: unknown[] };
  remarks: string;
}

/**
 * Response shape for the redraft endpoint — matches DraftResponse so the
 * frontend can use the same handler for initial drafts and redrafts.
 */
interface RedraftResponse {
  success: true;
  events: unknown[];
  revisionNumber: number;
  labwares: Array<{ labwareId: string; labwareType: string; name: string; deckSlot?: string; reason?: string }>;
  diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; code: string; message: string }>;
}

interface PromoteRequest {
  events: unknown[];
  labwares?: Array<{ labwareId: string; labwareType: string; name: string; deckSlot?: string }>;
  candidate?: Record<string, unknown>;
  sourceText?: string;
  documentId?: string;
}

interface PromoteResponse {
  success: boolean;
  recordId: string;
  eventCount: number;
  outputPath?: string;
  error?: string;
  message?: string;
}

interface ExportRequest {
  events: unknown[];
  labwares?: unknown[];
  candidate?: Record<string, unknown>;
}

interface ExportResponse {
  success: boolean;
  record: Record<string, unknown>;
  error?: string;
  message?: string;
}

interface FetchPdfTextRequest {
  url: string;
}

/**
 * Request body for the derive-from-run endpoint.
 */
interface DeriveFromRunRequest {
  runId: string;
  title: string;
  purpose?: string;
  notes?: string;
}

/**
 * Response shape for the derive-from-run endpoint.
 */
interface DeriveFromRunResponse {
  success: true;
  protocol: {
    recordId: string;
    title: string;
    purpose?: string;
    notes?: string;
    source: {
      type: 'derived';
      ref: { kind: 'record'; type: 'run'; id: string };
    };
    steps: unknown[];
    evolvedFrom: Array<{
      sourceType: 'run';
      sourceRef: { kind: 'record'; type: 'run'; id: string };
      reason: string;
      evolvedAt: string;
    }>;
  };
  message?: string;
}

/**
 * Request body for the draft endpoint.
 */
interface DraftRequest {
  candidate: Record<string, unknown>;
  sourceText: string;
  config: {
    skippedSteps: string[];
    overrides: Array<{ stepKey: string; volume?: string | null; temperature?: string | null; duration?: string | null; concentration?: string | null }>;
    mappings: Array<{ roleLabel: string; labwareRecordId: string; deckSlot: string }>;
  };
}

/**
 * Response shape for the draft endpoint.
 */
interface DraftResponse {
  success: true;
  events: unknown[];
  labwares: Array<{ labwareId: string; labwareType: string; name: string; deckSlot?: string; reason?: string }>;
  diagnostics: Array<{ severity: "info" | "warning" | "error"; code: string; message: string }>;
}

export interface ProtocolBuilderHandlers {
  extractProtocol(
    request: FastifyRequest<{ Body: ExtractProtocolBody }>,
    reply: FastifyReply,
  ): Promise<ProtocolBuilderExtractResponse | ApiError>;
  /**
   * The thinking levels this deployment offers for an extraction, plus which
   * one is the default. Read by the review tab's level picker.
   */
  extractOptions(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<
    | { success: true; model: string | null; defaultThinkingLevel: string; thinkingLevels: Array<{ id: string; label: string }> }
    | ApiError
  >;
  /**
   * Same extraction as `extractProtocol`, streamed as Server-Sent Events so a
   * multi-minute run shows its stages and the model's reasoning live instead of
   * an opaque "Extracting…".
   */
  extractProtocolStream(
    request: FastifyRequest<{ Body: ExtractProtocolStreamBody }>,
    reply: FastifyReply,
  ): Promise<ProtocolBuilderExtractResponse | ApiError | void>;
  redraft(
    request: FastifyRequest<{ Body: RedraftRequest }>,
    reply: FastifyReply,
  ): Promise<RedraftResponse | ApiError>;
  draft(
    request: FastifyRequest<{ Body: DraftRequest }>,
    reply: FastifyReply,
  ): Promise<DraftResponse | ApiError>;
  promote(
    request: FastifyRequest<{ Body: PromoteRequest }>,
    reply: FastifyReply,
  ): Promise<PromoteResponse | ApiError>;
  exportProtocol(
    request: FastifyRequest<{ Body: ExportRequest }>,
    reply: FastifyReply,
  ): Promise<ExportResponse | ApiError>;
  fetchPdfText(
    request: FastifyRequest<{ Body: FetchPdfTextRequest }>,
    reply: FastifyReply,
  ): Promise<{ text: string; pageCount: number } | ApiError>;
  deriveFromRun(
    request: FastifyRequest<{ Body: DeriveFromRunRequest }>,
    reply: FastifyReply,
  ): Promise<DeriveFromRunResponse | ApiError>;
}



/**
 * A profile with no thinkingLevels runs at the ENDPOINT's default, which for a
 * reasoning model means thinking may be ON during a JSON extraction — exactly
 * the combination that historically returned null content. Say so in the log
 * instead of letting it look like a model failure.
 */
function warnIfLevelUnconfigured(
  log: { warn: (obj: unknown, msg?: string) => void },
  resolved: { level: string },
): void {
  if (resolved.level !== '') return;
  log.warn(
    { configured: false },
    'no thinking levels configured (ai.profiles.<name>.inference.thinkingLevels); extraction runs at the endpoint\'s default, which may include reasoning',
  );
}

/**
 * Coerce one chunk's raw model output into a candidate summary, or null when
 * the model produced nothing usable. Shared by the blocking and the streaming
 * extraction so the two can never diverge in how they read the model.
 */
function coerceChunkCandidate(responseText: string): AiProtocolCandidateSummary | null {
  if (!responseText.trim()) return null;
  try {
    const parsed = extractJsonFromResponse(responseText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.kind === 'vendor-protocol-candidate') return parsed as unknown as AiProtocolCandidateSummary;
    if (Array.isArray(parsed.steps)) {
      // Fallback: accept any JSON with a steps array, even with a missing or
      // different kind, and coerce into the expected shape.
      return {
        kind: 'vendor-protocol-candidate' as const,
        title: (parsed.title as string) ?? '',
        ...(parsed.scope ? { scope: parsed.scope as string } : {}),
        ...(Array.isArray(parsed.materials) ? { materials: parsed.materials as AiProtocolCandidateSummary['materials'] } : {}),
        ...(Array.isArray(parsed.labware) ? { labware: parsed.labware as AiProtocolCandidateSummary['labware'] } : {}),
        ...(Array.isArray(parsed.equipment) ? { equipment: parsed.equipment as AiProtocolCandidateSummary['equipment'] } : {}),
        steps: parsed.steps as AiProtocolCandidateSummary['steps'],
        ...(Array.isArray(parsed.diagnostics) ? { diagnostics: parsed.diagnostics as AiProtocolCandidateSummary['diagnostics'] } : {}),
      } as AiProtocolCandidateSummary;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * VPDF-4 (D2-1/D2-2): the shared chunk-call shape, reusing the semantic
 * pass's force-JSON mechanism (SemanticFamilyPass.ts: `response_format:
 * { type: 'json_object' }` + a DATA-sourced token budget — no literal).
 * The budget comes from settings (ai.inference.maxTokens); a thinking
 * level's own DATA `max_tokens` still wins because the level params are
 * spread last (InferenceClient's "request-level values win" idiom).
 */
function chunkExtractionRequest(
  inferenceConfig: { model: string; temperature?: number; maxTokens?: number },
  messages: ChatMessage[],
  levelParams: Record<string, unknown>,
) {
  return {
    model: inferenceConfig.model,
    messages,
    response_format: { type: 'json_object' } as const,
    ...(inferenceConfig.maxTokens !== undefined ? { max_tokens: inferenceConfig.maxTokens } : {}),
    temperature: inferenceConfig.temperature ?? 0.1,
    ...levelParams,
  };
}

/**
 * VPDF-4 (D2-4, OQ-1): the ONE follow-up turn a failed chunk gets. It carries
 * ONLY this chunk's original prompt + the assistant's CONTENT tail (truncated;
 * OMITTED when content was empty — reasoning never rides a new channel,
 * W2-89) + the emit-JSON-now instruction. No other chunks' content, no loops.
 */
const CHUNK_RETRY_INSTRUCTION =
  'Output the JSON object in full now. No further analysis, no reasoning prose — ONLY the JSON object.';
const RETRY_ASSISTANT_TAIL_CHARS = 300;

function chunkRetryMessages(chunkPrompt: string, content: string): ChatMessage[] {
  return [
    { role: 'user' as const, content: chunkPrompt },
    ...(content.trim()
      ? [{ role: 'assistant' as const, content: content.slice(-RETRY_ASSISTANT_TAIL_CHARS) }]
      : []),
    { role: 'user' as const, content: CHUNK_RETRY_INSTRUCTION },
  ];
}

/** First/last N chars of an unparseable raw tail (D3: diagnostics survive). */
function rawTailPreview(text: string): string {
  if (text.length <= 320) return text;
  return `${text.slice(0, 160)} … ${text.slice(-160)}`;
}

/**
 * Truncation honesty BEFORE parse (the extractor convention,
 * SemanticFamilyPass.ts): a budget-eaten answer reads as "raise maxTokens",
 * never as garbage and never as a partial draft.
 */
function chunkTruncationNote(maxTokens: number | undefined): string {
  return (
    `chunk answer was truncated (finish_reason 'length'). Raise the configured maxTokens ` +
    `(ai.inference.maxTokens; current: ${String(maxTokens ?? 'unset')}) or the thinking level's max_tokens ` +
    `and re-extract.`
  );
}

/**
 * Stream one chunk attempt: reasoning stays on the reasoning channel, content
 * on the content channel (W2-89), and `finish_reason` is READ — a
 * budget-exhausted 'length' is no longer indistinguishable from a refusal.
 */
async function streamChunkAnswer(
  inferenceClient: InferenceClient,
  request: ReturnType<typeof chunkExtractionRequest>,
  emit: ExtractStreamEmitter,
  chunkIndex: number,
  live: { reasoningChars: number; contentChars: number },
): Promise<{ content: string; reasoning: string; truncated: boolean }> {
  let content = '';
  let reasoning = '';
  let truncated = false;
  for await (const chunk of inferenceClient.completeStream(request)) {
    const delta = (chunk.choices?.[0]?.delta ?? {}) as Record<string, unknown>;
    const reasoningDelta = [delta.reasoning, delta.reasoning_content].find(
      (v): v is string => typeof v === 'string' && v.length > 0,
    );
    if (reasoningDelta) {
      reasoning += reasoningDelta;
      live.reasoningChars = reasoning.length;
      emit({ type: 'reasoning', index: chunkIndex, text: reasoningDelta });
      // The inference client FOLDS a reasoning delta into `content` when
      // the frame carries no content of its own (so blocking callers see
      // text). Reporting that echo as answer content would double-count
      // the reasoning, so it is skipped here.
    } else if (typeof delta.content === 'string' && delta.content.length > 0) {
      content += delta.content;
      live.contentChars = content.length;
      emit({ type: 'content', index: chunkIndex, chars: content.length });
    }
    if (chunk.choices?.[0]?.finish_reason === 'length') truncated = true;
  }
  return { content, reasoning, truncated };
}

/**
 * Split text into chunks of approximately maxChars characters, preferring
 * to break on double newlines (paragraph boundaries). Each chunk is at most
 * maxChars characters.
 */
function chunkText(text: string, maxChars = 10000): string[] {
  if (text.length <= maxChars) return [text];

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = start + maxChars;
    if (end >= text.length) {
      chunks.push(text.slice(start));
      break;
    }

    // Try to find a paragraph break near the end
    const searchStart = Math.max(start, end - 500);
    const breakPoint = text.lastIndexOf('\n\n', end);
    if (breakPoint > searchStart) {
      end = breakPoint + 2; // include the newline
    } else {
      // Try single newline
      const singleBreak = text.lastIndexOf('\n', end);
      if (singleBreak > searchStart) {
        end = singleBreak + 1;
      }
    }

    chunks.push(text.slice(start, end));
    start = end;
  }

  return chunks.filter((c) => c.trim().length > 0);
}

/**
 * Build a prompt for extracting protocol data from a single chunk of a larger document.
 */
function buildChunkExtractionPrompt(
  chunk: string,
  chunkIndex: number,
  totalChunks: number,
  documentId?: string,
  vendor?: string,
): string {
  const parts = [
    'You are an AI assistant that extracts structured protocol information from a section of a vendor protocol document.',
    '',
    `You are processing section ${chunkIndex + 1} of ${totalChunks} of the document.`,
    'Extract ONLY the protocol steps and materials mentioned in THIS section.',
    'Do not invent steps that are not in the text. If this section contains no protocol steps, return empty arrays.',
    '',
    'Extract:',
    '- title: Only include if this is the FIRST section and contains the protocol title',
    '- materials: Materials mentioned in this section',
    '- labware: Labware mentioned in this section',
    '- equipment: Equipment mentioned in this section',
    '- steps: Protocol steps in this section (each with stepNumber relative to this section, text, materials, labware, equipment, notes, confidence)',
    '- diagnostics: Any extraction issues',
    '',
    'Return ONLY a JSON object:',
    JSON.stringify({
      kind: 'vendor-protocol-candidate',
      title: '',
      scope: '',
      materials: [{ label: 'CellROX Detection Reagent', role: 'detection-reagent' }],
      labware: [{ label: '96-well plate' }],
      equipment: [{ label: 'Flow Cytometer' }],
      steps: [{ stepNumber: 1, text: 'Add detection reagent.', materials: ['CellROX Detection Reagent'], equipment: ['Flow Cytometer'] }],
      diagnostics: [],
    }, null, 2),
    '',
    'IMPORTANT:',
    '- The label of every material/labware/equipment item MUST be the concrete noun that appears in the text (e.g. "Flow Cytometer", "SYTOX Dead Cell Stain", "CellROX Detection Reagent").',
    '- NEVER use placeholders like "material:role", "equipment:role", "labware:role", "role", "n/a", "unknown", or "tools".',
    '- When an item does not have an obvious semantic role, set role to the noun itself or omit it — never set it to "role".',
    '- List every material/labware/equipment you put in the top-level arrays ALSO inside the matching per-step arrays of the steps that use them. If a section names none, return [].',
    '',
    ...(documentId ? [`Document ID: ${documentId}`, ''] : []),
    ...(vendor ? [`Vendor: ${vendor}`, ''] : []),
    'Section text:',
    chunk,
  ];
  return parts.join('\n');
}

/**
 * Repair common JSON issues: trailing commas, unquoted keys, single quotes.
 */
function repairJson(text: string): string {
  let s = text;
  // Quote unquoted keys: identifier followed by colon
  s = s.replace(/(?<=[{,]\s*)([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/g, '"$1":');
  // Remove trailing commas before } or ]
  s = s.replace(/,(\s*[\}\]])/g, '$1');
  // Replace single quotes with double quotes (rough approximation)
  // Only replace single quotes that are not inside a double-quoted string
  s = s.replace(/'(\\'|[^']*?)'/g, (m, _escaped, offset, str) => {
    let inDq = 0;
    for (let i = 0; i < offset; i++) {
      if (str[i] === '\\' && str[i - 1] === '\\') continue;
      if (str[i] === '"') inDq++;
    }
    return inDq % 2 === 0 ? `"${m.slice(1, -1)}"` : m;
  });
  return s;
}

/**
 * Extract JSON from AI response — handles markdown code blocks,
 * direct JSON, bracket-balanced extraction, and common JSON repair.
 */
function extractJsonFromResponse(text: string): unknown {
  const trimmed = text.trim();

  // 1. Try direct parse first
  try { return JSON.parse(trimmed); } catch {}

  // 2. Try to extract from markdown code blocks
  const codeBlockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
  let match: RegExpExecArray | null;
  while ((match = codeBlockRegex.exec(trimmed)) !== null) {
    if (match[1]) {
      try { return JSON.parse(match[1].trim()); } catch {}
    }
  }

  // 3. Bracket-balanced extraction — find outermost { ... } with matching braces
  function findBalancedBraces(src: string): string[] {
    const results: string[] = [];
    let i = 0;
    while (i < src.length) {
      const start = src.indexOf('{', i);
      if (start === -1) break;
      let depth = 0;
      let inString = false;
      let escape = false;
      for (let j = start; j < src.length; j++) {
        const ch = src[j];
        if (escape) { escape = false; continue; }
        if (ch === '\\') { escape = inString; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (inString) continue;
        if (ch === '{') { depth++; }
        else if (ch === '}') { depth--; if (depth === 0) { results.push(src.substring(start, j + 1)); i = j + 1; break; } }
      }
      if (depth > 0) i = start + 1;
    }
    return results;
  }

  for (const balanced of findBalancedBraces(trimmed)) {
    try { return JSON.parse(balanced); } catch {}
    // Try repaired version
    try { return JSON.parse(repairJson(balanced)); } catch {}
  }

  // 4. Try repairing the entire text and parsing
  try { return JSON.parse(repairJson(trimmed)); } catch {}

  throw new Error(`Could not extract valid JSON from AI response (${trimmed.slice(0, 300)}${trimmed.length > 300 ? '...' : ''})`);
}

/**
 * Merge multiple per-chunk extraction results into a single candidate.
 * - Title taken from first chunk that has one
 * - Steps concatenated and renumbered
 * - Materials/labware/equipment deduplicated by label
 * - Diagnostics concatenated
 */
/** True when a role label is a generic placeholder the model emitted instead
 *  of a concrete noun (e.g. "material:role", "equipment:role", "n/a"). */
export function isGenericRoleLabel(label: string | undefined): boolean {
  const l = (label ?? '').trim().toLowerCase()
  if (!l) return true
  if (/^(material|equipment|labware|reagent|instrument)?(:| )?role$/.test(l)) return true
  return /^(n\/?a|unknown|tools?|misc)$/.test(l)
}

/** Backfill a role list from the real nouns in steps, dropping generics and
 *  deduping case-insensitively. Steps[] is a gold source because the model
 *  reliably names materials/equipment/labware per-step even when the top-level
 *  lists degrade to placeholders in the multi-chunk path. */
export function backfillRolesFromSteps<T extends { label: string }>(
  generic: T[],
  steps: Array<{ materials?: string[]; labware?: string[]; equipment?: string[] }>,
  kind: 'materials' | 'labware' | 'equipment',
): T[] {
  const out: T[] = generic.filter((x) => !isGenericRoleLabel(x.label))
  const seen = new Set(out.map((x) => x.label.toLowerCase()))
  for (const step of steps) {
    for (const name of step[kind] ?? []) {
      const n = String(name ?? '').trim()
      if (!n || seen.has(n.toLowerCase())) continue
      seen.add(n.toLowerCase())
      out.push({ label: n } as T)
    }
  }
  return out
}

function mergeChunkResults(chunks: AiProtocolCandidateSummary[]): AiProtocolCandidateSummary {
  if (chunks.length === 0) {
    return {
      kind: 'vendor-protocol-candidate',
      title: 'Untitled Protocol',
      steps: [],
      diagnostics: [{ code: 'NO_CONTENT', severity: 'warning', message: 'No protocol content was extracted from the document' }],
    };
  }
  if (chunks.length === 1) return chunks[0]!;

  // Title: first non-empty
  const title = chunks.find((c) => c.title?.trim())?.title ?? 'Untitled Protocol';

  // Scope: first non-empty
  const scope = chunks.find((c) => c.scope?.trim())?.scope;

  // Steps: concatenate and renumber
  const allSteps: Array<{
    stepNumber?: number;
    title?: string;
    text: string;
    materials?: string[];
    labware?: string[];
    equipment?: string[];
    notes?: string[];
    confidence?: number;
    uncertainty?: 'ambiguous' | 'inferred' | 'unresolved' | 'table-derived';
  }> = [];
  let stepNum = 1;
  for (const chunk of chunks) {
    for (const step of (chunk.steps ?? [])) {
      allSteps.push({
        ...step,
        stepNumber: stepNum++,
      });
    }
  }

  // Materials/labware/equipment: drop generic placeholders and backfill real
  // nouns from steps (the model reliably names them per-step).
  const materials = backfillRolesFromSteps(
    chunks.flatMap((c) => (c.materials ?? [])),
    allSteps,
    'materials',
  )
  const labware = backfillRolesFromSteps(
    chunks.flatMap((c) => (c.labware ?? [])),
    allSteps,
    'labware',
  )
  const equipment = backfillRolesFromSteps(
    chunks.flatMap((c) => (c.equipment ?? [])),
    allSteps,
    'equipment',
  )

  // Diagnostics: concatenate
  const diagnostics: Array<{ code: string; severity: 'info' | 'warning' | 'error'; message: string }> = [];
  for (const chunk of chunks) {
    diagnostics.push(...(chunk.diagnostics ?? []));
  }
  // Add a diagnostic about chunking if we had multiple chunks
  if (chunks.length > 1) {
    diagnostics.push({
      code: 'CHUNKED_EXTRACTION',
      severity: 'info',
      message: `Document was processed in ${chunks.length} sections and merged`,
    });
  }

  return {
    kind: 'vendor-protocol-candidate',
    title,
    ...(scope ? { scope } : {}),
    ...(materials.length > 0 ? { materials } : {}),
    ...(labware.length > 0 ? { labware } : {}),
    ...(equipment.length > 0 ? { equipment } : {}),
    steps: allSteps,
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
  };
}

export function createProtocolBuilderHandlers(
  workspaceRoot: string,
  inferenceConfig?: {
    baseUrl: string;
    model: string;
    apiKey?: string;
    temperature?: number;
    /**
     * Config-declared thinking presets (ai...inference.thinkingLevels) — what a
     * level means is the serving stack's business, so the mapping is DATA.
     */
    thinkingLevels?: Record<string, ThinkingLevelDefinition>;
    defaultThinkingLevel?: string;
    /**
     * VPDF-4 (D2-1): the settings-declared per-completion budget
     * (ai.inference.maxTokens). The chunk call's token budget is DATA —
     * this replaced the hardcoded `max_tokens: 8192` that a thinking model
     * spent entirely on reasoning and never emitted its JSON (the PureLink
     * failure: finish_reason 'length' at 8192 reasoning tokens).
     */
    maxTokens?: number;
  },
  orchestratorRef?: { current?: AgentOrchestrator | undefined },
  /**
   * VPDF-3 (D1): the record store the streaming extraction persists its
   * candidate into. Optional so the legacy blocking `extractProtocol` caller
   * and every non-review caller keep today's emit-only behavior; the review
   * route wires ctx.store (server.ts).
   */
  store?: RecordStore,
): ProtocolBuilderHandlers {
  const inferenceClient = inferenceConfig?.baseUrl
    ? createInferenceClient(inferenceConfig)
    : null;
  const thinkingLevels = inferenceConfig?.thinkingLevels;
  const defaultThinkingLevel = inferenceConfig?.defaultThinkingLevel;

  return {
    async extractOptions(_request, reply) {
      if (!inferenceClient || !inferenceConfig) {
        reply.status(503);
        return {
          error: 'AI_UNAVAILABLE',
          message: 'AI inference is not configured; protocol extraction requires an AI backend',
        };
      }
      return {
        success: true as const,
        model: inferenceConfig.model,
        defaultThinkingLevel: defaultThinkingLevel ?? '',
        thinkingLevels: thinkingLevelOptions(thinkingLevels, defaultThinkingLevel),
      };
    },

    async extractProtocol(request, reply) {
      const { text, documentId, vendor, thinkingLevel } = request.body;

      if (!text || typeof text !== 'string' || text.trim().length === 0) {
        reply.status(400);
        return {
          error: 'MISSING_TEXT',
          message: 'text is required and must be a non-empty string',
        };
      }

      if (inferenceClient && inferenceConfig) {
        // "How hard should the model think" comes from config, never from a
        // literal here; an unknown level is refused rather than downgraded.
        const level = resolveThinkingLevel(thinkingLevels, thinkingLevel, defaultThinkingLevel);
        if (!level.ok) {
          reply.status(400);
          return { error: 'UNKNOWN_THINKING_LEVEL', message: level.error, available: level.available } as ApiError;
        }

        warnIfLevelUnconfigured(request.log, level.resolved);

        // Chunk the text for models with limited context windows
        const chunks = chunkText(text.trim());

        // Process each chunk
        const chunkResults: AiProtocolCandidateSummary[] = [];
        for (let i = 0; i < chunks.length; i++) {
          const chunkPrompt = buildChunkExtractionPrompt(chunks[i]!, i, chunks.length, documentId, vendor);
          const chunkResult = await inferenceClient.complete(
            chunkExtractionRequest(
              inferenceConfig,
              [{ role: 'user' as const, content: chunkPrompt }],
              level.resolved.params,
            ),
          );

          const chunkResponseText = chunkResult.choices?.[0]?.message?.content ?? '';
          const candidate = coerceChunkCandidate(chunkResponseText);
          if (candidate) {
            chunkResults.push(candidate);
          } else if (chunkResponseText.trim()) {
            request.log.warn(
              { chunkIndex: i, responsePreview: chunkResponseText.slice(0, 200) },
              'Chunk extraction produced no usable candidate',
            );
          }
        }

        // Merge all chunk results
        const candidate = mergeChunkResults(chunkResults);

        return {
          candidate,
          source: {
            inputKind: 'text' as const,
            fileName: 'pasted-text.txt',
            sha256: '',
          },
          document: {
            pageCount: 0,
            sectionCount: 0,
            tableCount: 0,
          },
        };
      }

      // AI inference is required — no rule-based fallback
      request.log.error('AI inference is not configured; protocol extraction requires AI');
      reply.status(503);
      return {
        error: 'AI_UNAVAILABLE',
        message: 'AI inference is not configured; protocol extraction requires an AI backend',
      };
    },

    /**
     * Streaming extraction: same work as `extractProtocol`, but the reviewer
     * watches it happen. Emits stage boundaries, the model's reasoning as it
     * arrives, a heartbeat (so "still working" is distinguishable from "dead"),
     * then the merged candidate. Errors end the stream with an `error` event
     * rather than leaving the client waiting.
     */
    async extractProtocolStream(request, reply) {
      const { text, documentId, vendor, thinkingLevel } = request.body;

      if (!text || typeof text !== 'string' || text.trim().length === 0) {
        reply.status(400);
        return { error: 'MISSING_TEXT', message: 'text is required and must be a non-empty string' };
      }
      if (!inferenceClient || !inferenceConfig) {
        reply.status(503);
        return {
          error: 'AI_UNAVAILABLE',
          message: 'AI inference is not configured; protocol extraction requires an AI backend',
        };
      }
      const level = resolveThinkingLevel(thinkingLevels, thinkingLevel, defaultThinkingLevel);
      if (!level.ok) {
        reply.status(400);
        return { error: 'UNKNOWN_THINKING_LEVEL', message: level.error, available: level.available } as ApiError;
      }

      warnIfLevelUnconfigured(request.log, level.resolved);

      const chunks = chunkText(text.trim());
      const startedAt = Date.now();
      let currentIndex = 0;
      // Live counters the heartbeat reports; the chunk attempt writes them as
      // the answer streams in (the UI's "still working" signal).
      const live = { reasoningChars: 0, contentChars: 0 };

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const emit: ExtractStreamEmitter = (event) => {
        if (reply.raw.writableEnded) return;
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      // Heartbeat: proves liveness during long single-call stretches, and gives
      // the UI an elapsed clock that is the server's, not the browser's.
      const heartbeat = setInterval(() => {
        emit({
          type: 'progress',
          index: currentIndex,
          elapsedMs: Date.now() - startedAt,
          reasoningChars: live.reasoningChars,
          contentChars: live.contentChars,
        });
      }, 4000);

      try {
        emit({
          type: 'start',
          model: inferenceConfig.model,
          chunks: chunks.length,
          characters: text.trim().length,
          thinkingLevel: level.resolved.level,
          thinkingParams: level.resolved.params,
        });

        const chunkResults: AiProtocolCandidateSummary[] = [];
        // D3: every chunk that failed to parse leaves a witness — the raw tail
        // preview and whether the endpoint truncated the answer. These become
        // CHUNK_NO_JSON diagnostics on a merged candidate and the greppable
        // server-side warn.
        const failedChunks: Array<{ index: number; preview: string; truncated: boolean }> = [];
        for (let i = 0; i < chunks.length; i++) {
          currentIndex = i + 1;
          live.reasoningChars = 0;
          live.contentChars = 0;
          emit({
            type: 'stage',
            index: i + 1,
            total: chunks.length,
            message: `Extracting chunk ${i + 1} of ${chunks.length} (${chunks[i]!.length.toLocaleString()} characters)`,
          });

          const chunkPrompt = buildChunkExtractionPrompt(chunks[i]!, i, chunks.length, documentId, vendor);
          const chunkStartedAt = Date.now();

          const attempt = await streamChunkAnswer(
            inferenceClient,
            chunkExtractionRequest(inferenceConfig, [{ role: 'user' as const, content: chunkPrompt }], level.resolved.params),
            emit,
            i + 1,
            live,
          );

          // When a thinking model returns only reasoning, the client normally
          // folds it into content; do the same here so a level that thinks is
          // still usable for extraction.
          let effective = attempt.content.trim() ? attempt.content : attempt.reasoning;
          let truncated = attempt.truncated;
          let candidate = coerceChunkCandidate(effective);

          // D2-4 (OQ-1 adopted): ONE follow-up turn per failed chunk — the
          // emit-JSON-now retry carrying ONLY this chunk's prompt + its
          // CONTENT tail + the instruction. Budget is exactly one; no loops.
          if (!candidate) {
            emit({
              type: 'stage',
              index: i + 1,
              total: chunks.length,
              message: `Retrying chunk ${i + 1} once — asking for the JSON artifact only`,
            });
            const retry = await streamChunkAnswer(
              inferenceClient,
              chunkExtractionRequest(
                inferenceConfig,
                chunkRetryMessages(chunkPrompt, attempt.content),
                level.resolved.params,
              ),
              emit,
              i + 1,
              live,
            );
            const retryEffective = retry.content.trim() ? retry.content : retry.reasoning;
            truncated = truncated || retry.truncated;
            if (retryEffective.trim()) effective = retryEffective;
            candidate = coerceChunkCandidate(effective);
          }

          let preview: string | undefined;
          if (candidate) {
            chunkResults.push(candidate);
          } else {
            // D3: the unparseable tail survives — in the log line (preview)
            // and in the server log (the warn the blocking path already had).
            preview = `${effective.trim() ? rawTailPreview(effective) : '(no answer text)'}${truncated ? ` — ${chunkTruncationNote(inferenceConfig.maxTokens)}` : ''}`;
            failedChunks.push({ index: i + 1, preview, truncated });
            request.log.warn(
              { chunkIndex: i, responsePreview: effective.slice(0, 200), truncated },
              'Chunk extraction produced no usable candidate',
            );
          }
          emit({
            type: 'chunk-done',
            index: i + 1,
            parsed: Boolean(candidate),
            steps: candidate?.steps?.length ?? 0,
            elapsedMs: Date.now() - chunkStartedAt,
            // exactOptionalPropertyTypes: absent on a parsed chunk — never
            // `preview: undefined`.
            ...(candidate || !preview ? {} : { preview }),
          });
        }

        // D1 (task (1)): the terminal stage tells the truth. A text-bearing
        // run (empty text 400s above) that parsed NOTHING never reaches
        // merge/persist/done — a zero-parsed run creating a record is the
        // seam's forbidden case, so this branch returns BEFORE them.
        if (chunkResults.length === 0) {
          const message = `Extraction failed: no parseable candidate in ${chunks.length} chunk(s)`;
          emit({ type: 'stage', index: currentIndex, total: chunks.length, message });
          emit({
            type: 'error',
            message: `${message} — every chunk produced reasoning or text without a parseable JSON candidate; see the raw-tail previews above.`,
            index: currentIndex,
          });
          request.log.warn({ chunks: chunks.length, failedChunks: failedChunks.map((f) => f.index) }, message);
          return;
        }

        const candidate = mergeChunkResults(chunkResults);

        // A zero-step merge on a text-bearing source is a failure, not an
        // empty success (the case VPDF-3's seam deliberately leaves here).
        // Still BEFORE the persist leg: nothing is stored, no `done` is sent.
        if ((candidate.steps?.length ?? 0) === 0) {
          const message = `Extraction failed: merged candidate has zero steps from ${chunks.length} chunk(s)`;
          emit({ type: 'stage', index: currentIndex, total: chunks.length, message });
          emit({ type: 'error', message, index: currentIndex });
          request.log.warn({ chunks: chunks.length }, message);
          return;
        }

        // Partial success states its coverage honestly (existing stage kind +
        // the existing diagnostic-code family — no new event kind, no new
        // done field; the `done` emit lines stay VPDF-3's alone).
        if (chunkResults.length < chunks.length) {
          const parsedCount = chunkResults.length;
          const total = chunks.length;
          emit({
            type: 'stage',
            index: currentIndex,
            total: chunks.length,
            message: `Parsed ${parsedCount} of ${total} chunks`,
          });
          candidate.diagnostics = [
            ...(candidate.diagnostics ?? []),
            ...failedChunks.map((f) => ({
              severity: 'warning' as const,
              code: 'CHUNK_NO_JSON',
              message: `chunk ${f.index} produced no parseable JSON; tail: ${f.preview}`,
            })),
            {
              severity: 'warning' as const,
              code: 'PARTIAL_CHUNK_COVERAGE',
              message: `Parsed ${parsedCount} of ${total} chunks — ${total - parsedCount} chunk(s) produced no JSON and contributed no steps`,
            },
          ];
        }

        // VPDF-3 (D1): the stream persists its candidate server-side. The
        // persist leg keys off documentId resolving to a real vendor-pdf
        // record; every other caller keeps today's emit-only behavior. The
        // chunk loop above and the terminal-stage semantics are untouched
        // (VPDF-4 seam): persist ONLY when at least one chunk parsed AND the
        // merged candidate has >=1 step (aligns with the schema's minItems:1).
        let candidateRecordId: string | undefined;
        if (store && documentId && (candidate.steps?.length ?? 0) > 0) {
          const vpdf = await store.get(documentId);
          const vpdfPayload = vpdf?.payload as Record<string, unknown> | undefined;
          if (vpdf && vpdfPayload?.kind === 'vendor-pdf') {
            const extractedText = Array.isArray(vpdfPayload.extractedText)
              ? (vpdfPayload.extractedText as Array<Record<string, unknown>>)
              : [];
            const upsert = await upsertVendorProtocolCandidateRecord({
              store,
              documentId,
              summary: candidate as AiChunkCandidateSummary,
              sourceMeta: {
                documentId,
                filename: typeof vpdfPayload.title === 'string' && vpdfPayload.title.trim()
                  ? vpdfPayload.title.trim()
                  : `${documentId}.pdf`,
                pageCount: extractedText.length,
                ...(typeof vendor === 'string' && vendor.trim() ? { vendor: vendor.trim() } : {}),
                fallbackTitle: typeof vpdfPayload.title === 'string' && vpdfPayload.title.trim()
                  ? vpdfPayload.title.trim()
                  : documentId,
              },
              message: `VPDF-3: extract-stream candidate for ${documentId}`,
            });
            if (!upsert.ok) {
              // Honesty (D3): never a `done` that claims a record it did not
              // write, and never a silent fall-through to emit-only for a
              // document that DID resolve.
              emit({
                type: 'error',
                message: `Extraction succeeded but the candidate could not be persisted: ${upsert.error}`,
                index: currentIndex,
              });
              return;
            }
            candidateRecordId = upsert.recordId;

            // Heal the ref (task (5)): the VPDF names the candidate it now has.
            // vendor-pdf is neither append-only nor revisionOnEditKinds.
            const refWrite = await store.update({
              envelope: {
                recordId: documentId,
                schemaId: vpdf.schemaId,
                payload: {
                  ...vpdfPayload,
                  vendorProtocolCandidateRef: { kind: 'record', type: 'vendor-protocol-candidate', id: upsert.recordId },
                },
              },
              message: `VPDF-3: ${documentId} vendorProtocolCandidateRef -> ${upsert.recordId}`,
            });
            if (!refWrite.success) {
              emit({
                type: 'error',
                message: `Extraction succeeded but the candidate could not be persisted: ${refWrite.error ?? 'vendor-pdf ref update failed'}`,
                index: currentIndex,
              });
              return;
            }

            // D2: an UPDATE-in-place supersedes what the joined non-promoted
            // semantic drafts were built from — flag them in data (deduped).
            // A first mint supersedes nothing.
            if (upsert.updatedExisting) {
              await flagDraftsSupersededByReextract(
                store,
                documentId,
                upsert.recordId,
                new Date().toISOString(),
              );
            }
          }
        }

        emit({
          type: 'done',
          candidate,
          source: { inputKind: 'text', fileName: 'pasted-text.txt', sha256: '' },
          document: { pageCount: 0, sectionCount: 0, tableCount: 0 },
          elapsedMs: Date.now() - startedAt,
          // exactOptionalPropertyTypes: absent when nothing was persisted —
          // never `candidateRecordId: undefined`.
          ...(candidateRecordId !== undefined ? { candidateRecordId } : {}),
        });
        return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        emit({ type: 'error', message, index: currentIndex });
        reply.log.error({ err }, 'streaming extraction failed');
        return;
      } finally {
        clearInterval(heartbeat);
        if (!reply.raw.writableEnded) reply.raw.end();
      }
    },

    async redraft(request, reply) {
      const body = request.body;
      const { sourceText, candidate, previousDraft, remarks } = body;

      if (!remarks?.trim()) {
        reply.status(400);
        return {
          error: 'INVALID_REQUEST',
          message: 'Remarks are required for redraft',
        };
      }

      if (previousDraft && Array.isArray(previousDraft.events) && previousDraft.events.length === 0) {
        reply.status(400);
        return {
          error: 'INVALID_REQUEST',
          message: 'previousDraft.events must be a non-empty array',
        };
      }

      // Prefer orchestrator (same path as the draft endpoint)
      const orchestrator = orchestratorRef?.current;
      if (orchestrator) {
        const prompt = [
          'Revise this protocol event graph draft based on user remarks.',
          '',
          'User remarks:',
          remarks,
          '',
          'Protocol candidate:',
          JSON.stringify(candidate, null, 2),
          '',
          'Source text:',
          sourceText?.slice(0, 10000) ?? '(none)',
          '',
          'Previous draft events:',
          previousDraft?.events
            ? JSON.stringify(previousDraft.events, null, 2)
            : 'No previous draft.',
          '',
          'Generate revised events reflecting the user feedback. Add or modify labware as needed.',
        ].join('\n');

        const agentContext: EditorContext = {
          labwares: [],
          eventSummary: {
            totalEvents: previousDraft?.events?.length ?? 0,
            recentEvents: [],
          },
          vocabPackId: 'default',
          availableVerbs: [],
        };

        try {
          const result: AgentResult = await orchestrator.run({
            prompt,
            context: agentContext,
            forceDraftTool: true,
          });

          const diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; code: string; message: string }> = [];

          if (result.error) {
            diagnostics.push({ severity: 'error', code: 'ORCHESTRATOR_ERROR', message: result.error });
          }
          if (result.notes?.length) {
            result.notes.forEach((note) => diagnostics.push({ severity: 'info', code: 'AGENT_NOTE', message: note }));
          }

          const events: unknown[] = (result.events ?? []).map((evt) => ({
            event_id: evt.eventId,
            event_type: evt.event_type,
            verb: evt.verb,
            details: evt.details,
            materials: evt.materials,
            notes: evt.notes,
            ...(evt.t_offset ? { t_offset: evt.t_offset } : {}),
          }));

          const labwares: Array<{ labwareId: string; labwareType: string; name: string; deckSlot?: string; reason?: string }> = [];
          if (result.labwareAdditions) {
            for (const la of result.labwareAdditions) {
              labwares.push({
                labwareId: la.recordId,
                labwareType: 'unknown',
                name: la.recordId,
                ...(la.deckSlot ? { deckSlot: la.deckSlot } : {}),
                ...(la.reason ? { reason: la.reason } : {}),
              });
            }
          }
          if (result.labwareRequirements) {
            for (const lr of result.labwareRequirements) {
              labwares.push({
                labwareId: lr.classCurie,
                labwareType: lr.classCurie.split(':').pop() ?? 'unknown',
                name: lr.classCurie,
                ...(lr.deckSlot ? { deckSlot: lr.deckSlot } : {}),
                ...(lr.reason ? { reason: lr.reason } : {}),
              });
            }
          }

          if (events.length > 0) {
            diagnostics.push({ severity: 'info', code: 'REDRAFT_SUCCESS', message: `Generated ${events.length} events and ${labwares.length} labware placements via agent orchestrator` });
          } else if (!result.error) {
            diagnostics.push({ severity: 'warning', code: 'EMPTY_DRAFT', message: 'Agent returned no events' });
          }

          return { success: true, events, revisionNumber: previousDraft ? 2 : 1, labwares, diagnostics };
        } catch (err) {
          request.log.error(err, 'Redraft via orchestrator failed');
          reply.status(500);
          return {
            error: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : String(err),
          };
        }
      }

      // Fallback: raw inference call when orchestrator is not available
      if (!inferenceClient) {
        reply.status(503);
        return {
          success: true,
          events: [],
          revisionNumber: previousDraft ? 2 : 1,
          labwares: [],
          diagnostics: [{ severity: 'error', code: 'AI_UNAVAILABLE', message: 'AI inference is not configured' }],
        };
      }

      const prompt = [
        'You are revising a protocol event graph draft based on user feedback.',
        '',
        'User remarks:',
        remarks,
        '',
        'Source protocol candidate:',
        JSON.stringify(candidate, null, 2),
        '',
        'Source text:',
        sourceText?.slice(0, 10000) ?? '(none)',
        '',
        'Previous draft events:',
        previousDraft?.events
          ? JSON.stringify(previousDraft.events, null, 2)
          : 'No previous draft.',
        '',
        'Return a JSON object with "events" (array of revised events) and "labwares" (array of labware placements).',
      ].join('\n');

      try {
        const result = await inferenceClient.complete({
          model: inferenceConfig!.model,
          messages: [{ role: 'user' as const, content: prompt }],
          max_tokens: 4096,
          temperature: inferenceConfig?.temperature ?? 0.1,
        });

        const text = result.choices?.[0]?.message?.content ?? '';
        let events: unknown[] = [];
        let labwares: Array<{ labwareId: string; labwareType: string; name: string; deckSlot?: string; reason?: string }> = [];
        const diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; code: string; message: string }> = [];

        try {
          const trimmed = text.trim();
          // 1. Try direct parse
          try {
            const parsed = JSON.parse(trimmed);
            events = Array.isArray(parsed.events) ? parsed.events : (Array.isArray(parsed) ? parsed : []);
            labwares = Array.isArray(parsed.labwares) ? parsed.labwares : [];
            diagnostics.push({ severity: 'info', code: 'REDRAFT_SUCCESS', message: `Generated ${events.length} events and ${labwares.length} labware placements` });
          } catch {
            // 2. Try markdown code blocks
            const codeBlockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
            let codeMatch: RegExpExecArray | null;
            let parsed = false;
            while (!parsed && (codeMatch = codeBlockRegex.exec(trimmed)) !== null) {
              if (codeMatch[1]) {
                try {
                  const blockParsed = JSON.parse(codeMatch[1].trim());
                  events = Array.isArray(blockParsed.events) ? blockParsed.events : (Array.isArray(blockParsed) ? blockParsed : []);
                  labwares = Array.isArray(blockParsed.labwares) ? blockParsed.labwares : [];
                  parsed = true;
                } catch {}
              }
            }
            if (parsed) {
              diagnostics.push({ severity: 'info', code: 'REDRAFT_SUCCESS', message: `Generated ${events.length} events and ${labwares.length} labware placements` });
            } else {
              // 3. Bracket-balanced extraction
              const findBalancedBraces = (src: string): string[] => {
                const results: string[] = [];
                let i = 0;
                while (i < src.length) {
                  const start = src.indexOf('{', i);
                  if (start === -1) break;
                  let depth = 0;
                  let inStr = false;
                  let esc = false;
                  for (let j = start; j < src.length; j++) {
                    const ch = src[j];
                    if (esc) { esc = false; continue; }
                    if (ch === '\\') { esc = inStr; continue; }
                    if (ch === '"') { inStr = !inStr; continue; }
                    if (inStr) continue;
                    if (ch === '{') { depth++; }
                    else if (ch === '}') { depth--; if (depth === 0) { results.push(src.substring(start, j + 1)); i = j + 1; break; } }
                  }
                  if (depth > 0) i = start + 1;
                }
                return results;
              };
              for (const balanced of findBalancedBraces(trimmed)) {
                try {
                  const objParsed = JSON.parse(balanced);
                  events = Array.isArray(objParsed.events) ? objParsed.events : (Array.isArray(objParsed) ? objParsed : []);
                  labwares = Array.isArray(objParsed.labwares) ? objParsed.labwares : [];
                  break;
                } catch {}
              }
              if (events.length > 0) {
                diagnostics.push({ severity: 'info', code: 'REDRAFT_SUCCESS', message: `Generated ${events.length} events and ${labwares.length} labware placements` });
              } else {
                diagnostics.push({ severity: 'warning', code: 'PARSE_FAILED', message: 'Could not parse AI response as JSON events' });
              }
            }
          }
        } catch {
          diagnostics.push({ severity: 'warning', code: 'PARSE_FAILED', message: 'Could not parse AI response as JSON events' });
        }

        return { success: true, events, revisionNumber: previousDraft ? 2 : 1, labwares, diagnostics };
      } catch (err) {
        request.log.error(err, 'Redraft failed');
        reply.status(500);
        return {
          error: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async draft(request, reply) {
      const body = request.body;
      const { candidate, sourceText, config } = body;

      if (!candidate) {
        reply.status(400);
        return {
          error: 'INVALID_REQUEST',
          message: 'candidate is required',
        };
      }

      const orchestrator = orchestratorRef?.current;
      if (orchestrator) {
        const skippedSteps = config?.skippedSteps ?? [];
        const overrides = config?.overrides ?? [];
        const mappings = config?.mappings ?? [];

        const prompt = [
          'Compile this protocol into a sequence of laboratory automation events.',
          '',
          'Protocol candidate:',
          JSON.stringify(candidate, null, 2),
          '',
          'Source text:',
          sourceText?.slice(0, 10000) ?? '(none)',
          '',
          'Config:',
          'Skipped steps:', JSON.stringify(skippedSteps),
          'Overrides:', JSON.stringify(overrides),
          'Labware mappings:', JSON.stringify(mappings),
          '',
          'Generate events for all non-skipped steps, applying the specified overrides and labware mappings.',
        ].join('\n');

        const agentContext: EditorContext = {
          labwares: mappings.map((m) => ({
            labwareId: m.labwareRecordId,
            labwareType: 'unknown',
            name: m.labwareRecordId,
          })),
          eventSummary: { totalEvents: 0, recentEvents: [] },
          vocabPackId: 'default',
          availableVerbs: [],
        };

        try {
          const result: AgentResult = await orchestrator.run({
            prompt,
            context: agentContext,
            forceDraftTool: true,
          });

          const diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; code: string; message: string }> = [];

          if (result.error) {
            diagnostics.push({ severity: 'error', code: 'ORCHESTRATOR_ERROR', message: result.error });
          }
          if (result.notes?.length) {
            result.notes.forEach((note) => diagnostics.push({ severity: 'info', code: 'AGENT_NOTE', message: note }));
          }

          const events: unknown[] = (result.events ?? []).map((evt) => ({
            event_id: evt.eventId,
            event_type: evt.event_type,
            verb: evt.verb,
            details: evt.details,
            materials: evt.materials,
            notes: evt.notes,
            ...(evt.t_offset ? { t_offset: evt.t_offset } : {}),
          }));

          const labwares: Array<{ labwareId: string; labwareType: string; name: string; deckSlot?: string; reason?: string }> = [];
          if (result.labwareAdditions) {
            for (const la of result.labwareAdditions) {
              labwares.push({
                labwareId: la.recordId,
                labwareType: 'unknown',
                name: la.recordId,
                ...(la.deckSlot ? { deckSlot: la.deckSlot } : {}),
                ...(la.reason ? { reason: la.reason } : {}),
              });
            }
          }
          if (result.labwareRequirements) {
            for (const lr of result.labwareRequirements) {
              labwares.push({
                labwareId: lr.classCurie,
                labwareType: lr.classCurie.split(':').pop() ?? 'unknown',
                name: lr.classCurie,
                ...(lr.deckSlot ? { deckSlot: lr.deckSlot } : {}),
                ...(lr.reason ? { reason: lr.reason } : {}),
              });
            }
          }

          if (events.length > 0) {
            diagnostics.push({ severity: 'info', code: 'DRAFT_SUCCESS', message: `Generated ${events.length} events and ${labwares.length} labware placements via agent orchestrator` });
          } else if (!result.error) {
            diagnostics.push({ severity: 'warning', code: 'EMPTY_DRAFT', message: 'Agent returned no events' });
          }

          return { success: true, events, labwares, diagnostics };
        } catch (err) {
          request.log.error(err, 'Draft generation via orchestrator failed');
          reply.status(500);
          return {
            error: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : String(err),
          };
        }
      }

      // Fallback: raw inference call when orchestrator is not available
      if (!inferenceClient) {
        reply.status(503);
        return {
          success: true,
          events: [],
          labwares: [],
          diagnostics: [{ severity: 'error', code: 'AI_UNAVAILABLE', message: 'AI inference is not configured' }],
        };
      }

      const skippedSteps = config?.skippedSteps ?? [];
      const overrides = config?.overrides ?? [];
      const mappings = config?.mappings ?? [];

      const prompt = [
        'You are compiling a protocol into an event graph for a laboratory automation system.',
        '',
        'Generate a sequence of events (plate operations) from the protocol steps below.',
        'Skip any steps listed in skippedSteps.',
        'Apply any quantity overrides specified in overrides.',
        'Use the labware mappings specified in mappings for deck positions.',
        '',
        'Protocol candidate:',
        JSON.stringify(candidate, null, 2),
        '',
        'Source text:',
        sourceText?.slice(0, 10000) ?? '(none)',
        '',
        'Config:',
        'Skipped steps:', JSON.stringify(skippedSteps),
        'Overrides:', JSON.stringify(overrides),
        'Labware mappings:', JSON.stringify(mappings),
        '',
        'Return a JSON object with this structure:',
        JSON.stringify({ events: [], labwares: [] }, null, 2),
        '',
        'Each event should have: event_id, event_type, details (with wells, volume, etc.).',
        'Event types: add_material, transfer, multi_dispense, mix, wash, incubate, read, centrifuge, harvest, other.',
      ].join('\n');

      try {
        const result = await inferenceClient.complete({
          model: inferenceConfig!.model,
          messages: [{ role: 'user' as const, content: prompt }],
          max_tokens: 4096,
          temperature: inferenceConfig?.temperature ?? 0.1,
        });

        const text = result.choices?.[0]?.message?.content ?? '';
        let events: unknown[] = [];
        let labwares: Array<{ labwareId: string; labwareType: string; name: string; deckSlot?: string; reason?: string }> = [];
        const diagnostics: Array<{ severity: 'info' | 'warning' | 'error'; code: string; message: string }> = [];

        // Bracket-balanced extraction (same pattern as redraft)
        function findBalancedBraces(src: string): string[] {
          const results: string[] = [];
          let i = 0;
          while (i < src.length) {
            const start = src.indexOf('{', i);
            if (start === -1) break;
            let depth = 0;
            let inString = false;
            let escape = false;
            for (let j = start; j < src.length; j++) {
              const ch = src[j];
              if (escape) { escape = false; continue; }
              if (ch === '\\') { escape = inString; continue; }
              if (ch === '"') { inString = !inString; continue; }
              if (inString) continue;
              if (ch === '{') { depth++; }
              else if (ch === '}') { depth--; if (depth === 0) { results.push(src.substring(start, j + 1)); i = j + 1; break; } }
            }
            if (depth > 0) i = start + 1;
          }
          return results;
        }

        try {
          const trimmed = text.trim();
          // 1. Try direct parse
          try {
            const parsed = JSON.parse(trimmed);
            events = Array.isArray(parsed.events) ? parsed.events : [];
            labwares = Array.isArray(parsed.labwares) ? parsed.labwares : [];
            diagnostics.push({ severity: 'info', code: 'DRAFT_SUCCESS', message: `Generated ${events.length} events and ${labwares.length} labware placements` });
          } catch {
            // 2. Try markdown code blocks
            const codeBlockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
            let codeMatch: RegExpExecArray | null;
            let parsed = false;
            while (!parsed && (codeMatch = codeBlockRegex.exec(trimmed)) !== null) {
              if (codeMatch[1]) {
                try {
                  const blockParsed = JSON.parse(codeMatch[1].trim());
                  events = Array.isArray(blockParsed.events) ? blockParsed.events : [];
                  labwares = Array.isArray(blockParsed.labwares) ? blockParsed.labwares : [];
                  parsed = true;
                } catch {}
              }
            }
            if (!parsed) {
              // 3. Bracket-balanced extraction
              for (const balanced of findBalancedBraces(trimmed)) {
                try {
                  const objParsed = JSON.parse(balanced);
                  events = Array.isArray(objParsed.events) ? objParsed.events : [];
                  labwares = Array.isArray(objParsed.labwares) ? objParsed.labwares : [];
                  break;
                } catch {}
              }
            }
            if (events.length > 0) {
              diagnostics.push({ severity: 'info', code: 'DRAFT_SUCCESS', message: `Generated ${events.length} events and ${labwares.length} labware placements` });
            } else {
              diagnostics.push({ severity: 'warning', code: 'PARSE_FAILED', message: 'Could not parse AI response as JSON events' });
            }
          }
        } catch {
          diagnostics.push({ severity: 'warning', code: 'PARSE_FAILED', message: 'Could not parse AI response' });
        }

        return { success: true, events, labwares, diagnostics };
      } catch (err) {
        request.log.error(err, 'Draft generation failed');
        reply.status(500);
        return {
          error: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },

    async promote(request, reply) {
      const body = request.body;

      if (!body.events || !Array.isArray(body.events) || body.events.length === 0) {
        reply.status(400);
        return {
          error: 'INVALID_REQUEST',
          message: 'events is required and must be a non-empty array',
          success: false,
          recordId: '',
          eventCount: 0,
        };
      }

      const draftResult: VendorProtocolEventGraphDraftResult = {
        kind: 'vendor-protocol-event-graph-draft',
        sourceProtocolRef: {
          documentId: body.documentId || `DOC-${Date.now()}`,
          title: (body.candidate?.title as string) || 'Untitled Protocol',
        },
        eventGraph: {
          kind: 'event-graph',
          id: `EVG-${Date.now()}`,
          name: (body.candidate?.title as string) || 'Untitled Protocol',
          description: (body.candidate?.scope as string) || '',
          status: 'draft',
          sourceProtocolRef: {
            documentId: body.documentId || `DOC-${Date.now()}`,
            title: (body.candidate?.title as string) || 'Untitled Protocol',
          },
          events: body.events as PlateEventPrimitive[],
          labwares: (body.labwares || []).map((lw: { labwareId?: string; labwareType?: string; name?: string; deckSlot?: string }, i: number) => ({
            labwareId: lw.labwareId || `lw-${i}`,
            labwareType: lw.labwareType || 'unknown',
            name: lw.name || `Labware ${i}`,
            ...(lw.deckSlot ? { deckSlot: lw.deckSlot } : {}),
          })),
          tags: ['vendor-protocol', 'standalone-builder'],
        },
        candidateSummary: {
          stepCount: 0,
          materialCount: 0,
          labwareCount: (body.labwares || []).length,
          equipmentCount: 0,
        },
        compileStatus: 'complete',
        compilePrompt: body.sourceText ? `Source: ${body.sourceText.slice(0, 200)}` : '',
      };

      try {
        const result = await promoteVendorProtocolEventGraph({
          workspaceRoot,...(store?{store}:{}),
          draft: draftResult,
          allowIncompleteCompile: true,
          allowEmptyEvents: false,
        });

        if (result.status === 'promoted') {
          return {
            success: true,
            recordId: result.recordId,
            eventCount: body.events.length,
            ...(result.outputPath ? { outputPath: result.outputPath } : {}),
          };
        }

        // blocked
        const firstBlocker = result.blockers[0];
        reply.status(400);
        return {
          success: false,
          recordId: result.recordId,
          eventCount: 0,
          error: firstBlocker?.code || 'PROMOTION_BLOCKED',
          message: firstBlocker?.message || 'Promotion was blocked',
        };
      } catch (err) {
        request.log.error(err, 'Promotion failed');
        reply.status(500);
        return {
          error: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : String(err),
          success: false,
          recordId: '',
          eventCount: 0,
        };
      }
    },

    async exportProtocol(request, reply) {
      const body = request.body;

      if (!body.events || !Array.isArray(body.events)) {
        reply.status(400);
        return {
          error: 'INVALID_REQUEST',
          message: 'events is required and must be an array',
          success: false,
          record: {},
        };
      }

      const record: Record<string, unknown> = {
        kind: 'event-graph',
        id: `EVG-${Date.now()}`,
        name: (body.candidate?.title as string) || 'Untitled Protocol',
        description: (body.candidate?.scope as string) || '',
        status: 'draft',
        events: body.events,
        labwares: (body.labwares || []).map((lw: unknown, i: number) => {
          const obj = lw as Record<string, unknown>;
          return {
            labwareId: (obj.labwareId as string) || `lw-${i}`,
            labwareType: (obj.labwareType as string) || 'unknown',
            name: (obj.name as string) || `Labware ${i}`,
            ...(obj.deckSlot ? { deckSlot: obj.deckSlot } : {}),
          };
        }),
        tags: ['vendor-protocol', 'standalone-builder'],
        exportedAt: new Date().toISOString(),
      };

      return { success: true, record };
    },

    async fetchPdfText(request, reply) {
      const { url } = request.body;

      if (!url || typeof url !== 'string' || url.trim().length === 0) {
        reply.status(400);
        return {
          error: 'MISSING_URL',
          message: 'url is required and must be a non-empty string',
        } as unknown as ApiError;
      }

      // Validate URL format
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          reply.status(400);
          return {
            error: 'INVALID_URL',
            message: 'URL must start with http:// or https://',
          } as unknown as ApiError;
        }
      } catch {
        reply.status(400);
        return {
          error: 'INVALID_URL',
          message: 'Please enter a valid URL',
        } as unknown as ApiError;
      }

      try {
        // Use Node built-in fetch (available in Node 18+)
        const resp = await fetch(url);
        if (!resp.ok) {
          reply.status(400);
          return {
            error: 'FETCH_FAILED',
            message: `Failed to fetch PDF: ${resp.status} ${resp.statusText}`,
          } as unknown as ApiError;
        }

        const arrayBuffer = await resp.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        // Use pdf-parse (already installed in server package.json)
        const { PDFParse } = await import('pdf-parse');
        const parser = new PDFParse({ data: buffer });
        const textResult = await parser.getText();
        const text = textResult.text ?? '';
        const pageCount = textResult.pages.length;
        return { text, pageCount };
      } catch (err) {
        request.log.error(err, 'PDF fetch/parse failed');
        reply.status(500);
        return {
          error: 'FETCH_ERROR',
          message: err instanceof Error ? err.message : String(err),
        } as unknown as ApiError;
      }
    },

    async deriveFromRun(request, reply) {
      const { runId, title, purpose, notes } = request.body;

      if (!runId || typeof runId !== 'string' || runId.trim().length === 0) {
        reply.status(400);
        return {
          error: 'INVALID_REQUEST',
          message: 'runId is required and must be a non-empty string',
        } as unknown as ApiError;
      }

      if (!title || typeof title !== 'string' || title.trim().length === 0) {
        reply.status(400);
        return {
          error: 'INVALID_REQUEST',
          message: 'title is required and must be a non-empty string',
        } as unknown as ApiError;
      }

      const recordId = `PRT-derive-${runId.slice(-6)}-${Date.now().toString(36).slice(-4)}`;
      const evolvedAt = new Date().toISOString();

      const protocol = {
        kind: 'protocol' as const,
        recordId,
        title: title.trim(),
        ...(purpose ? { purpose: purpose.trim() } : {}),
        ...(notes ? { notes: notes.trim() } : {}),
        source: {
          type: 'derived' as const,
          ref: { kind: 'record' as const, type: 'run' as const, id: runId },
        },
        evolvedFrom: [
          {
            sourceType: 'run' as const,
            sourceRef: { kind: 'record' as const, type: 'run' as const, id: runId },
            reason: 'Protocol derived from execution run',
            evolvedAt,
          },
        ],
        state: 'draft' as const,
        steps: [],
      };

      return {
        success: true,
        protocol,
        message: `Protocol derived from run ${runId}`,
      };
    },
  };
}
