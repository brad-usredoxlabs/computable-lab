import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { createInferenceClient } from './InferenceClient.js';
import { cancelTaskInference, taskInferenceSignal, withTaskInference } from './taskInference.js';

it.each([true, false])('closes the in-flight HTTP request and prevents retry (stream=%s)', async stream => {
  let calls = 0;
  const server = createServer((_request, response) => {
    calls++;
    response.writeHead(200, { 'Content-Type': stream ? 'text/event-stream' : 'application/json' });
    response.write(stream ? ': waiting\n\n' : '{');
    response.on('close', () => server.emit('disconnected'));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing HTTP port');
    const client = createInferenceClient({ baseUrl: 'http://127.0.0.1:' + address.port });
    const request = { model: 'test', messages: [] };
    const started = once(server, 'request');
    const disconnected = once(server, 'disconnected');
    const pending = withTaskInference('old', async () => {
      const run = () => stream ? client.completeStream(request)[Symbol.asyncIterator]().next() : client.complete(request);
      await expect(run()).rejects.toThrow(/superseded/);
      await expect(run()).rejects.toThrow(/superseded/);
    });
    await started;
    await withTaskInference('new', async () => {
      cancelTaskInference('old');
      expect(taskInferenceSignal()?.aborted).toBe(false);
    });
    await Promise.all([pending, disconnected]);
    expect(calls).toBe(1);
    expect(taskInferenceSignal()).toBeUndefined();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
