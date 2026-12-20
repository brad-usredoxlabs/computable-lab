import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { AjvValidator } from '../validation/AjvValidator.js';
import { portableSchema } from '../schema/portableSchema.js';
import { assertActionActor, currentAction } from '../provenance/ActionContext.js';
import { withReadActor, currentReadActor } from '../security/SourceReadService.js';
import type { AppContext } from '../server.js';
import type { NativeReadTools } from '../ai/NativeReadTools.js';
import type { ToolDefinition } from '../ai/types.js';
import type { Citation, Locator, SearchRequest, HistoryRequest } from './types.js';
import {retrievalAdmission,type RetrievalScope} from './SourceRollout.js';
export interface SourceToolPolicy {
    version: 1;
    enabled: boolean;
    maxResultBytes: number;
    maxCitationsPerAction: number;
    queryHistory:{maxEntriesPerAction:number;maxEntryBytes:number};
    requiredReadGates: string[];
    guidance: string;
    tools: Array<{
        name: string;
        agentName: string;
        operation: 'search' | 'readSource' | 'actionHistory' | 'query' | 'queryCapabilities';
        inputSchema: string;
        resultSchema: string;
        description: string;
    }>;
    history: {
        auditKind: string;
        subjectPath: string;
        requestPaths: string[];
        inputPaths: string[];
        outputPaths: string[];
        meanings: Record<string, string>;
    };
}
export const sourceToolPolicy = parse(readFileSync(new URL('../../../config/agent/source-retrieval-tools.yaml', import.meta.url), 'utf8')) as SourceToolPolicy;
const schema = parse(readFileSync(new URL('../../../schema/query/source-tools-policy.schema.yaml', import.meta.url), 'utf8'));
if (!new AjvValidator().validateWithSchema(sourceToolPolicy, schema).valid)
    throw new Error('Invalid source tool policy.');
const admission = parse(readFileSync(new URL('../../../config/agent/provenance-retrieval.yaml', import.meta.url), 'utf8'));
export const sourceToolsEnabled = sourceToolPolicy.enabled && admission.admission.readToolsEnabled === true && sourceToolPolicy.requiredReadGates.every(g => admission.admission.gates[g] === 'verified');
export const sourceAgentToolNames = sourceToolsEnabled ? sourceToolPolicy.tools.filter(t => admission.capabilities.some((c: {
    name: string;
    advertised: boolean;
}) => c.name === t.name && c.advertised)).map(t => t.agentName) : [];
export const sourceRetrievalGuidance = sourceToolsEnabled ? sourceToolPolicy.guidance : '';
export function sourceToolDefinitions(ctx: Pick<AppContext, 'validator'> & Partial<Pick<AppContext,'appConfig'|'graphQueryService'>>, names?: string[],scope:RetrievalScope={transport:'mcp'}): ToolDefinition[] {
    if (!sourceToolsEnabled||!retrievalAdmission(ctx,scope).allowed)
        return [];
    return sourceToolPolicy.tools.filter(t => sourceAgentToolNames.includes(t.agentName) && (!names || names.includes(t.name)) && (!['query','queryCapabilities'].includes(t.operation)||ctx.graphQueryService?.queries.available(scope))).map(t => {
        const portable = portableSchema(ctx, [t.inputSchema]), root = portable.$defs.native0;
        return { type: 'function', function: { name: t.agentName, description: t.description, parameters: { ...root, $defs: portable.$defs } } };
    });
}
/** One handler for MCP, the in-process bridge and native discussions. Actor is server-owned. */
export async function executeSourceTool(ctx: AppContext, name: string, args: Record<string, unknown>,scope:RetrievalScope={transport:'mcp'}, searchMode: 'related' | 'lexical' = 'related'): Promise<unknown> {
    assertActionActor(currentReadActor()?.userId);
    const tool = sourceToolPolicy.tools.find(t => t.name === name || t.agentName === name);
    if (!ctx.sourceRetrieval || !tool || !sourceAgentToolNames.includes(tool.agentName)||!['query','queryCapabilities'].includes(tool.operation)&&!retrievalAdmission(ctx,scope).allowed)
        throw new Error('The source retrieval capability is unavailable.');
    if (tool.operation!=='query'&&!ctx.validator.validate(args, tool.inputSchema).valid)
        throw Object.assign(new Error('Invalid source retrieval arguments.'), { status: 400 });
    let value: unknown, citations: Citation[] = [];
    if(tool.operation==='query'||tool.operation==='queryCapabilities'){
        if(!ctx.graphQueryService)throw new Error('The query service is unavailable.');
        value=tool.operation==='query'?('text' in args||'query' in args?await ctx.graphQueryService.planner.run(args,undefined,scope):await ctx.graphQueryService.queries.execute(args,scope)):ctx.graphQueryService.queries.capabilities(args,scope);
        const planned=value&&typeof value==='object'&&'result' in value?value.result:value;
        if(tool.operation==='query'&&planned&&typeof planned==='object'&&'rows' in planned){
            const result=planned as import('../graph-query/composableTypes.js').ComposableGraphResult;
            citations=[...new Map(result.rows.flatMap(row=>Object.values(row.values).flatMap(cell=>cell.type==='citations'?cell.value:[])).map(c=>[c.id,c])).values()];
        }
    }
    else if (tool.operation === 'search') {
        const request = args as unknown as SearchRequest;
        const result = searchMode === 'lexical' ? await ctx.sourceRetrieval.lexicalSeeds(request) : await ctx.sourceRetrieval.search(request);
        value = result;
        citations = result.hits.map(hit => hit.citation);
    }
    else if (tool.operation === 'readSource' && args.paperEvidence) {
        const actor=currentReadActor()?.userId;
        const input=args.paperEvidence as {source:import('./types.js').SourceVersion;anchor?:string};
        if(!actor||!ctx.paperProofs||!['record','record-commit'].includes(input.source.kind))throw new Error('Paper evidence is unavailable.');
        const result=await ctx.paperProofs.proof(actor,input.source,input.anchor);
        if(Buffer.isBuffer(result))throw new Error('Expected paper evidence.');
        value=result;
        citations=result.entries.flatMap(e=>e.citations);
    }
    else if (tool.operation === 'readSource') {
        const citation = await ctx.sourceRetrieval.readSource(args as unknown as {
            locator: Locator;
            offset?: number;
            length?: number;
        });
        value = citation;
        citations = [citation];
    }
    else {
        const result=await ctx.sourceRetrieval.actionHistory(args as unknown as HistoryRequest);value=result;
        citations=result.observations?.citations??[];
    }
    if (!ctx.validator.validate(value, tool.resultSchema).valid)
        throw new Error('The source result is unavailable.');
    if (Buffer.byteLength(JSON.stringify(value)) > sourceToolPolicy.maxResultBytes)
        throw Object.assign(new Error('The source result exceeds its read budget; reduce the requested limit. No absence is established.'), { status: 422 });
    if (citations.length)
        await ctx.actionProvenance?.recordRetrieved(citations);
    return value;
}
export function nativeSourceTools(ctx: AppContext, actor: string, names: string[], verifyCurrent: () => Promise<void>,scope:RetrievalScope={transport:'mcp'}): NativeReadTools | null {
    if (!ctx.sourceRetrieval || !sourceToolsEnabled)
        return null;
    const definitions = sourceToolDefinitions(ctx, names,scope);
    return { definitions, verifyCurrent, execute: async (name, args) => {
            if (!definitions.some(d => d.function.name === name))
                throw Object.assign(new Error('Choose a declared source inspection tool.'), { status: 400 });
            await verifyCurrent();
            return withReadActor({ userId: actor }, () => executeSourceTool(ctx, name, args,scope));
        } };
}
export function mergeReadTools(left: NativeReadTools | null, right: NativeReadTools | null): NativeReadTools | null {
    if (!left)
        return right;
    if (!right)
        return left;
    const definitions = [...left.definitions, ...right.definitions];
    if (new Set(definitions.map(d => d.function.name)).size !== definitions.length)
        throw new Error('The native read capability names conflict.');
    return { definitions, verifyCurrent: async () => { await left.verifyCurrent(); await right.verifyCurrent(); }, execute: (name, args) => left.definitions.some(d => d.function.name === name) ? left.execute(name, args) : right.execute(name, args) };
}
/** Retained references are re-authorized before inclusion in a later model turn or delivery. */
export async function readableCitationReferences(ctx: AppContext, refs = currentAction()?.retrievals?.() ?? []) {
    if (!sourceToolsEnabled || !ctx.sourceRetrieval || !refs.length||!retrievalAdmission(ctx).allowed)
        return [];
    const view = await ctx.sourceRetrieval.reads.view();
    const permitted=[];
    for(const ref of refs){const locator=ref.locator;if(locator.kind==='historical-capture'){if(await ctx.sourceRetrieval.historical?.canReadLocator(locator,view))permitted.push(ref);}else{const id=locator.kind==='record'?locator.ref.id:locator.recordId;if(view.ids.has(id)&&(locator.kind!=='record'||view.ids.has(locator.ref.revisionRef.id)))permitted.push(ref);}}
    return permitted;
}
