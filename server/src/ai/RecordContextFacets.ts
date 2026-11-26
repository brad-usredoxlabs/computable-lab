import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import type { AppContext } from '../server.js';
import { object, contentHash, token } from '../revisions/RecordRevisionService.js';
import type { EditorContext, AgentEvent } from './types.js';

interface FacetDefinition {
  kinds: string[];
  sourceFields: string[];
  path: string;
  schema: string;
  meaning: string;
  editOperation: string;
  deferredEvents: AgentEvent['type'][];
}

/** Optional record facets add evidence to any surface; they confer no write authority. */
export async function recordContextFacets(ctx: AppContext, actor: string, context: EditorContext) {
  const policy = parse(await readFile(new URL('../../../config/agent/record-context-facets.yaml', import.meta.url), 'utf8')) as {
    version: number; facets: Record<string, FacetDefinition>;
  };
  if (policy?.version !== 1 || !policy.facets || typeof policy.facets !== 'object') throw new Error('Invalid record context facet policy.');
  const facets: Array<Record<string, unknown>> = [];
  const observed = new Map<string, { revision: string | undefined; hash: string }>();
  const deferredEvents = new Set<AgentEvent['type']>();
  let editTarget: {recordId:string;expectedSha:string} | undefined;
  for (const [id, definition] of Object.entries(policy.facets)) {
    if (!Array.isArray(definition.kinds) || !Array.isArray(definition.sourceFields) || !definition.path || !definition.schema || !Array.isArray(definition.deferredEvents)) throw new Error('Invalid record context facet declaration.');
    const entry = ctx.schemaRegistry.getById(definition.schema);
    if (!entry) throw new Error('A declared record facet schema is unavailable.');
    const sources = new Set(definition.sourceFields.map(field => object(context)[field])
      .filter((id): id is string => typeof id === 'string' && !!id));
    const activeSource = [...sources][0];
    for (const sourceId of sources) {
      const record = await ctx.store.get(sourceId);
      if (!record || !definition.kinds.includes(String(object(record.payload).kind))) continue;
      if (ctx.authorizationService && !await ctx.authorizationService.canAccess(actor, 'read', record)) throw new Error('Record facet access denied.');
      const payload = object(record.payload);
      const value = definition.path.split('.').reduce<unknown>((v, key) => object(v)[key], payload);
      const fields = Object.fromEntries(Object.keys(object(entry.schema.properties))
        .map(key => [key, typeof object(value)[key] === 'string' ? object(value)[key] : '']));
      observed.set(sourceId, { revision: token(record), hash: contentHash(payload) });
      const editable = sourceId === activeSource;
      if(editable && token(record))editTarget={recordId:sourceId,expectedSha:token(record)!};
      facets.push({
        facet: id, recordId: sourceId, kind: payload.kind, revision: token(record) ?? contentHash(payload), fields,
        meaning: definition.meaning,
        ...(editable?{edit: { intent: 'compose_record_draft', operation: definition.editOperation, targetRecordId: sourceId, fieldsSchema: definition.schema, scope: definition.path }}:{}),
      });
      for (const event of definition.deferredEvents) deferredEvents.add(event);
    }
  }
  return {
    facets, deferredEvents, editTarget,
    async verifyCurrent() {
      for (const [id, expected] of observed) {
        const record = await ctx.store.get(id);
        if (!record || token(record) !== expected.revision || contentHash(record.payload) !== expected.hash) throw new Error('The displayed record changed during this response. Reload and review its current notes.');
        if (ctx.authorizationService && !await ctx.authorizationService.canAccess(actor, 'read', record)) throw new Error('Record facet access denied.');
      }
    },
  };
}
