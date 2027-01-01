import { jsonTextRequest } from './jsonTextRequest.js';
import { taskInferenceSignal } from './taskInference.js';
import { captureRequest, captureUsage } from './promptInspection.js';
/**
 * Thin OpenAI-compatible HTTP client for LLM inference.
 *
 * Uses native fetch — no SDK dependency. Supports local OpenAI-compatible
 * endpoints and OpenRouter's provider-specific reasoning/tool conventions.
 */

import type { InferenceConfig } from '../config/types.js';
import type {
  InferenceClient,
  CompletionRequest,
  CompletionResponse,
  StreamChunk,
} from './types.js';

function firstText(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }
  return null;
}

function normalizeReasoningContent(response: CompletionResponse): CompletionResponse {
  for (const choice of response.choices ?? []) {
    const message = choice.message as typeof choice.message & Record<string, unknown>;
    if (typeof message.content === 'string' && message.content.trim().length > 0) continue;
    const fallback = firstText(message.reasoning, message.reasoning_content);
    if (fallback) {
      message.content = fallback;
    }
  }
  return response;
}

function normalizeReasoningDelta(chunk: StreamChunk): StreamChunk {
  // W2-89 g2b-3 — THE CHANNEL BOUNDARY. This used to FOLD a reasoning-only
  // delta into `content` so blocking callers see text. On the STREAM path
  // that fold put hidden chain-of-thought on the ANSWER channel: the
  // orchestrator streams `content` as `text_delta` and the chat bubble
  // rendered the model's internal reasoning verbatim (gate 2026-10-11_0110-
  // g2b, every turn). The three other streaming consumers (FoundryCoderPatch,
  // EventEditorFixHandlers, ProtocolBuilderHandlers) each had to defensively
  // SKIP that echo — the merge was the anomaly, not the consumers.
  // Rule: on the stream path reasoning STAYS on the reasoning fields;
  // `content` is never synthesized from reasoning. The blocking complete()
  // path keeps its fallback (normalizeReasoningContent) for callers that
  // only read content.
  return chunk;
}

/**
 * Create an inference client for the given config. Qualification can observe the
 * exact JSON sent on each HTTP attempt. Request headers never enter the observer.
 */
export function createInferenceClient(
  config: InferenceConfig,
  options?: { observeRequest?: (serializedBody: string) => void },
): InferenceClient {
  const {
    apiKey,
    timeoutMs = 120_000,
    // Streaming: a long generation is NORMAL, silence is the failure. The old
    // code armed one timer for the whole request, so a healthy chunk that
    // needed more than `timeoutMs` was killed mid-stream ("Inference stream
    // timeout after 120000ms") — which is what a large vendor PDF hit on its
    // second chunk. The idle timer resets on every byte the server sends.
    streamIdleTimeoutMs = 300_000,
    streamMaxMs,
    enableThinking,
    // WIRE-TEMP-1: the declared config temperature (e.g. the scientist-intent
    // one-shot's `temperature: 0`) used to be silently dropped — the body was
    // built from request fields only, so the call ran at the serving stack's
    // default sampling. Capture it here; normalizeRequest forwards it.
    temperature,
  } = config;
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const isOpenRouter = new URL(baseUrl).hostname === 'openrouter.ai';

  // Build common headers
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  // Normalize max_tokens → max_completion_tokens for newer OpenAI models
  // (gpt-4o, gpt-5.x, o-series require max_completion_tokens).
  // Local/OpenAI-compatible requests retain max_completion_tokens; OpenRouter
  // uses its documented max_tokens field and unified reasoning controls.
  //
  // Forward enableThinking as `enable_thinking` inside chat_template_kwargs
  // (Qwen3+ template control). Request-level values win on key collision so
  // callers can override per-call if needed.
  //
  // WIRE-TEMP-1: the same ??-precedence forwards the declared config temperature
  // into the body when the request itself does not set one (request-level wins,
  // mirroring `requestEnableThinking ?? enableThinking` below). A value absent
  // on BOTH sides stays absent — never an explicit `temperature: undefined`
  // (exactOptionalPropertyTypes is on for the backend).
  function normalizeRequest(req: CompletionRequest, downgradeInfo?: Record<string, unknown>): Record<string, unknown> {
    const wire = config.supportsJsonObject === false && req.response_format?.type === 'json_object'
      ? jsonTextRequest(req) : req;
    const { max_tokens, chat_template_kwargs, enableThinking: requestEnableThinking, ...rest } = wire;
    const effectiveEnableThinking = requestEnableThinking ?? enableThinking;
    const effectiveTemperature = rest.temperature ?? temperature;
    if (isOpenRouter) {
      const { cache_key: _key, cache_prompt: _cache, id_slot: _slot, reasoning, ...cloud } = rest;
      const thinking = requestEnableThinking ?? (typeof chat_template_kwargs?.enable_thinking === 'boolean' ? chat_template_kwargs.enable_thinking : enableThinking);
      const body: Record<string, unknown> = {
        ...cloud,
        ...(max_tokens != null ? { max_tokens } : {}),
        ...(effectiveTemperature !== undefined ? { temperature: effectiveTemperature } : {}),
        ...((thinking !== undefined || reasoning) ? { reasoning: { ...(thinking !== undefined ? { enabled: thinking } : {}), ...reasoning } } : {}),
      };
      // Alibaba's Qwen routes cannot force a tool while thinking (often on by default).
      // Preserve thinking and restrict a named choice to that tool; the caller still validates its result.
      if (/^qwen\//i.test(req.model) && (reasoning?.enabled ?? thinking) !== false && allowAutomaticToolChoice(body)) {
        console.warn(`[inference] tool_choice downgraded to 'auto' for ${req.model} (qwen-thinking)`);
        if (downgradeInfo) downgradeInfo.reason = 'qwen-thinking';
      }
      return body;
    }

    const mergedKwargs =
      effectiveEnableThinking !== undefined
        ? { enable_thinking: effectiveEnableThinking, ...(chat_template_kwargs ?? {}) }
        : chat_template_kwargs;
    return {
      ...rest,
      ...(max_tokens != null ? { max_completion_tokens: max_tokens } : {}),
      ...(effectiveTemperature !== undefined ? { temperature: effectiveTemperature } : {}),
      ...(mergedKwargs ? { chat_template_kwargs: mergedKwargs } : {}),
    };
  }


  function allowAutomaticToolChoice(body: Record<string, unknown>): boolean {
    const choice = body.tool_choice;
    if (choice !== 'required' && (!choice || typeof choice !== 'object')) return false;
    if (typeof choice === 'object') {
      const name = (choice as {function?: {name?: string}}).function?.name;
      const tools = body.tools as CompletionRequest['tools'];
      const selected = tools?.filter(tool => tool.function.name === name);
      if (!selected?.length) throw new Error('The requested inference tool is not in the supplied tool list.');
      body.tools = selected;
    }
    body.tool_choice = 'auto';
    return true;
  }

  async function fetchCompletion(request: CompletionRequest, stream: boolean, signal: AbortSignal, downgradeInfo?: Record<string, unknown>): Promise<Response> {
    const task = taskInferenceSignal();
    if (task) signal = AbortSignal.any([signal, task]);
    const body = { ...normalizeRequest(request, downgradeInfo), ...(stream ? {stream:true,stream_options:{include_usage:true}} : {}) };
    for (let attempt=0; attempt<2; attempt++) {
      const serialized = JSON.stringify(body);
      options?.observeRequest?.(serialized);
      if (!isOpenRouter) captureRequest(request,serialized);
      signal.throwIfAborted();
      const response = await fetch(`${baseUrl}/chat/completions`, {method:'POST', headers, body:serialized, signal});
      if (response.ok) return response;
      const detail = await response.text();
      // Provider routing can change. Retry this specific rejected combination once,
      // before any generated output or tool execution, without disabling reasoning.
      if (isOpenRouter && attempt===0 && response.status===400 && /tool_choice/i.test(detail)
        && /thinking|reasoning/i.test(detail) && /not support|unsupported|not allowed|cannot|incompatible/i.test(detail)
        && allowAutomaticToolChoice(body)) {
        console.warn(`[inference] tool_choice downgraded to 'auto' for ${request.model} (provider-400-tool-choice)`);
        if (downgradeInfo) downgradeInfo.reason = 'provider-400-tool-choice';
        continue;
      }
      throw new Error(`Inference error ${response.status}: ${detail}`);
    }
    throw new Error('Inference compatibility retry failed.');
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function completeOnce(request: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const downgradeInfo: Record<string, unknown> = {};

    try {
      const res = await fetchCompletion(request, false, signal ? AbortSignal.any([controller.signal, signal]) : controller.signal, downgradeInfo);

      const response = await res.json() as CompletionResponse & {error?: unknown};
      if(response.error)throw new Error(`Inference response error: ${JSON.stringify(response.error)}`);
      captureUsage(request,response.usage?.prompt_tokens);
      const normalized = normalizeReasoningContent(response);
      if ('reason' in downgradeInfo) {
        return {
          ...normalized,
          toolChoiceDowngraded: { reason: downgradeInfo.reason as 'qwen-thinking' | 'provider-400-tool-choice', model: request.model },
        };
      }
      return normalized;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error(`Inference timeout after ${timeoutMs}ms`);
      }
      if (err instanceof TypeError && err.message === 'fetch failed') {
        // vLLM may reject large requests or drop connections silently.
        const requestStr = JSON.stringify(normalizeRequest(request));
        throw new Error(
          `Inference fetch failed to ${baseUrl}/chat/completions ("fetch failed", ` +
          `${requestStr.length} bytes).  Usually means the server rejected the connection, ` +
          `returned an invalid or incomplete response, or the request body exceeded server limits.`,
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // Cache the read-only catalogue for this configured client. A model/profile
  // switch constructs a new client; unavailable metadata never blocks inference.
  let modelCatalogue: Promise<Array<{ id?: string; top_provider?: { max_completion_tokens?: number }; max_completion_tokens?: number }>> | undefined;
  return {
    async getModelOutputLimit(model: string): Promise<number | undefined> {
      modelCatalogue ??= (async () => {
        try {
          const response = await fetch(`${baseUrl}/models`, { headers, signal: AbortSignal.timeout(timeoutMs) });
          if (!response.ok) return [];
          const body = await response.json() as { data?: unknown };
          return Array.isArray(body.data) ? body.data : [];
        } catch { return []; }
      })();
      const entry = (await modelCatalogue).find(item => item?.id === model);
      const limit = entry?.top_provider?.max_completion_tokens ?? entry?.max_completion_tokens;
      return typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0 ? limit : undefined;
    },
    async complete(request: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
      const maxRetries = 3;
      let lastError: Error | null = null;

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          signal?.throwIfAborted();
          return await completeOnce(request, signal);
        } catch (err) {
          taskInferenceSignal()?.throwIfAborted();
          lastError = err instanceof Error ? err : new Error(String(err));
          // Only retry on transient network errors (fetch failed, ECONNRESET, etc.)
          const isTransient =
            lastError.message.includes('fetch failed') ||
            lastError.message.includes('ECONNRESET') ||
            lastError.message.includes('ECONNREFUSED') ||
            lastError.message.includes('socket hang up');
          if (signal || !isTransient || attempt >= maxRetries) throw lastError;
          // Exponential backoff: 2s, 4s, 8s
          const delay = Math.min(2000 * Math.pow(2, attempt - 1), 15000);
          console.warn(`Inference retry ${attempt}/${maxRetries} after ${delay}ms: ${lastError.message}`);
          await sleep(delay);
        }
      }

      throw lastError!;
    },

    async *completeStream(request: CompletionRequest): AsyncIterable<StreamChunk> {
      const controller = new AbortController();
      // Idle (stall) timer, re-armed on every received chunk; plus an optional
      // hard ceiling for callers that want one.
      let abortReason: 'idle' | 'max' | null = null;
      let idleTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        abortReason = 'idle';
        controller.abort();
      }, streamIdleTimeoutMs);
      const armIdle = (): void => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          abortReason = 'idle';
          controller.abort();
        }, streamIdleTimeoutMs);
      };
      const maxTimer =
        typeof streamMaxMs === 'number' && streamMaxMs > 0
          ? setTimeout(() => {
              abortReason = 'max';
              controller.abort();
            }, streamMaxMs)
          : null;

      try {
        // Streaming: log downgrade but do not attach to chunks (no chunk field).
        const streamDowngradeInfo: Record<string, unknown> = {};
        const res = await fetchCompletion(request, true, controller.signal, streamDowngradeInfo);

        if (!res.body) {
          throw new Error('No response body for streaming');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          // Data arrived: the stream is alive, so the stall clock starts over.
          armIdle();

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          // Keep incomplete last line in buffer
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || !trimmed.startsWith('data: ')) continue;
            const data = trimmed.slice(6);
            if (data === '[DONE]') return;

            let parsed: StreamChunk & {error?: unknown};
            try { parsed = JSON.parse(data); } catch { continue; }
            // OpenRouter may report provider failures inside an HTTP 200 SSE stream.
            // Do not swallow them as malformed chunks or pass them off as an empty answer.
            if (parsed.error) throw new Error(`Inference stream error: ${JSON.stringify(parsed.error)}`);
            if (parsed.usage) captureUsage(request,parsed.usage.prompt_tokens);
            taskInferenceSignal()?.throwIfAborted();
            yield normalizeReasoningDelta(parsed);
          }
        }
      } catch (err) {
        taskInferenceSignal()?.throwIfAborted();
        if (err instanceof DOMException && err.name === 'AbortError') {
          if (abortReason === 'max') {
            throw new Error(`Inference stream exceeded the configured maximum ${streamMaxMs}ms`);
          }
          throw new Error(
            `Inference stream stalled: no data for ${streamIdleTimeoutMs}ms (raise streamIdleTimeoutMs if the model legitimately takes longer to start)`,
          );
        }
        throw err;
      } finally {
        // Early generator return must release the inference slot, even mid-stream.
        controller.abort();
        if (idleTimer) clearTimeout(idleTimer);
        if (maxTimer) clearTimeout(maxTimer);
      }
    },
  };
}

/**
 * Test whether the inference endpoint is reachable.
 * Sends a lightweight GET /v1/models request.
 */
export async function testInferenceEndpoint(
  baseUrl: string,
  apiKey?: string,
): Promise<{ available: boolean; model?: string; error?: string }> {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  const modelsResult = await listInferenceModels(normalizedBaseUrl, apiKey);
  if (!modelsResult.available) {
    const unavailable: { available: boolean; model?: string; error?: string } = {
      available: false,
    };
    if (modelsResult.error) unavailable.error = modelsResult.error;
    return unavailable;
  }
  const available: { available: boolean; model?: string; error?: string } = {
    available: true,
  };
  const firstModel = modelsResult.models[0];
  if (firstModel) available.model = firstModel;
  return available;
}

/**
 * Fetch available model IDs from an OpenAI-compatible endpoint.
 */
export async function listInferenceModels(
  baseUrl: string,
  apiKey?: string,
): Promise<{ available: boolean; models: string[]; error?: string }> {
  try {
    const reqHeaders: Record<string, string> = {};
    if (apiKey) {
      reqHeaders['Authorization'] = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);

    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: reqHeaders,
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return {
          available: false,
          models: [],
          error: body ? `HTTP ${res.status}: ${body}` : `HTTP ${res.status}`,
        };
      }

      // Two shapes are common: OpenAI's { data: [{ id }] } and the
      // { models: [{ name|model }] } that Ollama and llama.cpp servers answer
      // with. Reading only the first made a working local server look wrong
      // ("Model X not returned by provider /models list") in the settings test.
      const json = (await res.json()) as {
        data?: Array<{ id?: string }>;
        models?: Array<{ id?: string; name?: string; model?: string }>;
      };
      const ids = [
        ...(json.data ?? []).map((entry) => entry.id),
        ...(json.models ?? []).map((entry) => entry.id ?? entry.name ?? entry.model),
      ];
      const models = [...new Set(ids)].filter(
        (id): id is string => typeof id === 'string' && id.length > 0,
      );
      return { available: true, models };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      available: false,
      models: [],
      error: describeFetchError(err, baseUrl),
    };
  }
}

function describeFetchError(err: unknown, baseUrl: string): string {
  if (!(err instanceof Error)) return String(err);
  // Node's undici fetch wraps the real reason in err.cause. Surface it so
  // the UI doesn't just show an opaque "fetch failed".
  const cause = (err as Error & { cause?: unknown }).cause;
  const causeMessage =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'object' && cause && 'code' in cause
        ? String((cause as { code?: unknown }).code)
        : cause != null
          ? String(cause)
          : undefined;
  if (err.name === 'AbortError') {
    return `Timed out connecting to ${baseUrl}/models (5s)`;
  }
  const parts = [`${err.message} (${baseUrl}/models)`];
  if (causeMessage && causeMessage !== err.message) {
    parts.push(`cause: ${causeMessage}`);
  }
  return parts.join(' — ');
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}
