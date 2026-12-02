/**
 * Fastify plugin that mounts the MCP server on a route prefix.
 *
 * Registers POST / for JSON-RPC requests (stateless Streamable HTTP).
 * Returns 405 for GET / and DELETE / (no SSE or session teardown in stateless mode).
 */

import {withReadActor,retrievalPolicy} from '../security/SourceReadService.js';
import type {LocalIdentityService} from '../security/LocalIdentityService.js';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';

export interface McpPluginOptions extends FastifyPluginOptions {
  mcpServer: McpServer;
  createServer?:()=>Promise<McpServer>;
  identity?:Pick<LocalIdentityService,'resolveRequestUser'>;
}

export async function mcpPlugin(
  fastify: FastifyInstance,
  opts: McpPluginOptions
): Promise<void> {
  const { mcpServer } = opts;

  // Disable Fastify body parsing for this scope — MCP transport parses raw body
  fastify.removeAllContentTypeParsers();
  fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, JSON.parse(body as string));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  // POST / — handle MCP JSON-RPC requests
  fastify.post('/', async (request, reply) => {
    const actor=await opts.identity?.resolveRequestUser(request,{requireExplicitIdentity:true});
    const userId=actor?.userId??retrievalPolicy.serviceActor;
    if(!userId)return reply.code(401).send({error:'An authenticated read actor is required.'});
    return withReadActor({userId},async()=>{
    const server=opts.createServer?await opts.createServer():mcpServer;
    // Stateless mode: no session ID generator
    const transport = new StreamableHTTPServerTransport({});

    // Cast needed because SDK Transport type doesn't align with exactOptionalPropertyTypes
    await server.connect(transport as unknown as Transport);

    await transport.handleRequest(
      request.raw,
      reply.raw,
      request.body
    );

    // Hijack so Fastify doesn't try to send a second response
    reply.hijack();
    if(opts.createServer)reply.raw.on('close',()=>{void server.close();});
    });
  });

  // GET / and DELETE / — not supported in stateless mode
  fastify.get('/', async (_request, reply) => {
    reply.code(405).send({ error: 'Method Not Allowed — stateless mode, no SSE' });
  });

  fastify.delete('/', async (_request, reply) => {
    reply.code(405).send({ error: 'Method Not Allowed — stateless mode, no session teardown' });
  });
}
