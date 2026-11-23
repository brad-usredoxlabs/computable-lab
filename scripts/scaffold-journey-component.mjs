import {mkdir,writeFile,stat,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
export async function scaffoldJourneyComponent({id,out}){
 if(!/^[a-z][a-z0-9-]*$/.test(id??''))throw new Error('Supply a lowercase component id.');
 if(!out)throw new Error('Supply a new --out directory.');
 const destination=resolve(out);try{await stat(destination);throw new Error('Output directory already exists; no files were changed.')}catch(error){if(error.code!=='ENOENT')throw error}
 const title=id.split('-').join(' '),base='https://computable-lab.com/schema/computable-lab/';
 const files={
  'record.schema.yaml':`$schema: https://json-schema.org/draft/2020-12/schema\n$id: ${base}${id}.schema.yaml\ntype: object\nadditionalProperties: false\nrequired: [kind, id]\nproperties:\n  kind: {const: ${id}}\n  id: {type: string, minLength: 1}\n`,
  'record.lint.yaml':`lintVersion: 1\nschemaId: ${base}${id}.schema.yaml\n# Declare scientific business rules using the existing lint vocabulary.\nrules: []\n`,
  'record.ui.yaml':`uiVersion: 1\nschemaId: ${base}${id}.schema.yaml\nform:\n  layout: sections\n  sections:\n  - title: Native record\n    fields:\n    - {path: $.id, label: ID, widget: text, readonly: true}\n`,
  'adapter.fragment.yaml':`# Merge into the authoritative adapter registry only after native qualification.\n${id}:\n  implemented: false\n  owner: ${id}\n# Declare existing capability, surface, native review, restoration and typed outputs.\n`,
  'drafting.fragment.yaml':`${id}:\n  domain: records\n  operations: []\n  humanReviewedCreate: true\n`,
  'journey.yaml':`# Not installed: native reader, operation and board must be registered first.\nversion: 1\nid: ${id}\nrequired: false\nfactReader: ${id}\nfactSchema: ${base}workflow/journey-facts.schema.yaml\ncontextSchema: ${base}workflow/${id}-context.schema.yaml\ntitle: ${title}\nsteps:\n  review:\n    label: Review ${title}\n    description: Review native evidence and explicitly save the decision.\n    board: ${id}\n    adapter: ${id}\n    operations: []\n    completion: {op: equals, path: verified, value: true}\n    claims: [Native completion is not yet implemented.]\n    recovery: [Implement the native owner and verify its receipt.]\n    faults:\n      applicable: [reload, lost-receipt, duplicate, stale-source, forbidden-source, competing-edit, reattach]\n      inapplicable: {}\n    revision: {consumes: [], owner: ${id}, annotationReuse: false}\n`,
  'context.schema.yaml':`$schema: https://json-schema.org/draft/2020-12/schema\n$id: ${base}workflow/${id}-context.schema.yaml\ntype: object\nadditionalProperties: false\nrequired: [recordId]\nproperties:\n  recordId: {type: string, minLength: 1}\n`,
  'board.fragment.yaml':`id: ${id}\nsurface: ${id}\nadapter: ${id}\n`,
  'Board.tsx':`export function Board(){return <section data-journey-board="${id}" tabIndex={-1}><p>Native capability unavailable: implement and qualify the owner.</p></section>}\n`,
  'native-owner.ts':`/** Register only after implementing authorized native receipt verification. */\nexport async function readFacts():Promise<never>{throw new Error('Native fact reader is not implemented.')}\nexport async function save():Promise<never>{throw new Error('Native save owner is not implemented.')}\n`,
  'conformance.bindings.mjs':`// Bind these to native owner tests; a scaffold cannot implement domain recovery.\nexport const faults=Object.fromEntries(['reload','lost-receipt','duplicate','stale-source','forbidden-source','competing-edit','reattach'].map(name=>[name,async()=>{throw new Error('Native conformance case not implemented: '+name)}]));\n`,
  'acceptance.test.mjs':`import test from 'node:test';\nimport assert from 'node:assert/strict';\nconst owner=process.env.JOURNEY_NATIVE_OWNER;\ntest('${id}: native completion requires verified evidence',async()=>{assert.ok(owner,'Implement the native owner; a scaffold cannot certify completion.');const result=await(await import(owner)).proveNativeCompletion();assert.equal(result.verified,true);assert.ok(result.receipt.recordId);assert.ok(result.receipt.revision);assert.equal(result.inspectionDidNotWrite,true)});\n`,
  'CONTRACT.md':`# ${title}\n\nStatus: unavailable; generated skeleton.\n\nComplete native ownership, authorized read facts, typed receipt, revision dependencies and scientific claims before registration. Implement conformance.bindings.mjs against the native owner and run the shared recovery tests plus the generated acceptance test. Record missing/undetermined values explicitly. Keep all saves and engine runs explicit. See specifications/journey-component-contract.md and specifications/journey-component-authoring.md.\n`,
 };
 await mkdir(destination,{recursive:false});try{for(const [name,body] of Object.entries(files))await writeFile(join(destination,name),body,{flag:'wx'})}catch(error){await rm(destination,{recursive:true,force:true});throw error}
 return Object.keys(files);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);if(args.length!==4||args[0]!=='--id'||args[2]!=='--out')throw new Error('Usage: npm run scaffold:journey-component -- --id <id> --out <new-directory>');
 const files=await scaffoldJourneyComponent({id:args[1],out:args[3]});console.log(`Created ${files.length} files. Component remains unavailable until native qualification.`);
}
