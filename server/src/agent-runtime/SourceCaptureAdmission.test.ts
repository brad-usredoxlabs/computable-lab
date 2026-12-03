import {expect,it} from 'vitest';
import {recordHarness} from '../contracts/recordHarness.js';
import {loadInteractionAdapters,interactionInstallation} from './InteractionAdapters.js';

it('requires new action owners to declare capture, exact linkage, source access and retrieval before admission',async()=>{
 const f=await recordHarness();
 try{
  const registry=await loadInteractionAdapters(f.ctx),spec=structuredClone(registry.adapters['gc-analysis']!);
  delete spec.discovery!.provenance;
  registry.adapters['new-history-owner']=spec;
  const installed=await interactionInstallation(f.ctx,registry);
  expect(installed.components.find(c=>c.id==='new-history-owner')!.reasons).toContain('Declare the shared origin, capture, version linkage, source access and retrieval contract before admission.');
  // A formerly unavailable ID is not grandfathered in when its native owner is installed.
  registry.adapters['genomics-design']=structuredClone(spec);
  expect((await interactionInstallation(f.ctx,registry)).components.find(c=>c.id==='genomics-design')!.reasons).toContain('Declare the shared origin, capture, version linkage, source access and retrieval contract before admission.');
 }finally{await f.close();}
});
