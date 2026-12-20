import {readFileSync,readdirSync} from 'node:fs';
import {parse} from '../server/node_modules/yaml/dist/index.js';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const suites={server:['src/analysis/GcSampleCollection.test.ts','src/agent-runtime/GcSampleCollectionTask.test.ts','src/analysis/GcAnnotatedStandard.test.ts','src/journeys','src/agent-runtime/MaterialTaskService.test.ts','src/agent-runtime/LabwareTaskService.test.ts','src/agent-runtime/PreparationTaskService.test.ts','src/agent-runtime/LocalCreationTaskService.test.ts','src/agent-runtime/EquipmentCreationTaskService.test.ts','src/agent-runtime/ProtocolTaskService.test.ts','src/agent-runtime/ProtocolHandoffTask.test.ts','src/agent-runtime/InteractionContract.test.ts','src/agent-runtime/ComponentCatalogue.test.ts','src/agent-runtime/DnaAlignmentTaskService.test.ts','src/agent-runtime/OligoComparisonTaskService.test.ts','src/agent-runtime/ConservationTaskService.test.ts','src/agent-runtime/GenomicsContinuationService.test.ts','src/agent-runtime/PrimerDesignTaskService.test.ts','src/agent-runtime/SpecificityTaskService.test.ts','src/agent-runtime/GcTaskService.test.ts','src/agent-runtime/GcAnalysisTaskService.test.ts'],app:['src/run/gc/GcSampleCollection.test.tsx','src/run/gc/GcAnnotatedStandardPicker.test.tsx','src/journeys','src/editor/material/MaterialAcquisition.test.tsx','src/editor/material/MaterialAcquisition.composition.test.tsx','src/editor/material/VendorProductReview.test.tsx','src/editor/material/FormulationJourneyPage.test.tsx','src/collections/LabLabwareNewPage','src/ingestion/ProtocolWorkbenchPage.test.tsx','src/sequences','src/run/gc/GcIntegrationReview.test.tsx','src/run/gc/GcIntegrationFailure.test.tsx']};
const shared=parse(readFileSync(new URL('../config/agent/component-qualification.yaml',import.meta.url),'utf8'));
// Component declarations are authored one per file; read them in sorted order so
// the assembled suite list is deterministic.
const adapters={adapters:Object.fromEntries(readdirSync(new URL('../config/agent/components',import.meta.url)).filter(name=>name.endsWith('.yaml')).sort().map(name=>{const declaration=parse(readFileSync(new URL('../config/agent/components/'+name,import.meta.url),'utf8'));return [declaration.id,declaration];}))};
const journeys=parse(readFileSync(new URL('../config/agent/journey-qualification.yaml',import.meta.url),'utf8'));
for(const workspace of ['server','app'])shared[workspace].push(...Object.values(adapters.adapters).flatMap(a=>a.discovery?.qualification?.[workspace]??[]),...Object.values(journeys.journeys).flatMap(j=>j[workspace]));
for(const workspace of ['server','app'])suites[workspace]=[...new Set([...suites[workspace],...shared[workspace]])];
for(const [workspace,files] of Object.entries(suites)){
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('../'+workspace+'/node_modules/vitest/vitest.mjs',import.meta.url)),'run',...files,'--poolOptions.threads.maxThreads=2','--poolOptions.threads.minThreads=1'],{cwd:root+workspace,stdio:'inherit'});
 if(result.error)throw result.error;if(result.status!==0)process.exit(result.status??1);
}

process.stdout.write(JSON.stringify({scope:"automated-component-and-transition-suites",component:"passed",transition:"automated-suites-passed",browser:"not-run",scientific:"not-certified",journeys:Object.keys(journeys.journeys),next:"Run qualify:journey with matching retained browser evidence for a whole-journey claim."},null,2)+"\n");
