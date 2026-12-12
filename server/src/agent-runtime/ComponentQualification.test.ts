import {afterEach,expect,it} from 'vitest';
import {recordHarness} from '../contracts/recordHarness.js';
import {componentQualificationPlan,qualificationTestPaths} from './ComponentQualification.js';
import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import {fixtureSchema,enrollFixture,fixturePayloadSchema} from '../contracts/nativeProposalFixture.js';
import {componentContractFingerprint,journeyQualificationPlan,checkJourneyEvidence,journeyFixturePath} from './JourneyQualification.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
it('requires literal existing workspace test files and refuses missing, escaping and option-shaped paths',async()=>{
 expect(await qualificationTestPaths('server',['src/agent-runtime/NativeProposal.test.ts','src/agent-runtime/NativeProposal.test.ts'])).toEqual(['src/agent-runtime/NativeProposal.test.ts']);
 for(const paths of [[],['--passWithNoTests'],['src/../other.test.ts'],['src/missing.test.ts'],['src/agent-runtime']])await expect(qualificationTestPaths('server',paths)).rejects.toThrow();
});
it('invalidates producer qualification when a consumer or transition contract changes',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
 const before=componentContractFingerprint(f.ctx,'gc-review',registry);
 registry.adapters['gc-analysis'].discovery.version='9.9.9';
 expect(componentContractFingerprint(f.ctx,'gc-review',registry)).not.toBe(before);
 const consumerChange=componentContractFingerprint(f.ctx,'gc-review',registry);
 registry.adapters['gc-review'].discovery.continuation.destinations[0].title='Changed transition';
 expect(componentContractFingerprint(f.ctx,'gc-review',registry)).not.toBe(consumerChange);
});
it.each(['gc-evidence-first','gc-standard-to-analysis','sequence-library-to-alignment','sequence-library-msa-to-regions','alignment-to-regions'])('requires retained browser proof separately from installed %s contracts',async id=>{
 const f=await recordHarness();fixtures.push(f);
 const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
 if(id==='gc-standard-to-analysis')for(const component of ['gc-review','gc-analysis'])registry.adapters[component].discovery.qualification.journeys.push(id);
 const plan=await journeyQualificationPlan(f.ctx,id,registry);
 expect(plan.components).toHaveLength(2);expect(checkJourneyEvidence(plan,null).status).toBe('missing-or-failed');
 const evidence={version:1,journey:id,contractHash:plan.contractHash,cases:plan.campaign.cases.map(id=>({id,status:'passed',proofFile:'proof.json',proofHash:'x'})),modelAttempts:[{prompt:plan.campaign.modelPrompt,configuredModel:'fixture-only-unit-assertion',status:'passed',transitionId:plan.campaign.transition,nativeReadBack:true}]};
 expect(checkJourneyEvidence(plan,evidence).status).toBe('passed');
 expect(checkJourneyEvidence(plan,{...evidence,contractHash:'old'}).status).toBe('missing-or-failed');
 expect(checkJourneyEvidence(plan,{...evidence,cases:[]}).status).toBe('missing-or-failed');
 expect(checkJourneyEvidence(plan,evidence).scientific.status).toBe('not-certified');
 if(plan.campaign.modelPrompt)expect(checkJourneyEvidence(plan,{...evidence,modelAttempts:[{...evidence.modelAttempts[0],status:'failed'}]}).status).toBe('missing-or-failed');
});
it('qualifies every declared journey destination of the sequence chain components',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
 // Every declared continuation destination of these components is enrolled in a
 // matching campaign; an unenrolled destination would fail admission here.
 for(const component of ['sequence-library','dna-alignment','sequence-regions']){
  const plan=await componentQualificationPlan(f.ctx,component,registry);
  expect(plan.component).toBe(component);
  if(component==='dna-alignment')expect(plan.journeys).toEqual(expect.arrayContaining(['sequence-library-msa-to-regions','alignment-to-regions']));
 }
});
it('does not qualify a legacy or nonexistent component merely because discovery can list it',async()=>{
 const f=await recordHarness();fixtures.push(f);
 await expect(componentQualificationPlan(f.ctx,'formulation-preparation')).rejects.toThrow(/legacy.*enroll/);
 await expect(componentQualificationPlan(f.ctx,'unregistered-fixture')).rejects.toThrow(/not registered/);
});
it('plans the shared and declared suites for an admitted profile without claiming scientific qualification',async()=>{
 const f=await recordHarness();fixtures.push(f);f.ctx.validator.addSchema(fixturePayloadSchema,fixtureSchema);
 try{
  const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));enrollFixture(registry.adapters['gc-review']);registry.adapters['gc-review'].discovery.qualification.journeys=['gc-evidence-first'];registry.adapters['gc-review'].discovery.qualification.experience='scientist-first-v1';
  const plan=await componentQualificationPlan(f.ctx,'gc-review',registry);
  expect(plan.profile).toBe('native-ai-v1');expect(plan.tests.server).toContain('src/agent-runtime/NativeProposal.test.ts');expect(plan.tests.server).toContain('src/agent-runtime/ComponentTransition.test.ts');expect(plan.tests.app).toContain('src/agent/AgentTaskProvider.test.tsx');expect(plan.limits).toContain('does not certify');expect(plan).not.toHaveProperty('qualified');
 }finally{f.ctx.validator.removeSchema(fixtureSchema)}
});

it('rejects altered, escaping and self-attested browser proof files',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{createHash}=await import('node:crypto'),{verifyJourneyEvidenceFiles}=await import('./JourneyQualification.js');
 const directory=await mkdtemp(join(tmpdir(),'journey-proof-'));
 try{
  const bytes=JSON.stringify({contractHash:'current',journey:'fixture',caseIds:['desktop'],status:'passed',checks:['native-read-back'],browserVersion:'fixture-browser'});await writeFile(join(directory,'proof.json'),bytes);const item={id:'desktop',proofFile:'proof.json',proofHash:createHash('sha256').update(bytes).digest('hex')};
  await expect(verifyJourneyEvidenceFiles({contractHash:'current',journey:'fixture',cases:[item]},directory)).resolves.toBeUndefined();
  await expect(verifyJourneyEvidenceFiles({cases:[{...item,proofFile:'../proof.json'}]},directory)).rejects.toThrow(/relative/);
  await writeFile(join(directory,'proof.json'),'{}');await expect(verifyJourneyEvidenceFiles({contractHash:'current',journey:'fixture',cases:[item]},directory)).rejects.toThrow(/hash changed/);
  const attestation=JSON.stringify({verified:true});await writeFile(join(directory,'proof.json'),attestation);await expect(verifyJourneyEvidenceFiles({cases:[{...item,proofHash:createHash('sha256').update(attestation).digest('hex')}]},directory)).rejects.toThrow(/lacks passing execution/);
  const f=await recordHarness();fixtures.push(f);
  await expect(verifyJourneyEvidenceFiles({contractHash:'current',journey:'fixture',cases:[item]},directory,{ctx:f.ctx,required:true})).rejects.toThrow();
  const observed=JSON.stringify({...JSON.parse(bytes),experienceEvidence:{version:1,component:'gc-analysis',contractVersion:'evidence-v2',observations:[{kind:'evidence-visible',atMs:1},{kind:'committed',atMs:2,valuesHash:'a'.repeat(64)},{kind:'exported',atMs:3,valuesHash:'a'.repeat(64)}]}});await writeFile(join(directory,'proof.json'),observed);
  await expect(verifyJourneyEvidenceFiles({contractHash:'current',journey:'fixture',cases:[{...item,proofHash:createHash('sha256').update(observed).digest('hex')}]},directory,{ctx:f.ctx,required:true})).resolves.toBeUndefined();

 }finally{await rm(directory,{recursive:true,force:true})}
});

it('binds Python engines, YAML registries and styles while rejecting unrelated or escaping fixture paths',async()=>{
 for(const path of ['server/python-executor-service/src/computable_lab_analysis/gc_preview.py','schema/registry/compound-classes/restek-35077.yaml','app/src/analysis/ChromatogramView.css'])expect(await journeyFixturePath(path)).toContain(path);
 for(const path of ['../config.yaml','schema/../config.yaml','/tmp/fixture.py','server/node_modules/fixture.ts','scripts/arbitrary.sh','app/src/analysis'])await expect(journeyFixturePath(path)).rejects.toThrow();
});
