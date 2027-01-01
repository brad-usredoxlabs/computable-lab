import type { FastifyRequest, FastifyReply } from 'fastify';
import { canInspectPrompts } from '../../ai/inferenceDiagnostics.js';
import { createConnection, type Socket } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
// Only clients that discard these frames before recording the conversation
// advertise support. Bypass durable task events for this connection-only feed.
export function liveModelSink(request: FastifyRequest, reply: FastifyReply, actor: string) {
  if (request.headers['x-cl-live-model'] !== '1') return {};
  const runtime = process.env.XDG_RUNTIME_DIR || '/run/user/' + process.getuid?.();
  const paths = ['cl-model-output-', 'cl-qwen-output-'].map((prefix) =>
    join(runtime, prefix + actor + '.sock'),
  );
  let monitor: Socket | undefined;
  let checked = false;
  const inspect = request.headers['x-cl-prompt-inspection'] === '1' && canInspectPrompts(actor);
  return {
    ...(inspect
      ? {
          onPromptInspection(frame: import('../../ai/promptInspection.js').PromptFrame) {
            if (!reply.raw.destroyed && !reply.raw.writableEnded)
              reply.raw.write('data: ' + JSON.stringify({ type: 'prompt_inspection', frame }) + '\n\n');
          },
        }
      : {}),
    onLocalModelOutput(text: string) {
      if (!checked && !reply.raw.destroyed && !reply.raw.writableEnded) {
        checked = true;
        const path = /^[\w-]+$/.test(actor) && paths.find((candidate) => existsSync(candidate));
        if (path) {
          monitor = createConnection(path);
          monitor.on('error', () => monitor?.destroy());
          reply.raw.once('close', () => monitor?.end());
        }
      }
      if (monitor && !monitor.destroyed && !monitor.writableEnded) monitor.write(text);
      if (!reply.raw.destroyed && !reply.raw.writableEnded) {
        reply.raw.write(`data: ${JSON.stringify({ type: 'thinking', text })}\n\n`);
      }
    },
  };
}
