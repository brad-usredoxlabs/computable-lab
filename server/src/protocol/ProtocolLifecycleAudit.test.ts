import {afterAll,beforeAll,expect,it} from 'vitest';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {parse} from 'yaml';
import {recordHarness} from '../contracts/recordHarness.js';
import {createValidator} from '../validation/AjvValidator.js';

const base=fileURLToPath(new URL('../../../',import.meta.url));
const schemaId='https://computable-lab.com/schema/computable-lab/workflow/protocol-lifecycle-audit.schema.yaml';
type Audit={contract:string;plan:string;lifecycle_verified:boolean;status:string;requirements:Array<{id:string}>;layers:Array<{id:string;kind?:string;schema:string}>;components:Array<{id:string;sources:Anchor[];tests:string[]}>;gaps:Array<{id:string;requirements:string[];owners:string[];sources:Anchor[];status:string;receipts?:string[]}>;scenarios:Array<{id:string;requirements:string[];gaps:string[];owners:string[];verification:{status:string;implementation:string;browser:string;receipts:string[]}}> ;checks:Array<{id:string;suites:string[];result:string;receipt?:string}>};
type Anchor={path:string;contains:string[]};
let audit:Audit,h:Awaited<ReturnType<typeof recordHarness>>,validator:ReturnType<typeof createValidator>;
beforeAll(async()=>{
 validator=createValidator();validator.addSchema(parse(await readFile(join(base,'schema/workflow/protocol-lifecycle-audit.schema.yaml'),'utf8')),schemaId);
 audit=parse(await readFile(join(base,'specifications/protocol-lifecycle-audit.yaml'),'utf8'));
 h=await recordHarness();
});
afterAll(async()=>{await h?.close()});
it('validates the audit through the registered Ajv authority and rejects an invented verification state',()=>{
 expect(h.ctx.validator.validate(audit,schemaId).errors).toEqual([]);
 expect(validator.validate({...audit,status:'all-done'},schemaId).valid).toBe(false);
 expect(validator.validate({...audit,runtime_changes:'implemented'},schemaId).valid).toBe(false);
});
it('cannot present open gaps and planned scenarios as a verified protocol lifecycle',()=>{
 expect(audit.lifecycle_verified).toBe(false);
 expect(audit.gaps.some(gap=>gap.status==='open')).toBe(true);
 expect(validator.validate({...audit,status:'lifecycle_verified',lifecycle_verified:true},schemaId).valid).toBe(false);
 const copy=structuredClone(audit);copy.scenarios.find(scenario=>scenario.verification.status==='planned')!.verification.status='verified';
 expect(validator.validate(copy,schemaId).valid).toBe(false);
 const falselyClosed=structuredClone(audit);falselyClosed.gaps.find(gap=>gap.status==='open'&&!gap.receipts?.length)!.status='verified';
 expect(validator.validate(falselyClosed,schemaId).valid).toBe(false);
});
it('covers all seven scientist requirements with unique, linked acceptance scenarios',()=>{
 const unique=(ids:string[])=>expect(new Set(ids).size).toBe(ids.length);
 expect(audit.requirements.map(item=>item.id).sort()).toEqual(['P1','P2','P3','P4','P5','P6','P7']);
 for(const items of [audit.requirements,audit.layers,audit.components,audit.gaps,audit.scenarios,audit.checks])unique(items.map(item=>item.id));
 const requirements=new Set(audit.requirements.map(item=>item.id)),gaps=new Set(audit.gaps.map(gap=>gap.id));
 for(const req of requirements)expect(audit.scenarios.some(s=>s.requirements.includes(req))).toBe(true);
 for(const scenario of audit.scenarios){for(const req of scenario.requirements)expect(requirements.has(req),scenario.id).toBe(true);for(const gap of scenario.gaps)expect(gaps.has(gap),scenario.id).toBe(true)}
 for(const gap of audit.gaps){for(const req of gap.requirements)expect(requirements.has(req),gap.id).toBe(true);expect(audit.scenarios.some(s=>s.gaps.includes(gap.id)),gap.id).toBe(true)}
 expect(audit.scenarios.some(s=>s.requirements.length===7)).toBe(true);
});
it('anchors implementation findings in current code and existing test suites',async()=>{
 for(const item of [...audit.components,...audit.gaps])for(const anchor of item.sources){const source=await readFile(join(base,anchor.path),'utf8');for(const text of anchor.contains)expect(source,`${item.id}: ${anchor.path}`).toContain(text)}
 for(const path of new Set([...audit.components.flatMap(item=>item.tests),...audit.checks.flatMap(check=>check.suites)]))expect((await readFile(join(base,path),'utf8')).length,path).toBeGreaterThan(0);
});
it('uses existing record kinds and assigns every remedy to an explicit rollout slice',async()=>{
 for(const layer of audit.layers){const entry=h.ctx.schemaRegistry.getById(layer.schema);expect(entry,layer.id).toBeTruthy();if(layer.kind)expect((entry!.schema as {properties:{kind:{const:string}}}).properties.kind.const).toBe(layer.kind)}
 const plan=await readFile(join(base,audit.plan),'utf8');
 for(const item of [...audit.gaps,...audit.scenarios])for(const owner of item.owners)expect(plan,`${item.id}: ${owner}`).toMatch(new RegExp('### '+owner+' —'));
 for(const path of ['compiler-specs/50-protocol-lifecycle.md','specifications/protocol-worldview.md','specifications/protocol-extraction-to-execution-flow.md'])expect(await readFile(join(base,path),'utf8'),path).toContain('protocol-lifecycle-contract.md');
});
it('keeps corpus completion dependent on lifecycle evidence rather than audit completion',async()=>{
 const ledger=parse(await readFile(join(base,'test-prompts/conversation-controller-rollout.yaml'),'utf8'));
 expect(ledger.protocol_lifecycle).toEqual({contract:audit.contract,audit:'specifications/protocol-lifecycle-audit.yaml',required_for_completion:true});
 if(ledger.corpus_complete)expect(audit.lifecycle_verified).toBe(true);
 expect(ledger.cases.find((item:{id:string})=>item.id==='protocol-lifecycle').verification.full_case).toBe('not_run');
});
