import {it,expect} from 'vitest';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {parse} from 'yaml';
import {recordHarness} from '../contracts/recordHarness.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {validateJourneyInstallation} from './PresentationRegistry.js';
// Generator is plain JavaScript and has no production registration effects.
// @ts-expect-error JS CLI has no declaration file.
import {scaffoldJourneyComponent} from '../../../scripts/scaffold-journey-component.mjs';
it('generates an unavailable component, refuses overwrite, proves initial red acceptance and qualifies a real native writer in isolation',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'jcc-scaffold-')),out=join(dir,'component'),h=await recordHarness();
 try{
  const files=await scaffoldJourneyComponent({id:'test-native',out});expect(files).toHaveLength(21);await expect(scaffoldJourneyComponent({id:'test-native',out})).rejects.toThrow(/exists/);
  const adapter=parse(await readFile(join(out,'adapter.fragment.yaml'),'utf8'))['test-native'];
  expect(adapter.discovery.conformanceProfile).toBe('native-ai-v1');
  expect(adapter.discovery.interactionPolicy).toEqual({version:1,mode:'consequence-based'});expect(adapter.discovery.workflow.surfaces[0]).toMatchObject({id:'test-native',evidence:expect.any(Array),primaryAction:expect.any(String)});expect(adapter.discovery.operations[0].consequences).toEqual(['scientific-commitment']);expect(await readFile(join(out,'WORKFLOW.md'),'utf8')).toContain('one coherent task');
  expect(adapter.discovery.nativeProposal.operations).toEqual(['review-test-native']);
  expect(h.ctx.validator.validate(adapter,'https://computable-lab.com/schema/computable-lab/workflow/agent-interaction-adapters.schema.yaml#/$defs/adapter').valid).toBe(true);
  const ownerSource=await readFile(join(out,'native-owner.ts'),'utf8');expect(ownerSource).toContain('chatContext');expect(ownerSource).toContain('chatReadTools');expect(ownerSource).toContain('verifyCurrent');expect(ownerSource).toContain('verifyReusableOutput');expect(ownerSource).toContain('prepareTransitionEntry');expect(adapter.discovery.continuation.terminalReason).toContain('Unimplemented');expect(await readFile(join(out,'CHECKLIST.md'),'utf8')).toContain('zero scientific writes');
  const declaration=parse(await readFile(join(out,'journey.yaml'),'utf8'));expect((await validateJourneyInstallation(h.ctx,[declaration]))[0]).toMatchObject({required:false,installed:false});
  const red=spawnSync(process.execPath,['--test',join(out,'acceptance.test.mjs')],{encoding:'utf8'});expect(red.status).not.toBe(0);expect(red.stdout+red.stderr).toContain('Implement the native owner');
  const owner=new FormDraftService(h.ctx,'USR-CONTRACT'),draft=await owner.compile({adapter:'sequence-authoring',intent:{operation:'save_sequence',sequence:{label:'Scaffold native qualification',alphabet:'iupac_dna',topology:'linear',residues:'ACGT'}}});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  const tuple={draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash},saved=await owner.accept(tuple);expect(await owner.accept(tuple)).toEqual(saved);
  const before=contentHash(await h.ctx.store.list({})),record=await new SequenceService(h.ctx,'USR-CONTRACT').forReading().read(String(saved.recordId));expect(record.payload).toMatchObject({residues:'ACGT'});expect(contentHash(await h.ctx.store.list({}))).toBe(before);
  const module=join(dir,'qualified.mjs');await writeFile(module,'export async function proveNativeCompletion(){return '+JSON.stringify({verified:true,receipt:{recordId:saved.recordId,revision:(saved.revisionRef as any).id},inspectionDidNotWrite:true})+'}');
  const green=spawnSync(process.execPath,['--test',join(out,'acceptance.test.mjs')],{encoding:'utf8',env:{...process.env,JOURNEY_NATIVE_OWNER:'file://'+module}});expect(green.status).not.toBe(0);expect(green.stdout+green.stderr).toContain('self-attested');expect((await validateJourneyInstallation(h.ctx,[declaration]))[0]!.installed).toBe(false);
 }finally{await h.close();await rm(dir,{recursive:true,force:true})}
},30000);
