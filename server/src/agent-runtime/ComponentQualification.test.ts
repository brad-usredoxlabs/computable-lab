import {afterEach,expect,it} from 'vitest';
import {recordHarness} from '../contracts/recordHarness.js';
import {componentQualificationPlan,qualificationTestPaths} from './ComponentQualification.js';
import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import {fixtureSchema,enrollFixture,fixturePayloadSchema} from '../contracts/nativeProposalFixture.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
it('requires literal existing workspace test files and refuses missing, escaping and option-shaped paths',async()=>{
 expect(await qualificationTestPaths('server',['src/agent-runtime/NativeProposal.test.ts','src/agent-runtime/NativeProposal.test.ts'])).toEqual(['src/agent-runtime/NativeProposal.test.ts']);
 for(const paths of [[],['--passWithNoTests'],['src/../other.test.ts'],['src/missing.test.ts'],['src/agent-runtime']])await expect(qualificationTestPaths('server',paths)).rejects.toThrow();
});
it('does not qualify a legacy or nonexistent component merely because discovery can list it',async()=>{
 const f=await recordHarness();fixtures.push(f);
 await expect(componentQualificationPlan(f.ctx,'formulation-preparation')).rejects.toThrow(/legacy.*enroll/);
 await expect(componentQualificationPlan(f.ctx,'unregistered-fixture')).rejects.toThrow(/not registered/);
});
it('plans the shared and declared suites for an admitted profile without claiming scientific qualification',async()=>{
 const f=await recordHarness();fixtures.push(f);f.ctx.validator.addSchema(fixturePayloadSchema,fixtureSchema);
 try{
  const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));enrollFixture(registry.adapters['gc-review']);
  const plan=await componentQualificationPlan(f.ctx,'gc-review',registry);
  expect(plan.profile).toBe('native-ai-v1');expect(plan.tests.server).toContain('src/agent-runtime/NativeProposal.test.ts');expect(plan.tests.server).toContain('src/agent-runtime/NativeGcInspection.test.ts');expect(plan.tests.app).toContain('src/agent/AgentTaskProvider.test.tsx');expect(plan.limits).toContain('does not certify');expect(plan).not.toHaveProperty('qualified');
 }finally{f.ctx.validator.removeSchema(fixtureSchema)}
});
