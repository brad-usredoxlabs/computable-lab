import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const suites={server:['src/journeys','src/agent-runtime/InteractionContract.test.ts','src/agent-runtime/ComponentCatalogue.test.ts','src/agent-runtime/DnaAlignmentTaskService.test.ts','src/agent-runtime/OligoComparisonTaskService.test.ts','src/agent-runtime/ConservationTaskService.test.ts','src/agent-runtime/GenomicsContinuationService.test.ts','src/agent-runtime/PrimerDesignTaskService.test.ts','src/agent-runtime/SpecificityTaskService.test.ts','src/agent-runtime/GcTaskService.test.ts','src/agent-runtime/GcAnalysisTaskService.test.ts'],app:['src/journeys','src/sequences','src/run/gc/GcIntegrationReview.test.tsx','src/run/gc/GcIntegrationFailure.test.tsx']};
for(const [workspace,files] of Object.entries(suites)){
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('../'+workspace+'/node_modules/vitest/vitest.mjs',import.meta.url)),'run',...files,'--poolOptions.threads.maxThreads=2','--poolOptions.threads.minThreads=1'],{cwd:root+workspace,stdio:'inherit'});
 if(result.error)throw result.error;if(result.status!==0)process.exit(result.status??1);
}
