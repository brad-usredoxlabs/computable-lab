/**
 * Tracks in-flight interactive inference calls so background prompt warming
 * can defer until the GPU is free. Wrap the interactive InferenceClient with
 * withActivityTracking(); hand the warmer the RAW client plus the tracker so
 * warm requests are never counted against themselves.
 */

import type { InferenceClient, CompletionRequest, CompletionResponse, StreamChunk } from '../types.js';

export interface InferenceActivityTracker {
  /** Number of interactive requests currently in flight. */
  inFlight(): number;
}

interface MutableTracker extends InferenceActivityTracker {
  begin(): () => void;
}

export function createActivityTracker(onInteractiveStart?: () => void | (()=>void) | undefined): MutableTracker {
  let count = 0;
  return {
    inFlight: () => count,
    begin() {
      count += 1;
      const release=onInteractiveStart?.();
      let done = false;
      return () => {
        if (!done) {
          done = true;
          count -= 1;
          release?.();
        }
      };
    },
  };
}

export function withActivityTracking(
  client: InferenceClient,
  tracker: MutableTracker,
): InferenceClient {
  return {
    ...(client.getModelOutputLimit ? { getModelOutputLimit: (model: string) => client.getModelOutputLimit!(model) } : {}),
    async complete(request: CompletionRequest,signal?:AbortSignal): Promise<CompletionResponse> {
      const end = tracker.begin();
      try {
        return await client.complete(request,signal);
      } finally {
        end();
      }
    },

    async *completeStream(request: CompletionRequest): AsyncIterable<StreamChunk> {
      const end = tracker.begin();
      try {
        yield* client.completeStream(request);
      } finally {
        end();
      }
    },
  };
}
