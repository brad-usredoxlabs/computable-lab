import type { InferenceClient, CompletionRequest } from '../ai/types.js';
import type { InferenceConfig } from '../config/types.js';
import type { SchemaRegistry } from '../schema/SchemaRegistry.js';
import type { ValidationResult } from '../types/common.js';
import type { ProtocolCandidate } from './vendor-protocol/types.js';
import { VPC_SCHEMA_ID } from './vendor-protocol/VendorProtocolCandidateService.js';
import { extractJsonObject } from '../extract/OpenAICompatibleExtractor.js';
import { loadExtractionPrompt } from '../extract/prompts/loader.js';
import { resolveThinkingLevel } from '../ai/thinkingLevels.js';
import { bindSourceAxes, validateSourceAnnotations, type SourcePage } from './ProtocolWorkbenchProjection.js';
import { completionText } from '../ai/completionText.js';
import { schemaContext } from '../extract/prompts/schemaContext.js';

export interface SourceDocument {
  id: string;
  title: string;
  fileName: string;
  pages: SourcePage[];
}
export async function extractSourceFamily(deps: {
  client: InferenceClient;
  inference: InferenceConfig;
  schemas: SchemaRegistry;
  validate: (data: unknown, schema: string) => ValidationResult;
}, source: SourceDocument): Promise<ProtocolCandidate> {
  const level = resolveThinkingLevel(deps.inference.thinkingLevels, undefined, deps.inference.defaultThinkingLevel);
  if (!level.ok) throw new Error(level.error);
  const prompt = loadExtractionPrompt('protocol-source-family');
  const schema = schemaContext(deps.schemas, prompt.metadata.schema_refs ?? []);
  const request: CompletionRequest = {
    ...level.resolved.params,
    model: deps.inference.model,
    response_format: { type: 'json_object' },
    ...(deps.inference.maxTokens !== undefined ? { max_tokens: deps.inference.maxTokens } : {}),
    ...(deps.inference.temperature !== undefined ? { temperature: deps.inference.temperature } : {}),
    messages: [
      { role: 'system', content: `${prompt.body}\n\nJSON Schemas:\n${JSON.stringify(schema)}` },
      { role: 'user', content: JSON.stringify({ source: { documentId: source.id, filename: source.fileName, pageCount: source.pages.length, title: source.title }, pages: source.pages }) },
    ],
  };
  let failure = 'Source extraction returned no valid candidate';
  for (let attempt = 0; attempt < (prompt.metadata.max_attempts ?? 1); attempt++) {
    const result = await completionText(deps.client, request, deps.inference, `Source extraction · attempt ${attempt+1}`);
    if (result.finishReason === 'length') throw new Error('Source extraction was truncated. Increase the configured token budget and retry.');
    try {
      const json = extractJsonObject(result.content);
      if (!json) throw new Error('Source extraction returned no complete JSON object');
      const raw = JSON.parse(json) as ProtocolCandidate;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected a candidate object');
      raw.source = { documentId: source.id, filename: source.fileName, pageCount: source.pages.length, title: source.title };
      raw.title = source.title;
      const validation = deps.validate(raw, VPC_SCHEMA_ID);
      if (!validation.valid) throw new Error(`Candidate schema: ${JSON.stringify(validation.errors?.slice(0, 24))}`);
      const errors = validateSourceAnnotations(raw, source.pages);
      if (errors.length) throw new Error(errors.slice(0, 12).join('; '));
      return bindSourceAxes(raw);
    } catch (error) {
      failure = error instanceof Error ? error.message : 'Candidate validation failed';
      result.diagnostic?.(failure);
      request.messages.push({ role: 'assistant', content: result.content }, { role: 'user', content: `The candidate was refused before any write. Correct these validation findings and return the COMPLETE candidate, preserving all source alternatives and copying exact quotations from the supplied pages. Do not invent missing facts.\n${failure}` });
    }
  }
  throw new Error(`Source extraction could not be validated: ${failure}`);
}
