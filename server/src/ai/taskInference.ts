import { AsyncLocalStorage } from 'node:async_hooks';

// A turn can make several model calls (planning, drafting, repair). Keep
// cancellation out of serialized prompts, saved checkpoints and wire data.
const current = new AsyncLocalStorage<AbortSignal>();
const running = new Map<string, Set<AbortController>>();

export function taskInferenceSignal(): AbortSignal | undefined {
  return current.getStore();
}

export async function withTaskInference<T>(
  taskId: string, work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const controllers = running.get(taskId) ?? new Set<AbortController>();
  controllers.add(controller);
  running.set(taskId, controllers);
  try {
    return await current.run(controller.signal, work, controller.signal);
  } finally {
    controllers.delete(controller);
    if (!controllers.size) running.delete(taskId);
  }
}

export function cancelTaskInference(taskId: string): void {
  for (const controller of running.get(taskId) ?? []) {
    controller.abort(new Error('This chat request was cancelled or superseded.'));
  }
}
