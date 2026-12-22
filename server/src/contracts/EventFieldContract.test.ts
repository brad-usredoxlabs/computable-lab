import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';
import { recordHarness, create, BASE } from './recordHarness.js';
import { parseShorthandForChat, compileShorthandDeterministically, composeLabwareHintLookupWithDeck, shorthandResultFromCompile } from '../ai/shorthandChat.js';
interface Case {
    id: string;
    action: Record<string, unknown>;
    events: Array<{
        event_type: string;
        details: Record<string, unknown>;
    }>;
}
interface BlockedCase {
    id: string;
    action: Record<string, unknown>;
    argument: string;
    message: string;
}
const { cases, blocked } = (parse(readFileSync(new URL('../../../test-prompts/contracts/event-cases.yaml', import.meta.url), 'utf8')) as {
    cases: Case[];
    blocked: BlockedCase[];
});
const roots: Array<Awaited<ReturnType<typeof recordHarness>>> = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => root.close())); });
describe('shared event field contract: compile / validate / persist / reopen', () => {
    it.each(blocked)('$id reports the unsupported field and emits no applicable events', async (fixture) => {
        const h = await recordHarness();
        roots.push(h);
        const deck = [{ labwareId: 'plate1', name: 'plate1', labwareType: 'plate_96' }];
        const doc = parseShorthandForChat(JSON.stringify({ intentId: fixture.id, actions: [fixture.action] }));
        const compiled = await compileShorthandDeterministically(doc, { store: h.ctx.store, searchLabwareByHint: composeLabwareHintLookupWithDeck(deck, undefined) });
        expect(compiled?.outcome, JSON.stringify(compiled)).toBe('needs-clarification');
        expect(compiled!.clarifications).toEqual(expect.arrayContaining([expect.objectContaining({ reason: 'unrealized-declared-argument', actionLocation: { actionIndex: 0, action: fixture.action.action, argument: fixture.argument } })]));
        const result = shorthandResultFromCompile(compiled!, JSON.stringify(doc), 'Contract review', deck);
        expect(result.events).toEqual([]);
        expect(result.clarificationRequests?.some(request => request.prompt.includes(fixture.message))).toBe(true);
        expect(await h.ctx.store.list({ kind: 'event-graph' })).toHaveLength(0);
    });
    it.each(cases)('$id', async (fixture) => {
        const h = await recordHarness();
        roots.push(h);
        await create(h.ctx, 'material', { kind: 'material', id: 'MAT-CONTRACT', name: 'Contract cells', domain: 'cell_line', class: [{ kind: 'ontology', namespace: 'TEST', id: 'TEST:cell', label: 'Contract cells' }], createdBy: 'USR-CONTRACT' });
        await create(h.ctx, 'material', {kind: 'material', id: 'MAT-BUFFER', name: 'Contract buffer', domain: 'chemical', class: [{kind: 'ontology', namespace: 'TEST', id: 'TEST:buffer', label: 'Contract buffer'}], createdBy: 'USR-CONTRACT'});
        await create(h.ctx, 'material-spec', {kind: 'material-spec', id: 'MSP-BUFFER', name: 'Contract buffer specification', material_ref: {kind: 'record', type: 'material', id: 'MAT-BUFFER'}, createdBy: 'USR-CONTRACT'});
        await create(h.ctx, 'aliquot', {kind: 'aliquot', id: 'ALQ-CONTRACT', name: 'Contract wash buffer', material_spec_ref: {kind: 'record', type: 'material-spec', id: 'MSP-BUFFER'}, status: 'available', createdBy: 'USR-CONTRACT'});
        const deck = [{ labwareId: 'plate1', name: 'plate1', labwareType: 'plate_96' }];
        const doc = parseShorthandForChat(JSON.stringify({ intentId: fixture.id, actions: [fixture.action] }));
        const compiled = await compileShorthandDeterministically(doc, { store: h.ctx.store, searchLabwareByHint: composeLabwareHintLookupWithDeck(deck, undefined), answeredSlots: [{ label: 'Contract cells', recordId: 'MAT-CONTRACT', recordLabel: 'Contract cells' }, {label: 'Contract wash buffer', recordId: 'ALQ-CONTRACT', recordLabel: 'Contract wash buffer'}] });
        expect(compiled?.outcome, JSON.stringify(compiled)).toBe('complete');
        const result = shorthandResultFromCompile(compiled!, JSON.stringify(doc), 'Contract review', deck);
        expect(result.events).toHaveLength(fixture.events.length);
        fixture.events.forEach((expected, index) => expect(result.events[index]).toMatchObject(expected));
        expect(await h.ctx.store.list({ kind: 'event-graph' })).toHaveLength(0);
        const graph = { kind: 'event-graph', id: 'EVG-CONTRACT', events: result.events, labwares: [] };
        const saved = await h.ctx.store.create({ envelope: { recordId: graph.id, schemaId: BASE + 'event-graph.schema.yaml', payload: graph } });
        expect(saved.success, JSON.stringify(saved)).toBe(true);
        const reopened = await recordHarness(h.root), read = (await reopened.ctx.store.get(graph.id))!;
        expect(read.payload.events).toEqual(result.events);
        fixture.events.forEach((expected, index) => expect((read.payload.events as unknown[])[index]).toMatchObject(expected));
    });
});

it('keeps source wells in a design preview without an impossible confirmation or applicable events', async () => {
  const {assessPreviewRequirements}=await import('../compiler/scientistIntent/previewRequirements.js');
  const h=await recordHarness();
  roots.push(h);
  const deck=['rack','plate'].map(labwareId=>({labwareId,name:labwareId,labwareType:'plate_96'}));
  const doc=parseShorthandForChat(JSON.stringify({intentId:'layout-review',actions:[
    {action:'serial_dilution',source:'rack',target:'plate',sourceWells:['A2','B2'],factor:7,points:3}
  ]}));
  const compiled=await compileShorthandDeterministically(doc,{store:h.ctx.store,searchLabwareByHint:composeLabwareHintLookupWithDeck(deck,undefined)});
  expect(compiled?.outcome).toBe('needs-clarification');
  const {required,review}=assessPreviewRequirements(compiled!,'design',['design'],compiled!.clarifications,doc);
  expect(required).toEqual([]);
  expect(review?.containers?.[0]?.mentions[0]?.positions).toEqual(['A2','B2']);
  const result=shorthandResultFromCompile({...compiled!,clarifications:[...required]},JSON.stringify(doc),'Review',deck,{review:review!});
  expect(result.notes?.join(' ')).toContain('selected source wells');
  expect(result.clarificationRequests).toBeUndefined();
  expect(result.events).toEqual([]);
  expect(compiled!.clarifications).toHaveLength(1);
});
