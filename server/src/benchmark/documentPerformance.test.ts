import { expect, it } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { syntheticPdf } from './syntheticManual.js';
import { hash } from './contract.js';
import { recordHarness } from '../contracts/recordHarness.js';
import { intakeDocument } from '../ingestion/documentIntake.js';
import { extractSourceFamily } from '../ingestion/SourceFamilyExtractor.js';
import { runSemanticFamilyPass } from '../ingestion/vendor-protocol/SemanticFamilyPass.js';
import { VPC_SCHEMA_ID } from '../ingestion/vendor-protocol/VendorProtocolCandidateService.js';
import type { InferenceClient } from '../ai/types.js';

// Synthetic transport measures application overhead only. The compact variants
// expand page references locally, before the same schema and quotation checks.
async function measure(variant: string, bytes: Buffer, repair = false) {
  const h = await recordHarness();
  const start = performance.now();
  const elapsed = () => performance.now() - start;
  let previewMs = 0, validationMs = 0, persistenceMs = 0;
  const path = join(h.root, 'manual.pdf');
  try {
    const intake = await intakeDocument({
      artifactId: 'VPDF-FERRY', fileName: 'manual.pdf', contentBase64: bytes.toString('base64'),
    }, { async save({contentBase64}) {
      const data = Buffer.from(contentBase64, 'base64');
      await writeFile(path, data);
      previewMs = elapsed();
      return {storedPath:path, sha256:hash(data), sizeBytes:data.length, drefId:'DREF-FERRY'};
    }});
    const decoded = elapsed();
    expect(intake.pages.map(p => p.method)).toEqual(['pdf_text','pdf_text']);
    const pages = intake.pages.map(p => ({pageNumber:p.page, text:p.text}));
    const id = 'VPDF-FERRY', candidateRecordId = 'VPC-FERRY';
    const compact = variant === 'C' || variant === 'D';
    const blocks = pages.map(p => ({id:hash(intake.sha256 + ':pdf-v1:' + p.pageNumber), ...p}));
    const expand = (refs: string[]) => {
      if (refs.length !== blocks.length || new Set(refs).size !== blocks.length) throw Error('Incomplete references');
      return refs.map((ref, i) => {
        const block = blocks.find(b => b.id === ref);
        if (!block) throw Error('Unknown reference');
        const provenance = {documentId:id, pageStart:block.pageNumber};
        const sourceText = block.text.trim();
        return {id:'step-'+(i+1),stepNumber:i+1,sourceText,provenance,confidence:1,
          actions:[{actionKind:'other',sourceText,provenance}],conditions:{},materials:[],equipment:[],labware:[],notes:[],branches:[]};
      });
    };
    const refs = blocks.map(b => b.id);
    const full = {kind:'vendor-protocol-candidate',sections:[],tables:[],notes:[],outputs:[],diagnostics:[],
      labware:[],equipment:[],materials:[],steps:expand(refs)};
    const semantic = {steps:full.steps.map(step => ({stepId:step.id,ordinal:step.stepNumber,kind:'other',label:step.sourceText}))};
    let calls = 0, generatedBytes = 0, discardedBytes = 0, firstChunkMs = 0;
    let combined: typeof semantic | undefined;
    function reply(body: unknown) {
      const data = JSON.stringify(body);
      calls++;
      generatedBytes += Buffer.byteLength(data);
      if (calls === 1) firstChunkMs = elapsed();
      return JSON.parse(data);
    }
    const client = {
      async *completeStream() {
        let answer;
        if (repair && !calls) {
          answer = reply({});
          discardedBytes += Buffer.byteLength(JSON.stringify(answer));
        } else if (compact) {
          const response = reply({refs, ...(variant === 'D' ? {labels:semantic.steps.map(s=>s.label)} : {})});
          answer = {...full,steps:expand(response.refs)};
          if (response.labels) combined = assemble(response.labels);
        } else answer = reply(full);
        yield {choices:[{delta:{content:JSON.stringify(answer)},finish_reason:'stop'}]};
      },
      async complete() {
        const body = combined ?? (compact ? assemble(reply(semantic.steps.map(s=>s.label))) : reply(semantic));
        return {choices:[{message:{content:JSON.stringify(body)},finish_reason:'stop'}]};
      },
    } as unknown as InferenceClient;
    function assemble(labels: string[]) {
      if (labels.length !== full.steps.length) throw Error('Incomplete interpretation');
      return {steps:semantic.steps.map((step,i)=>({...step,label:labels[i]!}))};
    }
    const inference = {model:'synthetic',baseUrl:'http://localhost',provider:'openai-compatible' as const,
      ...(variant === 'B' ? {temperature:0,maxTokens:2048} : {})};
    const candidate = await extractSourceFamily({client,inference,schemas:h.ctx.schemaRegistry,validate(data,schema){
      const t = elapsed();
      const result = h.ctx.validator.validate(data,schema);
      validationMs += elapsed()-t;
      return result;
    }},{id,title:'Ferry guide',fileName:'manual.pdf',pages});
    const supportedMs = elapsed();
    const persisted = await h.ctx.store.create({envelope:{recordId:candidateRecordId,schemaId:VPC_SCHEMA_ID,payload:candidate}});
    expect(persisted.success,persisted.error).toBe(true);
    persistenceMs = elapsed()-supportedMs;
    const draftStart = elapsed();
    const draft = await runSemanticFamilyPass({store:h.ctx.store,client,inference},{candidateRecordId});
    if (!draft.ok) throw Error(draft.error+' '+draft.message);
    const draftMs = elapsed()-draftStart;
    const reopen = elapsed();
    const second = await recordHarness(h.root);
    try {
      expect(await readFile(path)).toEqual(bytes);
      expect((await second.ctx.store.get(candidateRecordId))?.payload).toEqual({...candidate,recordId:candidateRecordId});
      expect(await second.ctx.store.get(draft.recordId)).toBeTruthy();
    } finally { await second.close(); }
    const reopenMs = elapsed()-reopen;
    expect(calls).toBe((variant==='D'?1:2)+Number(repair));
    console.log('INTAKE',JSON.stringify({variant,mode:'deterministic',previewMs,decodeMs:decoded-previewMs,
      queueMs:null,firstChunkMs,supportedMs,validationMs,persistenceMs,draftMs,reopenMs,calls,retries:Number(repair),
      generatedBytes,discardedBytes,generatedTokens:null,discardedTokens:null}));
  } finally { await h.close(); }
}

it('compares matched synthetic PDFs through native intake, validation, draft and reopen', async () => {
  const pdf = syntheticPdf();
  for (const variant of 'ABCDDCBA') await measure(variant,pdf);
  await measure('A',pdf,true);
},120000);

// Test each structural requirement independently. The current adapter exposes
// flattened text only, so successful decoding alone cannot qualify a locator.
import { execFileSync } from 'node:child_process';
import { extractDocxText } from '../extract/DocxTextAdapter.js';
for (const shape of ['paragraph','table']) {
  it('reports DOCX '+shape+' locator coverage independently', async () => {
    const bytes = execFileSync('python3',['-c',`
from io import BytesIO
from zipfile import ZipFile
import sys
b=BytesIO()
p='<w:p><w:r><w:t>Harbour departure</w:t></w:r></w:p>'
body=p if sys.argv[1]=='paragraph' else '<w:tbl><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc>'+p+'</w:tc></w:tr></w:tbl>'
with ZipFile(b,'w') as z:
 z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
 z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
 z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>')
sys.stdout.buffer.write(b.getvalue())`,shape]);
    const result = await extractDocxText(bytes);
    if (!result.diagnostics.length) expect(result.text).toContain('Harbour departure');
    else expect(['DOCX_TOOL_MISSING','DOCX_TOOL_NOT_CONFIGURED']).toContain(result.diagnostics[0]!.code);
    console.log('DOCX',shape,result.diagnostics[0]?.code ?? 'plain-text','locator unsupported');
  });
}
