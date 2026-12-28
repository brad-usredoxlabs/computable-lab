import { randomUUID } from 'node:crypto';
import { author, installedContext } from '../../cll/author.js';
import { InsertReviewService } from '../../agent-runtime/InsertReviewService.js';
import { describe, it, expect, vi } from 'vitest';
import Fastify from 'fastify';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { recordHarness, create } from '../../contracts/recordHarness.js';
import { LocalIdentityService } from '../../security/LocalIdentityService.js';
import { ArtifactBlobStore, createArtifactBlobStoreRecorder } from '../../ingestion/ArtifactBlobStore.js';
import { StorageService } from '../../storage/StorageService.js';
import { registerPaperIntakeRoutes } from '../../api/routes/paper-intake.js';
import { acquireRemote, type PaperFetch } from './PaperAcquisition.js';

const prefix = '/paper-intake/reviews';
const owner = 'USR-CONTRACT',
  other = 'USR-OTHER';
const synthetic = new URL('../../../test/fixtures/paper/example.pdf', import.meta.url);
async function fixture(fetcher?: PaperFetch) {
  const h = await recordHarness();
  const app = Fastify();
  await create(h.ctx, 'user', {
    kind: 'user',
    recordId: other,
    username: 'second-reader',
    displayName: 'Second reader',
    email: 'other@example.test',
    status: 'active',
  });
  h.ctx.localIdentityService = new LocalIdentityService(h.ctx.store);
  const mountPath = await mkdtemp(join(h.root, 'storage-'));
  const storage = new StorageService([
    { id: 'papers', label: 'Paper bytes', kind: 'local-mount', mountPath },
  ]);
  const blobs = new ArtifactBlobStore(
    storage,
    'ingestion-artifacts',
    createArtifactBlobStoreRecorder(h.ctx.store),
  );
  registerPaperIntakeRoutes(app, h.ctx, blobs, fetcher);
  await app.ready();
  const post = (url: string, payload?: object, user = owner) =>
    app.inject({ method: 'POST', url, headers: { 'x-user-id': user }, ...(payload ? { payload } : {}) });
  const get = (url: string, user = owner) =>
    app.inject({ method: 'GET', url, headers: { 'x-user-id': user } });
  const upload = (bytes: Buffer, url = prefix + '/upload?fileName=paper.pdf', user = owner) =>
    app.inject({
      method: 'POST',
      url,
      headers: { 'x-user-id': user, 'content-type': 'application/pdf' },
      payload: bytes,
    });
  return {
    ...h,
    app,
    post,
    get,
    upload,
    storage,
    mountPath,
    async close() {
      await app.close();
      await h.close();
    },
  };
}
function passage(text: string, page: number, quote: string, label: string) {
  const index = text.indexOf(quote);
  expect(index).toBeGreaterThanOrEqual(0);
  const a = text.slice(0, index).split('\n'),
    b = text.slice(0, index + quote.length).split('\n');
  return {
    quote,
    text: {
      page,
      label,
      firstLine: a.length,
      startColumn: a.at(-1)!.length,
      lastLine: b.length,
      endColumn: b.at(-1)!.length,
    },
  };
}

describe('private paper source review', () => {
  it('previews a publication without writes, checks the actor and reuses the web intake record', async () => {
    const bytes = await readFile(synthetic);
    let available = false;
    const hit = {
      pmid: '1234',
      doi: '10.1234/example',
      title: 'Test study',
      abstractText: 'Results',
      fullTextUrlList: { fullTextUrl: [{ documentStyle: 'pdf', url: 'https://example.org/paper.pdf' }] },
    };
    const metadata = JSON.stringify({ hitCount: 1, resultList: { result: [hit] } });
    const f = await fixture(async (url) => {
      if (url.includes('/search?'))
        return { url, contentType: 'application/json', bytes: Buffer.from(metadata) };
      if (available && url === 'https://example.org/paper.pdf')
        return { url, contentType: 'application/pdf', bytes };
      throw Error('No accessible PDF');
    });
    const stub = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(metadata));
    try {
      const source = 'INGEST PUBLICATION "1234";';
      const propose = prefix + '/propose',
        approve = prefix + '/approve';
      expect((await f.post(propose, { source: source + source })).statusCode).toBe(400);
      expect((await f.post(propose, { source: 'INGEST PUBLICATION "5678";' })).statusCode).toBe(400);
      const res = await f.post(propose, { source });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ actor: owner, selection: { method: 'doi', value: hit.doi } });
      const body = { source, revision: res.json().revision };
      expect((await f.post(approve, body, other)).statusCode).toBe(409);
      expect((await f.post(approve, { ...body, revision: 'stale' })).statusCode).toBe(409);
      expect(await f.ctx.store.list({ kind: 'paper-source-review' })).toHaveLength(0);
      const waiting = (await f.post(approve, body)).json();
      expect(waiting).toMatchObject({
        status: 'needs-upload',
        path: expect.stringContaining('/literature/paper-intake?paper='),
      });
      expect(waiting.version).toBeUndefined();
      expect((await f.get(prefix + '/' + waiting.reviewId)).json().citation).toMatchObject({
        source: 'europepmc',
        pmid: '1234',
        abstract: 'Results',
      });
      available = true;
      const ready = (await f.post(approve, body)).json();
      expect(ready).toMatchObject({
        status: 'ready',
        reviewId: waiting.reviewId,
        version: { revisionRef: { id: expect.any(String) } },
      });
      expect((await f.post(approve, body)).json()).toEqual(ready);
      expect((await f.get(prefix + '/' + ready.reviewId)).json().versions).toHaveLength(1);
      const service = new InsertReviewService(f.ctx, owner, async () => owner);
      const prepare = async (source: string) => {
        const report = await author({ kind: 'source', source }, installedContext(false), () => undefined);
        return service.prepare({
          source,
          revision: report.document.revision,
          requestKey: randomUUID(),
          attested: false,
        });
      };
      const claim = await prepare('INSERT INTO claim(statement,paperStatement) VALUES ("Example","true");');
      await service.decide({ ...claim.review, decision: 'approve' });
      const paper = (
        await f.get(prefix + '/' + ready.reviewId + '/versions/' + ready.version.revisionRef.id)
      ).json();
      const page = paper.extractedText[0];
      const context = await f.ctx.store.create({
        envelope: {
          recordId: 'CTX-example',
          schemaId: 'computable-lab/context',
          payload: { kind: 'context', id: 'CTX-example', subject_ref: ready.version },
        },
      });
      expect(context.success).toBe(true);
      await create(f.ctx, 'analysis-output-artifact', {
        kind: 'analysis-output-artifact',
        id: 'AOUT-test',
        name: 'Example',
        title: 'Example',
        dataKind: 'metric',
        inlineValue: 2,
        runRef: { kind: 'record', type: 'analysis-run', id: 'ANR-test' },
      });
      const cite = (quote: string) =>
        prepare(
          'INSERT INTO evidence(contextId,resultId,assessment,target,publication,page,quote) VALUES ("CTX-example","AOUT-test","supports","' +
            claim.writes[0]!.recordId +
            '","' +
            ready.reviewId +
            '","' +
            page.pageNumber +
            '",' +
            JSON.stringify(quote) +
            ');',
        );
      await expect(cite('missing excerpt xyz')).rejects.toThrow();
      const evidence = await cite(page.text.trim().slice(0, 80));
      expect(evidence.writes[0]?.payload).toMatchObject({
        supports: [{ id: claim.writes[0]!.recordId }],
        sources: [
          { type: 'context' },
          { type: 'result' },
          { ref: ready.version, paperSelections: [{ excerptHash: expect.any(String) }] },
        ],
      });
      expect(await service.decide({ ...evidence.review, decision: 'approve' })).toMatchObject({
        status: 'committed',
      });
    } finally {
      stub.mockRestore();
      await f.close();
    }
  }, 60000);

  it('resolves an exact DOI, retains revisions and the upload fallback, enforces ownership and checks quotations', async () => {
    const bytes = await readFile(synthetic);
    let download = false;
    const urls: string[] = [];
    const f = await fixture(async (url) => {
      urls.push(url);
      if (url.includes('/search?'))
        return {
          url,
          contentType: 'application/json',
          bytes: Buffer.from(
            JSON.stringify({
              resultList: {
                result: [
                  {
                    doi: '10.1234/different',
                    fullTextUrlList: {
                      fullTextUrl: [{ documentStyle: 'pdf', url: 'https://example.org/wrong' }],
                    },
                  },
                  {
                    doi: '10.1234/example',
                    title: 'Reviewed paper',
                    fullTextUrlList: {
                      fullTextUrl: [{ documentStyle: 'pdf', url: 'https://example.org/paper.pdf' }],
                    },
                  },
                ],
              },
            }),
          ),
        };
      if (download && url === 'https://example.org/paper.pdf')
        return { url, contentType: 'application/pdf', bytes };
      throw new Error('No accessible PDF');
    });
    try {
      expect(
        (
          await f.app.inject({
            method: 'POST',
            url: prefix,
            payload: { method: 'doi', value: '10.1234/example' },
          })
        ).statusCode,
      ).toBe(401);
      const selected = await f.post(prefix, { method: 'doi', value: 'https://doi.org/10.1234/Example' });
      expect(selected.statusCode, selected.body).toBe(200);
      const path = prefix + '/' + selected.json().id;
      expect((await f.post(path + '/acquire')).json()).toMatchObject({
        status: 'needs-upload',
        title: 'Reviewed paper',
      });
      expect((await f.get(path)).json().selection.value).toBe('10.1234/example');
      const fallback = await f.upload(bytes, path + '/acquire?fileName=mine.pdf');
      expect(fallback.statusCode, fallback.body).toBe(200);
      const original = fallback.json().versions[0].revisionRef.id;
      const version = path + '/versions/' + original;
      const data = (await f.get(version)).json();
      expect(data.acquisition.method).toBe('upload');
      expect((await f.get(version + '/pdf')).rawPayload).toEqual(bytes);
      const row = passage(data.extractedText[0].text, 1, '+3.1', 'Table value');
      expect((await f.post(version + '/selections', { ...row, quote: 'other' })).statusCode).toBe(400);
      const cap = passage(data.extractedText[1].text, 2, 'The example bars show MUFA abundance.', 'Caption');
      const panel = { page: 2, label: 'Figure panel', x: 0.2, y: 0.3, width: 0.35, height: 0.25 };
      expect(
        (await f.post(version + '/selections', { ...cap, figure: { ...panel, width: 1 } })).statusCode,
      ).toBe(400);
      for (const item of [row, { ...cap, figure: panel }, { ...cap, figure: panel }]) {
        const result = await f.post(version + '/selections', item);
        expect(result.statusCode, result.body).toBe(200);
      }
      download = true;
      const retried = await f.post(path + '/acquire');
      expect(retried.json().versions).toHaveLength(1);
      expect(retried.json().selections).toHaveLength(2);
      expect(urls).not.toContain('https://example.org/wrong');
      const alternative = Buffer.concat([bytes, Buffer.from('\n% corrected PDF\n')]);
      const replaced = await f.upload(alternative, path + '/acquire');
      expect(replaced.statusCode, replaced.body).toBe(200);
      expect(replaced.json().versions).toHaveLength(2);
      expect((await f.get(version + '/pdf')).rawPayload).toEqual(bytes);
      expect((await f.get(path)).json().selections[1]).toMatchObject({
        quote: cap.quote,
        source: { revisionRef: { id: original } },
        figure: panel,
      });
      const direct = (await f.post(prefix, { method: 'url', value: 'https://example.org/paper.pdf' })).json();
      const fromUrl = await f.post(prefix + '/' + direct.id + '/acquire');
      expect(fromUrl.statusCode, fromUrl.body).toBe(200);
      expect(fromUrl.json().status).toBe('ready');
      const directVersion =
        prefix + '/' + direct.id + '/versions/' + fromUrl.json().versions[0].revisionRef.id;
      expect((await f.get(directVersion)).json().acquisition).toMatchObject({
        method: 'url',
        resolvedUrl: 'https://example.org/paper.pdf',
      });
      for (const url of [path, version, version + '/pdf'])
        expect((await f.get(url, other)).statusCode).toBe(404);
      expect((await f.post(version + '/selections', row, other)).statusCode).toBe(404);
      const otherReview = await f.upload(bytes, prefix + '/upload', other);
      expect(otherReview.json().id).not.toBe(direct.id);
      expect(
        (await f.get(prefix + '/' + otherReview.json().id + '/versions/' + original, other)).statusCode,
      ).toBe(404);
    } finally {
      await f.close();
    }
  }, 90000);
  it('tries the publisher when an indexed PDF is unavailable', async () => {
    const bytes = await readFile(synthetic);
    const result = await acquireRemote({ method: 'doi', value: '10.1234/example' }, async (url) => {
      const metadata = (data: object) => ({
        url,
        contentType: 'application/json',
        bytes: Buffer.from(JSON.stringify(data)),
      });
      if (url.includes('/search?'))
        return metadata({
          resultList: {
            result: [
              {
                doi: '10.1234/example',
                fullTextUrlList: {
                  fullTextUrl: [{ documentStyle: 'pdf', url: 'https://example.org/unavailable' }],
                },
              },
            ],
          },
        });
      if (url.includes('/works/'))
        return metadata({
          message: {
            DOI: '10.1234/example',
            link: [{ 'content-type': 'application/pdf', URL: 'https://example.org/available' }],
          },
        });
      if (url.endsWith('/available')) return { url, bytes, contentType: 'application/pdf' };
      throw new Error('No full text here');
    });
    expect(result.pdf?.bytes.equals(bytes)).toBe(true);
  });

  it('follows the landing page citation PDF for the matching DOI', async () => {
    const bytes = await readFile(synthetic);
    const doi = '10.1234/example';
    let declared = doi;
    const fetcher: PaperFetch = async (url) => {
      if (url.startsWith('https://doi.org/')) {
        const html =
          '<meta content="' +
          declared +
          '" name="citation_doi"><meta name="citation_pdf_url" content="file?id=1&amp;format=pdf">';
        return {
          url: 'https://journal.example/article/full',
          contentType: 'text/html',
          bytes: Buffer.from(html),
        };
      }
      if (url === 'https://journal.example/article/file?id=1&format=pdf')
        return { url, contentType: 'application/pdf', bytes };
      throw new Error('Unavailable');
    };
    expect((await acquireRemote({ method: 'doi', value: doi }, fetcher)).pdf?.bytes).toEqual(bytes);
    declared = '10.1234/another';
    expect((await acquireRemote({ method: 'doi', value: doi }, fetcher)).pdf).toBeUndefined();
  });
  it('anchors the second occurrence and surfaces the image-only page', async () => {
    const f = await fixture();
    try {
      const upload = await f.upload(repeatedAndScannedPdf());
      expect(upload.statusCode, upload.body).toBe(200);
      const review = upload.json(),
        path = prefix + '/' + review.id,
        version = path + '/versions/' + review.versions[0].revisionRef.id;
      const data = (await f.get(version)).json(),
        text = data.extractedText[0].text as string;
      const quote = 'Repeated sentence.';
      const first = text.indexOf(quote),
        second = text.lastIndexOf(quote);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(second).toBeGreaterThan(first);
      const line = text.substring(0, second).split('\n');
      const column = line.at(-1)!.length;
      const anchor = {
        label: 'Second occurrence',
        page: 1,
        firstLine: line.length,
        lastLine: line.length,
        startColumn: column,
        endColumn: column + quote.length,
      };
      const saved = await f.post(version + '/selections', { text: anchor, quote });
      expect(saved.json().selections[0]).toMatchObject({ text: anchor, quote });
      expect(data.pageMethods[1]).toEqual({ page: 2, method: 'ocr' });
      if (!data.extractedText[1].text.trim()) expect(data.extractionDiagnostics.length).toBeGreaterThan(0);
    } finally {
      await f.close();
    }
  }, 90000);

  it('keeps PDFs out of the shared storage browser and repairs corrupted retained bytes on retry', async () => {
    const f = await fixture();
    try {
      const bytes = await readFile(synthetic);
      const review = (await f.upload(bytes)).json();
      const hash = createHash('sha256').update(bytes).digest('hex');
      const userKey = createHash('sha256').update(owner).digest('hex');
      const key = ['.cl-private-papers', userKey, hash + '.pdf'].join('/');
      const shared = f.storage.getProvider('papers');
      expect(await f.storage.browse('papers')).toEqual([]);
      await expect(shared.read(key)).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
      await expect(shared.delete('')).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
      const pdf = prefix + '/' + review.id + '/versions/' + review.versions[0].revisionRef.id + '/pdf';
      await writeFile(join(f.mountPath, key), 'truncated');
      expect((await f.get(pdf)).statusCode).toBe(500);
      expect((await f.upload(bytes)).json().versions).toHaveLength(1);
      expect((await f.get(pdf)).rawPayload).toEqual(bytes);
    } finally {
      await f.close();
    }
  }, 90000);

  it.skipIf(!process.env.WHEELOCK_PDF)(
    'retains Wheelock bytes, both Table 1 cells and the Figure 2 Liver/MUFA panel',
    async () => {
      const bytes = await readFile(process.env.WHEELOCK_PDF!);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(
        'f9c1fde70100bfaa1ce2728aace373c5a5cf8e96abf55139fcb9f432a9d36840',
      );
      const f = await fixture();
      try {
        const uploaded = await f.upload(bytes);
        expect(uploaded.statusCode, uploaded.body).toBe(200);
        const review = uploaded.json(),
          path = prefix + '/' + review.id,
          version = path + '/versions/' + review.versions[0].revisionRef.id;
        const paper = (await f.get(version)).json();
        expect(paper.extractedText).toHaveLength(9);
        const pages = paper.extractedText as Array<{ pageNumber: number; text: string }>;
        const table = pages[4]!.text,
          line = table.split('\n')[30]!;
        for (const [label, token] of [
          ['Total FA', '+1.3'],
          ['MUFA', '+3.1'],
        ] as const) {
          const i = line.indexOf(token);
          const result = await f.post(version + '/selections', {
            quote: token,
            text: {
              label,
              page: 5,
              firstLine: 31,
              lastLine: 31,
              startColumn: i,
              endColumn: i + token.length,
            },
          });
          expect(result.statusCode, result.body).toBe(200);
        }
        const caption = passage(
          pages[2]!.text,
          3,
          'The MUFA concentrations were substantially increased in all liver\nphospholipid classes, including cardiolipin (CL).',
          'Figure 2 caption',
        );
        const figure = {
          page: 3,
          label: 'Figure 2 · Liver · MUFA',
          x: 0.256,
          y: 0.692,
          width: 0.261,
          height: 0.069,
        };
        const response = await f.post(version + '/selections', { ...caption, figure });
        expect(response.statusCode, response.body).toBe(200);
        expect((await f.get(path)).json().selections.at(-1)).toMatchObject({
          quote: caption.quote,
          text: { firstLine: 18, lastLine: 19 },
          figure,
        });
        expect((await f.get(version + '/pdf')).rawPayload.equals(bytes)).toBe(true);
      } finally {
        await f.close();
      }
    },
    90000,
  );
});

// A two-page redistributable PDF: repeated native text, followed by an image without a text layer.
function repeatedAndScannedPdf(): Buffer {
  const page = (contents: number) =>
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 250 250] /Resources << /Font << /F1 7 0 R >> >> /Contents ' +
    contents +
    ' 0 R >>';
  const stream = (content: string) =>
    '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    page(4),
    stream('BT /F1 11 Tf 10 220 Td (Repeated sentence.) Tj 0 -20 Td (Repeated sentence.) Tj ET'),
    page(6),
    stream('q 80 0 0 80 20 20 cm BI /W 8 /H 8 /BPC 1 /CS /G /F /AHx ID AA55AA55AA55AA55> EI Q'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let data = '%PDF-1.4\n';
  const offsets: string[] = ['0000000000 65535 f '];
  objects.forEach((object, i) => {
    offsets.push(String(data.length).padStart(10, '0') + ' 00000 n ');
    data += String(i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const xref = data.length;
  data +=
    'xref\n0 ' +
    offsets.length +
    '\n' +
    offsets.join('\n') +
    '\ntrailer\n<< /Size ' +
    offsets.length +
    ' /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  return Buffer.from(data, 'ascii');
}
