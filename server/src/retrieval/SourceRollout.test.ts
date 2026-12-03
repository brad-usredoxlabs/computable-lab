import {it,expect} from 'vitest';
import {retrievalAdmission} from './SourceRollout.js';
it('selects GC then workflow reads by declared component/version and rolls back readers without disabling capture',()=>{
 const ctx={appConfig:{provenanceRetrieval:{stage:'gc-read-only',featureVersion:'sources-v1',readerEnabled:true,indexEnabled:true}}};
 expect(retrievalAdmission(ctx as any,{transport:'native',component:'gc-analysis',componentVersion:'1.0.0'}).allowed).toBe(true);
 expect(retrievalAdmission(ctx as any,{transport:'native',component:'protocol-workbench',componentVersion:'1.0.0'}).allowed).toBe(false);
 ctx.appConfig.provenanceRetrieval.stage='workflow-read-only';
 expect(retrievalAdmission(ctx as any,{transport:'native',component:'protocol-workbench',componentVersion:'1.0.0'}).allowed).toBe(true);
 expect(retrievalAdmission(ctx as any,{transport:'native',component:'protocol-workbench',componentVersion:'unknown'}).allowed).toBe(false);
 ctx.appConfig.provenanceRetrieval.readerEnabled=false;
 expect(retrievalAdmission(ctx as any,{transport:'http'})).toMatchObject({allowed:false,captureAffected:false});
});
