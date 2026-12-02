import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AppContext } from '../../server.js';
import type { ToolRegistry } from '../../ai/ToolRegistry.js';
import { withReadActor } from '../../security/SourceReadService.js';
import { sourceToolDefinitions, sourceToolPolicy, executeSourceTool } from '../../retrieval/SourceTools.js';
import { jsonResult, errorResult } from '../helpers.js';
/** JSON schemas come from the canonical installed contracts, including SDK transport schemas. */
export function registerSourceTools(server: McpServer, ctx: AppContext, registry?: ToolRegistry) {
    if (!ctx.sourceRetrieval)
        return;
    for (const definition of sourceToolDefinitions(ctx)) {
        const policy = sourceToolPolicy.tools.find(t => t.agentName === definition.function.name)!;
        const run = async (args: Record<string, unknown>) => {
            try {
                return jsonResult(await executeSourceTool(ctx, policy.name, args));
            }
            catch (error) {
                return errorResult(error instanceof Error ? error.message : 'Source unavailable.');
            }
        };
        server.registerTool(policy.name, { description: definition.function.description, inputSchema: z.fromJSONSchema(definition.function.parameters), annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } }, async (args) => run(args as Record<string, unknown>));
        registry?.register({ name: policy.agentName, description: definition.function.description, inputSchema: definition.function.parameters, handler: async (args, actor) => actor ? withReadActor(actor, () => run(args)) : run(args) });
    }
}
