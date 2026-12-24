import { createHash, randomUUID } from 'node:crypto';
import type { InferenceConfig } from '../../config/types.js';
import type { CompletionRequest, ConversationHistoryMessage, InferenceClient } from '../types.js';
import type { WarmPrefix } from './PromptWarmupManager.js';

export const committedChat = Symbol('authorized committed chat');
export interface ChatScope {
  controller?: import('../../agent-runtime/UniversalController.js').ControllerWorkspace;
  // Supplied only by the authorized task runtime, never from browser JSON.
  reads?: import('../discoveryReads.js').DiscoveryReads;
  job?: import('../inferenceJob.js').JobBinding;
  taskId?: string;
  questionIds?: string[];
  actor: string;
  conversationId: string;
  access: string;
  history: ConversationHistoryMessage[];
  workspace?: string;
  hasCommittedTurns?: boolean;
  records?: Pick<import('../../store/types.js').RecordStore, 'list'>;
}
export interface WarmRef {
  conversationId: string;
  revision: number;
  thinking?: boolean;
}
type Prepared = { scope: ChatScope; prefix: WarmPrefix; userPrefix?: string };
type Job = {
  actor: string;
  revision: number;
  thinking: boolean;
  state: 'pending' | 'warming' | 'prefilled';
  abort: AbortController;
  timer?: NodeJS.Timeout;
  hash?: string;
  expires: number;
  cachedTokens?: number;
  promptTokens?: number;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// The qualified PolyStrata backend exposes one resident slot, a template and measured reuse.
// Other providers continue to receive the normal request and manage their own caches.
export async function verifiedChatBackend(config: InferenceConfig): Promise<string | undefined> {
  if (config.provider !== 'openai-compatible') return;
  const url = new URL(config.baseUrl);
  if (url.hostname === 'openrouter.ai' || url.hostname === 'api.openai.com') return;
  try {
    const response = await fetch(new URL('/props', url), {
      signal: AbortSignal.timeout(2500),
      headers: config.apiKey ? { Authorization: 'Bearer ' + config.apiKey } : {},
      redirect: 'error',
    });
    if (!response.ok) return;
    const p = (await response.json()) as Record<string, unknown> | null;
    if (!p) return;
    if (
      typeof p.build_info === 'string' &&
      /^PolyStrata 0\.1\.66(?:\s|$)/.test(p.build_info) &&
      p.total_slots === 1 &&
      p.model_alias === config.model &&
      typeof p.chat_template === 'string' &&
      p.chat_template.length
    )
      return digest([
        config.provider,
        config.baseUrl,
        config.model,
        config.enableThinking,
        p.build_info,
        p.chat_template,
      ]);
  } catch {
    /* Unsupported or offline. Interactive inference has its own availability checks. */
  }
  return undefined;
}

export class ChatWarmup {
  private epoch = randomUUID();
  private jobs = new Map<string, Job>();
  private running: Job | undefined;
  private residentHash: string | undefined;
  private actorLeases = new Map<string, { id: string; expires: number }>();
  private lease(actor: string) {
    const now = Date.now(),
      previous = this.actorLeases.get(actor);
    this.actorLeases.delete(actor);
    if (this.actorLeases.size >= 128) this.actorLeases.delete(this.actorLeases.keys().next().value!);
    const id = previous && previous.expires > now ? previous.id : randomUUID();
    this.actorLeases.set(actor, { id, expires: now + 300_000 });
    return id;
  }
  private closed = false;
  constructor(
    private readonly client: InferenceClient,
    private readonly model: string,
    private readonly backend: string,
    private readonly debounceMs: number,
    private readonly busy: () => boolean,
    readonly backendCurrent: () => Promise<boolean> = async () => true,
  ) {}

  affinity(scope: ChatScope, prefix: WarmPrefix, thinking?: boolean) {
    return (
      'chat-' +
      digest([
        this.epoch,
        this.backend,
        scope.actor,
        this.lease(scope.actor),
        scope.conversationId,
        scope.access,
        scope.workspace,
        thinking ?? null,
        prefix.tools,
        prefix.tool_choice,
        prefix.messages[0],
      ])
    );
  }

  private remove(key: string, job: Job) {
    clearTimeout(job.timer);
    job.abort.abort();
    if (this.jobs.get(key) === job) this.jobs.delete(key);
  }
  // Called synchronously when any interactive inference starts. Send never awaits a warm.
  interrupt() {
    this.residentHash = undefined;
    for (const [id, job] of this.jobs) this.remove(id, job);
  }
  logout(actor: string) {
    this.actorLeases.delete(actor);
    for (const [id, job] of this.jobs)
      if (job.actor === actor) {
        if (job.hash === this.residentHash) this.residentHash = undefined;
        this.remove(id, job);
      }
  }
  invalidate() {
    this.residentHash = undefined;
    this.actorLeases.clear();
    this.epoch = randomUUID();
    for (const [id, job] of this.jobs) this.remove(id, job);
  }
  close() {
    this.closed = true;
    this.invalidate();
  }

  private key(actor: string, ref: WarmRef) {
    return digest([actor, ref.conversationId]);
  }
  cancel(actor: string, ref: WarmRef) {
    const key = this.key(actor, ref),
      job = this.jobs.get(key);
    if (job?.revision === ref.revision && job.thinking === !!ref.thinking) this.remove(key, job);
  }
  private trim() {
    for (const [id, job] of this.jobs) if (job.expires <= Date.now()) this.remove(id, job);
    if (this.jobs.size >= 64) {
      const oldest = this.jobs.entries().next().value;
      if (oldest) this.remove(...oldest);
    }
  }
  schedule(actor: string, ref: WarmRef, prepare: () => Promise<Prepared>) {
    if (this.closed) return;
    this.trim();
    const key = this.key(actor, ref),
      old = this.jobs.get(key);
    if (
      old &&
      (old.revision > ref.revision ||
        (old.revision === ref.revision && old.thinking === !!ref.thinking && old.state !== 'prefilled'))
    )
      return;
    const lastHash = old?.hash;
    if (old) this.remove(key, old);
    const job: Job = {
      actor,
      revision: ref.revision,
      thinking: !!ref.thinking,
      state: 'pending',
      abort: new AbortController(),
      expires: Date.now() + 300_000,
    };
    this.jobs.set(key, job);
    const run = async () => {
      delete job.timer;
      if (job.abort.signal.aborted) return;
      if (job.expires <= Date.now()) {
        this.remove(key, job);
        return;
      }
      if (this.busy() || this.running) {
        queue(250);
        return;
      }
      this.running = job;
      try {
        const { scope, prefix, userPrefix = '' } = await prepare();
        if (
          job.abort.signal.aborted ||
          this.busy() ||
          scope.actor !== actor ||
          scope.conversationId !== ref.conversationId
        )
          return;
        const cache_key = this.affinity(scope, prefix, ref.thinking || undefined);
        const hash = digest([cache_key, prefix, userPrefix]);
        if (this.residentHash === hash && lastHash === hash && old?.state === 'prefilled') {
          Object.assign(job, {
            hash,
            state: 'prefilled',
            cachedTokens: old.cachedTokens,
            promptTokens: old.promptTokens,
          });
          return;
        }
        this.residentHash = undefined;
        job.state = 'warming';
        const request: CompletionRequest = {
          ...prefix,
          model: this.model,
          cache_key,
          cache_prompt: true,
          max_tokens: 1,
          messages: [...prefix.messages, { role: 'user', content: userPrefix }],
          ...(ref.thinking ? { enableThinking: true } : {}),
        };
        const response = await this.client.complete(request, job.abort.signal);
        if (job.abort.signal.aborted) return;
        job.state = 'prefilled';
        job.hash = hash;
        this.residentHash = hash;
        if (response.usage?.prompt_tokens !== undefined) job.promptTokens = response.usage.prompt_tokens;
        if (response.timings?.cache_n !== undefined) job.cachedTokens = response.timings.cache_n;
      } catch {
        /* A stale revision, access change or interrupted inference is an ordinary cache miss. */
      } finally {
        if (this.running === job) this.running = undefined;
        if (job.state !== 'prefilled') this.remove(key, job);
      }
    };
    const queue = (ms: number) => {
      job.timer = setTimeout(() => void run(), ms);
      job.timer.unref?.();
    };
    queue(this.debounceMs);
  }
  status(actor: string, ref: WarmRef, prepared: Prepared) {
    const key = this.key(actor, ref),
      job = this.jobs.get(key);
    if (!job || job.revision !== ref.revision || job.thinking !== !!ref.thinking) return { state: 'idle' };
    if (
      job.expires <= Date.now() ||
      (job.hash && job.hash !== this.residentHash) ||
      (job.hash &&
        job.hash !==
          digest([
            this.affinity(prepared.scope, prepared.prefix, ref.thinking || undefined),
            prepared.prefix,
            prepared.userPrefix ?? '',
          ]))
    ) {
      this.remove(key, job);
      return { state: 'idle' };
    }
    return {
      state: job.state,
      ...(job.promptTokens !== undefined ? { promptTokens: job.promptTokens } : {}),
      ...(job.cachedTokens !== undefined ? { cachedTokens: job.cachedTokens } : {}),
    };
  }
}
