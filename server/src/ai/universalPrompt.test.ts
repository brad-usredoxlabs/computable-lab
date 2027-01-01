import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { captureRequest, inspectRequest, type PromptFrame } from './promptInspection.js';
import { jobMessages, permanentPrompt, promptDigest, promptVersion } from './universalPrompt.js';
import { createAgentOrchestrator } from './AgentOrchestrator.js';
import type { CompletionRequest, InferenceClient } from './types.js';

it('uses a single versioned instruction across warm paths and auxiliary jobs', async () => {
  const principles = readFileSync(new URL('../../../config/agent/scientific-principles.md', import.meta.url), 'utf8').trim();
  expect(permanentPrompt.split(principles)).toHaveLength(2);
  for (const axis of ["Control", "Stewardship", "Scientific Authority"])
    expect(permanentPrompt).toContain("**" + axis + "**");
  expect(permanentPrompt).not.toContain('Engineering acceptance checks');
  const agent = createAgentOrchestrator({} as InferenceClient,
    { getToolDefinitions: () => [], executeTool: async () => { throw Error('unexpected execution'); } },
    {baseUrl:'http://fixture',model:'fixture'}, {});
  const context = {labwares:[],eventSummary:'PRIVATE MARKER',availableVerbs:[],vocabPackId:'general'};
  for (const surface of ['event-editor','run-workspace','analysis','protocol-review','sequences','ingestion','workspace.deck','materials','formulations','literature','protocol-ide','protocol-builder','run-workspace:overview','run-workspace:plan','run-workspace:biology','run-workspace:readouts','run-workspace:results','run-workspace:claims'] as const) {
    for (const forceDraftTool of [true,false]) {
      const {messages} = await agent.buildPrefixRequest!({context,surface,forceDraftTool});
      expect(messages).toEqual([{role:'system',content:permanentPrompt}]);
      expect(jobMessages('Repair','private diagnostic')[0]).toEqual(messages[0]);
    }
  }
  expect(promptDigest).toBe(createHash('sha256').update(permanentPrompt).digest('hex'));
});

it('accounts for every wire byte without modifying the request', () => {
  const request:CompletionRequest={model:'sample',messages:jobMessages('Interpret','µ'),
    tools:[{type:'function',function:{name:'lookup',description:'Search',parameters:{type:'object'}}}]};
  const frames:PromptFrame[]=[];
  const body=JSON.stringify(request);
  captureRequest(inspectRequest(request,frame=>frames.push(frame),'test'),body);
  expect(JSON.stringify(request)).toBe(body);
  expect(frames[0]).toMatchObject({accounting:{version:promptVersion,digest:promptDigest,
    requestBytes:Buffer.byteLength(body),systemBytes:Buffer.byteLength(permanentPrompt),
    toolsBytes:Buffer.byteLength(JSON.stringify(request.tools))}});
});
