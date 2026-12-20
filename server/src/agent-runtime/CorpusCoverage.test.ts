import {afterEach,expect,it} from 'vitest';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from 'yaml';
import {recordHarness} from '../contracts/recordHarness.js';
import {readComponentDeclarationData} from './InteractionAdapters.js';
const BASE_PROTOCOL_AUDIT='https://computable-lab.com/schema/computable-lab/workflow/protocol-lifecycle-audit.schema.yaml';
const base=fileURLToPath(new URL('../../../',import.meta.url)),roots:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>root.close()))});
it('accounts for every prompt document and canonical scenario without turning historic receipts into controller proof',async()=>{
 const h=await recordHarness();roots.push(h);
 const ledger=parse(await readFile(join(base,'test-prompts/conversation-controller-rollout.yaml'),'utf8'));
 const schema='https://computable-lab.com/schema/computable-lab/workflow/conversation-controller-coverage.schema.yaml';
 const valid=h.ctx.validator.validate(ledger,schema);expect(valid.errors).toEqual([]);expect(valid.valid).toBe(true);
 expect(h.ctx.validator.validate({...ledger,corpus_complete:true},schema).valid).toBe(false);
 const manifest=parse(await readFile(join(base,'test-prompts/corpus-manifest.yaml'),'utf8'));
 const corpus=await readFile(join(base,ledger.sources.corpus));expect(createHash('sha256').update(corpus).digest('hex')).toBe(manifest.source_sha256);
 const ids=ledger.cases.map((item:any)=>item.id);expect(new Set(ids).size).toBe(ids.length);
 for(const scenario of manifest.scenarios)expect(ids).toContain(scenario.id);
 async function files(path:string):Promise<string[]>{const entries=await readdir(path,{withFileTypes:true});return (await Promise.all(entries.map(entry=>entry.isDirectory()?files(join(path,entry.name)):Promise.resolve(/\.(md|yaml)$/.test(entry.name)?[relative(base,join(path,entry.name))]:[])))).flat()}
 for(const path of await files(join(base,'test-prompts'))){
  const entry=ledger.file_inventory.find((item:any)=>item.path===path);expect(entry,`Missing inventory: ${path}`).toBeTruthy();
  if(entry.sha256)expect(createHash('sha256').update(await readFile(join(base,path))).digest('hex'),path).toBe(entry.sha256);
 }
 for(const item of ledger.cases){expect(ledger.sources[item.source]).toBeTruthy();if(item.continues_from)expect(ids).toContain(item.continues_from)}
 const adapters=await readComponentDeclarationData();
 for(const item of ledger.cases)for(const adapter of item.adapters)expect(adapters[adapter],`${item.id}: undeclared adapter`).toBeTruthy();
 const protocolAudit=parse(await readFile(join(base,ledger.protocol_lifecycle.audit),'utf8'));
 const auditValidation=h.ctx.validator.validate(protocolAudit,BASE_PROTOCOL_AUDIT);
 expect(auditValidation.valid,JSON.stringify(auditValidation.errors)).toBe(true);
 expect(protocolAudit.contract).toBe(ledger.protocol_lifecycle.contract);
 if(ledger.corpus_complete)expect(protocolAudit.lifecycle_verified).toBe(true);
 const genomicsAudit=parse(await readFile(join(base,ledger.genomics_contract.audit),'utf8'));
 const genomicsValidation=h.ctx.validator.validate(genomicsAudit,'https://computable-lab.com/schema/computable-lab/workflow/genomics-adoption-audit.schema.yaml');
 expect(genomicsValidation.valid,JSON.stringify(genomicsValidation.errors)).toBe(true);
 expect(genomicsAudit.contract).toBe(ledger.genomics_contract.contract);
 if(ledger.corpus_complete)expect(genomicsAudit.workflow_verified).toBe(true);
 const componentAudit=parse(await readFile(join(base,ledger.component_contract.audit),'utf8'));
 const componentValidation=h.ctx.validator.validate(componentAudit,'https://computable-lab.com/schema/computable-lab/workflow/component-adoption-audit.schema.yaml');
 expect(componentValidation.valid,JSON.stringify(componentValidation.errors)).toBe(true);
 expect(componentAudit.contract).toBe(ledger.component_contract.contract);
 if(ledger.corpus_complete)expect(componentAudit.adoption_complete).toBe(true);
 expect(ledger.inventory_gaps.find((gap:any)=>gap.id==='original-dna-prompt').status).toBe('blocked');
 expect(ledger.gc_evidence.files.some((item:any)=>item.path==='machine1/RES35077-5.D/FID1A.CH')).toBe(true);
 expect(ledger.gc_evidence.files.some((item:any)=>item.path==='machine1/20201023-COUNTRYSIDE-BUTTER.D/FID1A.CH')).toBe(true);
});
