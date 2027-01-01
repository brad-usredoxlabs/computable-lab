import {it,expect} from 'vitest';
import {recordHarness} from '../contracts/recordHarness.js';
import {assertRequiredJourneys,validateJourneyInstallation,definitions,boardManifest,projectJourney} from './PresentationRegistry.js';
import {readFile} from 'node:fs/promises';
import {fact} from './JourneyFacts.js';
it('admits native exemplars and controller families with registered source anchors',async()=>{
 const h=await recordHarness();try{
  await assertRequiredJourneys(h.ctx);expect((await validateJourneyInstallation(h.ctx)).every(d=>d.installed)).toBe(true);
  const client=await readFile(new URL('../../../app/src/journeys/JourneyBoard.tsx',import.meta.url),'utf8'),paths=['literature/paper/PaperIntake.tsx','run/gc/GcAnalysisPage.tsx','run/gc/GcAnnotatedStandardPicker.tsx','run/gc/GcSampleCollection.tsx','run/gc/GcComparisonMatrix.tsx','run/gc/GcAnalysisReports.tsx','run/gc/GcAnalysisHistory.tsx','run/gc/GcReviewPage.tsx','run/gc/GcReviewLegacyPage.tsx','run/gc/GcIntegrationReview.tsx','sequences/DNAAlignmentPage.tsx','sequences/SequenceLibraryPage.tsx','sequences/OligoComparison.tsx','sequences/ConservationPage.tsx','sequences/PrimerDesignPage.tsx','sequences/SpecificityPage.tsx','sequences/OligoComparisonPage.tsx','editor/material/MaterialAcquisition.tsx','editor/material/FormulationJourneyPage.tsx','collections/LabLabwareNewPage.tsx','ingestion/ProtocolWorkbenchPage.tsx','ingestion/ProtocolHandoffPage.tsx','shared/shell/RecordHostPage.tsx'],sources=await Promise.all(paths.map(p=>readFile(new URL('../../../app/src/'+p,import.meta.url),'utf8')));
  for(const b of boardManifest().boards){expect(client).toContain("'"+b.id+"'");expect(sources.some(s=>s.includes('data-journey-board="'+b.id+'"')||b.id==='oligo-intake'&&s.includes('task.child?"oligo-intake"')||['local-record-creation','local-equipment-creation'].includes(b.id)&&s.includes('data-journey-board={board}')&&s.includes("'"+b.id+"'")),b.id).toBe(true)}
 }finally{await h.close()}
});
it('refuses invalid predicates, unknown readers, operation and board mismatches while optional components stay explicitly unavailable',async()=>{
 const h=await recordHarness();try{
  for(const change of [(d:any)=>d.factReader='invented',(d:any)=>d.steps.attach.board='missing',(d:any)=>d.steps.attach.operations=['invented'],(d:any)=>d.steps.attach.completion={op:'execute',code:'run()'}]){
   const d=structuredClone(definitions().find(d=>d.id==='gc-review')!);change(d);const result=await validateJourneyInstallation(h.ctx,[d]);expect(result[0]!.installed).toBe(false);d.required=false;expect((await validateJourneyInstallation(h.ctx,[d]))[0]).toMatchObject({installed:false,required:false});
  }
 }finally{await h.close()}
});
it('separates accepted evidence, latest failure, freshness and current position without changing the facts',()=>{
 const d=definitions().find(d=>d.id==='gc-review')!,f={...fact('integrate','integrate'),verified:true,execution:'failed' as const,freshness:'needs-review' as const,current:false},facts={id:'test',title:'Question',completed:false,cancelled:false,lanes:[{id:'main',label:'main',steps:[f,{...fact('identify','identify'),current:true,pendingChanges:3}]}]},before=structuredClone(facts),view=projectJourney(d,facts);
 expect(view.lanes[0]!.steps[0]).toMatchObject({completion:'saved',status:'completed',execution:'failed',freshness:'needs-review'});expect(view.currentStepId).toBe('identify');expect(view.lanes[0]!.steps[1]).toMatchObject({completion:'draft',status:'current'});expect(facts).toEqual(before);
});

it('never promotes current position or a declarative rule into saved scientific evidence',()=>{
 const d=structuredClone(definitions().find(d=>d.id==='gc-review')!);d.steps.integrate!.completion={op:'equals',path:'current',value:true};const facts={id:'test',title:'Question',completed:false,cancelled:false,lanes:[{id:'main',label:'main',steps:[{...fact('integrate','integrate'),current:true}]}]};expect(projectJourney(d,facts).lanes[0]!.steps[0]!.completion).toBe('absent');
});
