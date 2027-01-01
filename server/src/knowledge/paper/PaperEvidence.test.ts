import {experimentLoop} from '../../../test/fixtures/paper/verifyExperimentLoop.js';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { registerSourceRetrievalRoutes } from '../../api/routes/source-retrieval.js';
import { LocalIdentityService } from '../../security/LocalIdentityService.js';
import { createSourceRetrievalService } from '../../retrieval/SourceRetrievalService.js';
import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BASE, create, recordHarness } from '../../contracts/recordHarness.js';
import { loadSeedModel } from '../../compiler/derive/seedModels.js';
import { IndexManager } from '../../index/IndexManager.js';
import type { SourcePin } from '../../provenance/types.js';
import { RecordRevisionService, revisionRef, token } from '../../revisions/RecordRevisionService.js';
import { SourceVersions } from '../../retrieval/SourceVersions.js';
import { loadPassagePolicy } from '../../retrieval/policy.js';
import { SourceReadService, withReadActor } from '../../security/SourceReadService.js';
import { recordDecision } from '../../transactions/recordOperation.js';
import { PaperEvidenceReader, reopenPaperText, selectPaperText, type PaperPage } from './PaperEvidence.js';

const run = promisify(execFile);
const owner = 'USR-CONTRACT';
const ontology = (id: string, label: string) => ({kind: 'ontology', namespace: id.split(':')[0], id, label});
const local = (type: string, id: string) => ({kind: 'record', type, id});
const mufa = ontology('CHEBI:25413', 'monounsaturated fatty acid');
const fattyAcid = ontology('CHEBI:35366', 'fatty acid');
const fraction = {pooled: [ontology('CHEBI:18303', 'phosphatidyl-L-serine'), ontology('CHEBI:28874', 'phosphatidylinositol')]};
const poolBindings = {tissue: {role: 'tissue', value: ontology('UBERON:0002107', 'liver')}, fraction: {role: 'lipid_fraction', value: fraction}};
const request = 'clofibrate increases the proportion of fatty acids that are MUFA';

async function extract(file: string, hash: string) {
  const bytes = await readFile(file);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash);
  const extraction = run('pdftotext', ['-layout', '-', '-'], {encoding: 'utf8'});
  extraction.child.stdin!.end(bytes);
  const [{stdout}, {stderr: version}] = await Promise.all([
    extraction,
    run('pdftotext', ['-v'], {encoding: 'utf8'}),
  ]);
  const texts = stdout.split('\f');
  if (texts.at(-1) === '') texts.pop();
  return {extractor: version.split('\n')[0] + ' -layout', pages: texts.map((text, i) => ({pageNumber: i + 1, text}))};
}

function select(pages: PaperPage[], page: number, line: number, quote: string, label: string) {
  const text = pages.find(p => p.pageNumber === page)!.text.split('\n').slice(line - 1).join('\n');
  const startColumn = text.indexOf(quote);
  expect(startColumn).toBeGreaterThanOrEqual(0);
  expect(startColumn).toBeLessThan(text.split('\n')[0]!.length);
  const parts = quote.split('\n');
  return selectPaperText(pages, {label, page, firstLine: line, startColumn, lastLine: line + parts.length - 1,
    endColumn: parts.length === 1 ? startColumn + quote.length : parts.at(-1)!.length});
}

interface ReviewedPaper {
  title: string;
  doi?: string;
  sha256: string;
  table: {page: number; headerLine: number; tissueLine: number; rowLine: number};
  caption: {page: number; firstLine: number; text: string};
  significance: string;
}

async function acceptance(file: string, fixture: string, loopOnly = false) {
  const data = new URL('../../../test/fixtures/paper/' + fixture, import.meta.url);
  const review: ReviewedPaper = parse(await readFile(data, 'utf8'));
  const hash = review.sha256;
  const {extractor, pages} = await extract(file, hash);
  const {page: table, headerLine: header, rowLine: row} = review.table;
  const tableSelection = (line: number, quote: string, label: string) => select(pages, table, line, quote, label);
  const rowLabel = tableSelection(row, 'PS/PI', 'Lipid fraction');
  const tissue = tableSelection(review.table.tissueLine, 'Liver', 'Tissue');
  const captionText = review.caption.text;
  const caption = select(pages, review.caption.page, review.caption.firstLine, captionText, 'Figure caption about concentrations');
  const h = await recordHarness();
  const {ctx} = h;
  const metadata = new IndexManager(ctx.repoAdapter, {cachePath: join(h.root, 'metadata.sqlite')});
  try {
    const empty = join(h.root, 'empty');
    await mkdir(empty);
    await create(ctx, 'user', {kind: 'user', recordId: 'USR-OTHER', username: 'other', displayName: 'Other reader', email: 'other@example.test', status: 'active'});
    const revisions = new RecordRevisionService(ctx.store);
    const save = async (kind: string, id: string, fields: Record<string, unknown>) => {
      const record = await create(ctx, kind, {...fields, kind, id});
      await ctx.authorizationService.ensureOwnerPolicy(record, owner);
      return record;
    };
    const pin = async (kind: string, id: string, fields: Record<string, unknown>): Promise<SourcePin> => {
      const record = await save(kind, id, fields);
      const rev = await revisions.capture(record, owner, 'research-use');
      return {kind: 'record', type: kind, id, revisionRef: revisionRef(rev.recordId), contentHash: rev.payload.contentHash};
    };
    const publish = () => recordDecision(ctx.store, {actorId: owner, operationId: 'paper/manual-acceptance', input: {hash, request}, message: 'Save reviewed paper finding'}, async () => {
      const source = await pin('paper-source', 'PAPER-1', {
        title: review.title, ...(review.doi ? {doi: review.doi} : {}),
        pdfSha256: hash, extractor, extractedText: pages,
      });
      const experiment = await pin('source-experiment', 'COHORT-1', {title: 'Clofibrate versus vehicle', experimentalUnit: 'mouse', specimen: 'male Swiss-Webster mouse',
        groups: {treated: {description: 'Clofibrate daily for five days', n: 5}, control: {description: 'Vehicle daily for five days', n: 5}}});
      const contexts = [];
      for (const group of ['treated', 'control']) {
        const id = 'CTX-' + group.toUpperCase();
        const saved = await ctx.store.create({envelope: {recordId: id, schemaId: 'computable-lab/context',
          payload: {id, kind: 'context', subject_ref: experiment, properties: {sourceGroup: group}}}});
        if (!saved.success || !saved.envelope) throw new Error(JSON.stringify(saved));
        await ctx.authorizationService.ensureOwnerPolicy(saved.envelope, owner);
        contexts.push(local('context', id));
      }
      const pool = await pin('semantic-object', 'POOL-1', {objectType: 'specimen_fraction', title: 'Liver PS/PI', bindings: poolBindings});
      const quantity = await pin('semantic-object', 'QUANTITY-1', {objectType: 'defined_quantity', title: 'MUFA share of fatty acids in liver PS/PI',
        bindings: {...poolBindings, numerator: {role: 'numerator', value: mufa}, denominator: {role: 'denominator', value: fattyAcid},
          measure: {role: 'measure', value: ontology('UO:0000076', 'mole fraction')}}});
      const method = {pool, basis: 'molar', coverage: 'Table 1 measured fatty acids', aggregation: 'ratio of group mean abundances'};
      const component = await pin('measurement-definition', 'MEASURE-MUFA', {...method, title: 'MUFA abundance fold change', target: mufa});
      const total = await pin('measurement-definition', 'MEASURE-FA', {...method, title: 'Total FA abundance fold change', target: fattyAcid});
      const share = await pin('measurement-definition', 'MEASURE-SHARE', {...method, title: 'Fold change in MUFA share', target: quantity,
        denominatorRule: 'Total measured fatty acids in the combined PS/PI fraction', aggregation: 'ratio of two group summary fold changes', fractionOf: {component, total}});
      const common = {unit: 'fold', experiment, comparison: {interventionGroup: 'treated', comparatorGroup: 'control'}, uncertainty: 'unreported'};
      const report = (id: string, measurement: SourcePin, column: string, symbol: string, value: number) => {
        const cell = tableSelection(row, symbol, column);
        const heading = tableSelection(header, column, 'Column header');
        expect(cell.startColumn).toBe(heading.startColumn);
        return pin('paper-observation', id, {
          ...common, origin: 'reported', measurement, value, significance: review.significance,
          reported: {state: 'numeric', symbol, source, cell, contextSelections: [tissue, rowLabel, heading, ...(column === 'MUFA' ? [caption] : [])]},
        });
      };
      const componentFold = await report('OBS-MUFA', component, 'MUFA', '+3.1', 3.1);
      const totalFold = await report('OBS-FA', total, 'Total FA', '+1.3', 1.3);
      const modelData = loadSeedModel('schema/knowledge/derivation-models/DM-share-fold-from-abundances.yaml');
      const model = await pin('derivation-model', modelData.id, {...modelData});
      const derived = await pin('paper-observation', 'OBS-SHARE', {...common, origin: 'derived', measurement: share, value: 3.1 / 1.3,
        uncertainty: 'unknown', significance: 'unknown', derivation: {model, inputs: {componentFold, totalFold}}});
      const claim = await save('claim', 'CLM-SHARE', {statement: 'Clofibrate increases MUFA share in liver PS/PI', subject: ontology('CHEBI:3750', 'clofibrate'),
        predicate: ontology('CL:increases_relative_to_comparator', 'increases relative to comparator'), object: quantity});
      const assertion = await save('assertion', 'ASN-SHARE', {scope: 'comparison', intakeRequest: request, claim_ref: local('claim', claim.recordId),
        statement: 'The clofibrate group had a higher estimated liver PS/PI MUFA share than vehicle controls.',
        context_refs: contexts, outcome: {target: quantity, direction: 'increased'}, evidence_refs: [local('evidence', 'EVD-SHARE')]});
      await save('evidence', 'EVD-SHARE', {supports: [local('assertion', assertion.recordId)], sources: [
        ...contexts.map(ref => ({type: 'context', ref})), {type: 'result', ref: derived},
        {type: 'publication', ref: source, paperSelections: [tissue, rowLabel, tableSelection(row, '+3.1', 'MUFA'), tableSelection(row, '+1.3', 'Total FA')]},
      ]});
      return {source, derived, componentFold, totalFold, quantity};
    });
    const receipt = await publish();
    const after = await ctx.repoAdapter.captureSnapshot!();
    expect(await publish()).toEqual(receipt);
    expect(await ctx.repoAdapter.captureSnapshot!()).toEqual(after);
    const claim = await ctx.store.get('CLM-SHARE'), assertion = await ctx.store.get('ASN-SHARE'), evidence = await ctx.store.get('EVD-SHARE');
    expect(claim?.payload).toMatchObject({object: receipt.quantity});
    expect(assertion?.payload).toMatchObject({scope: 'comparison', intakeRequest: request});
    expect(evidence?.payload).toMatchObject({sources: expect.arrayContaining([{type: 'result', ref: receipt.derived}])});
    expect((await ctx.store.get('OBS-SHARE'))?.payload).toMatchObject({significance: 'unknown', uncertainty: 'unknown'});
    await metadata.rebuild(empty);
    const reads = new SourceReadService(ctx.store, metadata);
    const reader = new PaperEvidenceReader(reads, new SourceVersions(ctx.repoAdapter, loadPassagePolicy(ctx.validator), ctx.validator));
    const asOwner = <T>(work: () => Promise<T>) => withReadActor({userId: owner}, work);
    expect(await asOwner(() => reader.replayShareFold(receipt.derived))).toBeCloseTo(2.38461538, 7);
    const reported = (await revisions.resolve(receipt.componentFold))!.payload as {reported: {contextSelections: typeof caption[]}};
    expect(reported.reported.contextSelections).toContainEqual(caption);
    const other = {userId: 'USR-OTHER'};
    await expect(withReadActor(other, () => reader.replayShareFold(receipt.derived))).rejects.toThrow('Source unavailable');

    if (loopOnly) return await experimentLoop(ctx,h.root,receipt.derived);
    const paper = (await ctx.store.get(receipt.source.id))!;
    const updated = await ctx.store.update({envelope: {...paper, payload: {...paper.payload as object, pdfSha256: '1'.repeat(64),
      extractedText: [{pageNumber: 1, text: 'Revised source.'}]}}, expectedSha: token(paper)!});
    expect(updated.success).toBe(true);
    await metadata.rebuild(empty);
    expect(await asOwner(() => reader.readSelection(receipt.source, reported.reported.contextSelections.at(-1)!))).toBe(captionText);
    expect(await asOwner(() => reader.replayShareFold(receipt.derived))).toBeCloseTo(2.4, 1);
    await expect(withReadActor(other, () => reader.readSelection(receipt.source, reported.reported.contextSelections.at(-1)!))).rejects.toThrow('Source unavailable');
    const published = (await revisions.resolve(receipt.derived))!.payload as {derivation: {inputs: Record<string, SourcePin>}};
    const totalObservation = (await revisions.resolve(receipt.totalFold))!.payload as {measurement: SourcePin};
    const totalDefinition = (await revisions.resolve(totalObservation.measurement))!.payload as object;
    const alternateMeasure = await pin('measurement-definition', 'MEASURE-SELECTED-FA', {...totalDefinition, coverage: '16 selected fatty acids'});
    const alternateTotal = await pin('paper-observation', 'OBS-SELECTED-FA', {...totalObservation, measurement: alternateMeasure});
    const incompatible = await pin('paper-observation', 'OBS-WRONG-DENOMINATOR', {...published, derivation: {
      ...published.derivation, inputs: {componentFold: receipt.componentFold, totalFold: alternateTotal},
    }});
    await metadata.rebuild(empty);
    await expect(asOwner(() => reader.replayShareFold(incompatible))).rejects.toThrow('operands do not define the reviewed share');
    // Losing access to just one operand also blocks the replay.
    const allowedRecordIds = (await asOwner(() => reads.view())).ids;
    await expect(withReadActor({userId: owner, allowedRecordIds: [...allowedRecordIds].filter(id => id !== receipt.totalFold.id)},
      () => reader.replayShareFold(receipt.derived))).rejects.toThrow('Source unavailable');
    const app = Fastify();
    ctx.localIdentityService = new LocalIdentityService(ctx.store);
    const service = createSourceRetrievalService({...ctx, indexManager: metadata, sourceReads: reads}, join(h.root, 'paper-passages.sqlite'));
    ctx.sourceRetrieval = service;
    try {
      registerSourceRetrievalRoutes(app, ctx);
      const call = (user: string, payload: SourcePin) => app.inject({method: 'POST', url: '/sources/replay-share-fold', headers: {'x-user-id': user}, payload});
      const result = await call(owner, receipt.derived);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.json()).toMatchObject({value: 3.1 / 1.3, unit: 'fold'});
      expect((await call(other.userId, receipt.derived)).statusCode).toBe(404);
      expect((await call(owner, receipt.source)).statusCode).toBe(400);
    } finally {
      await app.close();
      await service.close();
    }
    const observation = (await revisions.resolve(receipt.totalFold))!.payload as {reported: object; value: number};
    for (const [symbol, state] of [['–', 'no_reported_change'], ['ND', 'not_detected'], ['NA', 'not_analyzed']]) {
      const {value: _omitted, ...rest} = observation;
      const missing = {...rest, reported: {...rest.reported, symbol, state}};
      expect(ctx.validator.validate(missing, BASE + 'paper-observation.schema.yaml').valid).toBe(true);
      expect(ctx.validator.validate({...missing, value: 0}, BASE + 'paper-observation.schema.yaml').valid).toBe(false);
    }
    const legacy = {kind: 'evidence', id: 'EVD-ABSTRACT', supports: [local('claim', 'CLM-OLD')], sources: [{type: 'publication', ref: local('publication', 'PUB-OLD')}]};
    expect(ctx.validator.validate(legacy, BASE + 'evidence.schema.yaml').valid).toBe(true);
    expect(ctx.validator.validate({...legacy, sources: [{...legacy.sources[0], paperSelections: [caption]}]}, BASE + 'evidence.schema.yaml').valid).toBe(false);
  } finally {
    metadata.close();
    await h.close();
  }
}

describe('manually reviewed paper intake', () => {
  it('saves, replays, and reopens a synthetic PDF in a disposable scientific repository', () =>
    acceptance(fileURLToPath(new URL('../../../test/fixtures/paper/example.pdf', import.meta.url)), 'example.yaml'), 240000);
  it.skipIf(!process.env.WHEELOCK_PDF)('replays Table 1 and reopens the reviewed Figure 2 caption in the supplied PDF', () =>
    acceptance(process.env.WHEELOCK_PDF!, 'wheelock-2007.yaml'), 240000);
  it('closes a prospective experiment and exports a reproducible dataset', () =>
    process.env.WHEELOCK_PDF ? acceptance(process.env.WHEELOCK_PDF, 'wheelock-2007.yaml', true)
      : acceptance(fileURLToPath(new URL('../../../test/fixtures/paper/example.pdf', import.meta.url)), 'example.yaml', true), 240000);
  it('preserves page-local line numbers and verifies the exact selection', () => {
    const pages = [{pageNumber: 5, text: 'α😀\r\n\r\n cell'}];
    const selected = selectPaperText(pages, {label: 'multiline', page: 5, firstLine: 1, startColumn: 1, lastLine: 3, endColumn: 5});
    expect(reopenPaperText(pages, selected)).toBe('😀\n\n cell');
    expect(() => reopenPaperText(pages, {...selected, endColumn: 4})).toThrow(/hash/);
    expect(() => selectPaperText([...pages, ...pages], selected)).toThrow(/ambiguous/);
    expect(() => selectPaperText(pages, {...selected, lastLine: 4})).toThrow(/outside/);
  });
});
