import Database from 'better-sqlite3';
import { registerDocumentLibrary } from '../../api/routes/document-library.js';
import { Gather } from '../../workspace/Gather.js';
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
import { acquireRemote, publisherDoi, type PaperFetch } from './PaperAcquisition.js';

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
    blobs,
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
      const imagePath =
        prefix + '/' + ready.reviewId + '/versions/' + ready.version.revisionRef.id + '/pages/1/image';
      expect((await f.get(imagePath)).json()).toMatchObject({
        mimeType: 'image/png',
        data: expect.stringMatching(/^iVBOR/),
      });
      expect((await f.get(imagePath, other)).statusCode).not.toBe(200);
      expect((await f.get(imagePath + '?anchor=missing')).statusCode).not.toBe(200);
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
      const excerpt = page.text.trim().slice(0, 80);
      const savedPanel = (
        await f.post(
          prefix + '/' + ready.reviewId + '/versions/' + ready.version.revisionRef.id + '/selections',
          {
            ...passage(page.text, page.pageNumber, excerpt, 'Chart'),
            figure: { x: 0.1, y: 0.1, width: 0.4, height: 0.4, label: 'Chart', page: page.pageNumber },
          },
        )
      ).json();
      const anchor = savedPanel.selections[0].id;
      expect((await f.get(imagePath + '?anchor=' + anchor)).json().data).toMatch(/^iVBOR/);
      const citePanel = (version: string) =>
        prepare(
          'INSERT INTO evidence(contextId,resultId,assessment,target,publication,page,quote,paperVersion,anchorId) VALUES (' +
            [
              'CTX-example',
              'AOUT-test',
              'supports',
              claim.writes[0]!.recordId,
              ready.reviewId,
              String(page.pageNumber),
              excerpt,
              version,
              anchor,
            ]
              .map((x) => JSON.stringify(x))
              .join(',') +
            ');',
        );
      await expect(citePanel('REV-ABC')).rejects.toThrow();
      expect((await citePanel(ready.version.revisionRef.id)).writes[0]?.payload).toMatchObject({
        sources: [{}, {}, { paperAnchors: [{ id: anchor }] }],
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
  it('resolves exact publisher IDs and saves indexed abstracts and references through PDF upgrades', async () => {
    const doi = '10.1234/example',
      pii = 'S0000000000000000';
    const link = 'https://www.sciencedirect.com/science/article/pii/' + pii;
    let matches = 1;
    const fetcher: PaperFetch = async (url) => {
      const json = (body: object) => ({
        url,
        bytes: Buffer.from(JSON.stringify(body)),
        contentType: 'application/json',
      });
      if (url.includes('alternative-id'))
        return json({
          message: { 'total-results': matches, items: [{ 'alternative-id': [pii], DOI: doi }] },
        });
      if (url.includes('/search?'))
        return json({
          resultList: { result: [{ doi, title: 'Test paper', abstractText: 'Study summary', pmid: '456' }] },
        });
      if (url.includes('/works/'))
        return json({
          message: { DOI: doi, reference: [{ DOI: '10.1234/ref', 'article-title': 'Prior work' }] },
        });
      throw Error('HTTP 403');
    };
    expect(await publisherDoi(link, fetcher)).toBe(doi);
    matches = 2;
    expect(await publisherDoi(link, fetcher)).toBeUndefined();
    const f = await fixture(fetcher);
    try {
      const selected = await f.post(prefix, { method: 'doi', value: doi });
      const path = prefix + '/' + selected.json().id;
      const acquired = await f.post(path + '/acquire');
      expect(acquired.statusCode, acquired.body).toBe(200);
      const citation = {
        doi,
        abstract: 'Study summary',
        source: 'europepmc',
        bibliography: { source: 'crossref', references: [{ text: 'Prior work', doi: '10.1234/ref' }] },
      };
      expect(acquired.json()).toMatchObject({ status: 'needs-upload', versions: [], citation });
      const upgraded = await f.upload(await readFile(synthetic), path + '/acquire?fileName=mine.pdf');
      expect(upgraded.json()).toMatchObject({ status: 'ready', citation });
    } finally {
      await f.close();
    }
  }, 90000);
  it('retains multiple supplements independently of PDF availability and retries only missing files', async () => {
    let recovered = false,
      reads = 0;
    const f = await fixture(async (url) => {
      if (url.startsWith('https://doi.org/'))
        return {
          url: 'https://journal.example/article',
          contentType: 'text/html',
          bytes: Buffer.from(
            '<a href="/supp1.csv">Supplement 1</a><a href="/supp1.csv">Duplicate</a><a href="other.txt">Supporting information</a><a href="supp3.pdf">Supplement</a><a href="other.pdf">References</a>',
          ),
        };
      if (url.endsWith('supp1.csv')) {
        reads++;
        return { url, contentType: 'text/csv', bytes: Buffer.from('n,value') };
      }
      if (url.endsWith('other.txt')) return { url, contentType: 'text/plain', bytes: Buffer.from('extra') };
      if (url.endsWith('supp3.pdf'))
        return recovered
          ? { url, contentType: 'application/pdf', bytes: await readFile(synthetic) }
          : { url, contentType: 'text/html', bytes: Buffer.from('<html>login</html>') };
      throw Error('Unavailable');
    });
    try {
      const path =
        prefix + '/' + (await f.post(prefix, { method: 'doi', value: '10.1234/example' })).json().id;
      const result = await f.post(path + '/acquire');
      expect(result.statusCode, result.body).toBe(200);
      const files = result.json().supplements;
      expect(files).toHaveLength(3);
      expect(files.filter((s: { saved?: unknown }) => s.saved)).toHaveLength(2);
      const csv = files.find((s: { name: string }) => s.name === 'supp1.csv');
      const link = path + '/supplements/' + csv.saved.sha256;
      expect((await f.get(link)).body).toBe('n,value');
      expect((await f.get(link, other)).statusCode).not.toBe(200);
      recovered = true;
      const retry = (await f.post(path + '/acquire')).json();
      expect(retry.supplements.every((s: { saved?: unknown }) => s.saved)).toBe(true);
      expect(reads).toBe(1);
      const attached = (
        await f.upload(await readFile(synthetic), path + '/acquire?fileName=paper.pdf')
      ).json();
      expect(attached.supplements).toEqual(retry.supplements);
    } finally {
      await f.close();
    }
  }, 90000);
  it('uses a nested download button and keeps temporary credentials out of the paper record', async () => {
    const bytes = await readFile(synthetic);
    const f = await fixture(async (url) => {
      if (url.startsWith('https://doi.org/'))
        return {
          url: 'https://journal.example/article',
          contentType: 'text/html',
          bytes: Buffer.from('<a href="/main.pdf?X-Amz-Signature=temporary"><span>Download PDF</span></a>'),
        };
      if (url === 'https://journal.example/main.pdf?X-Amz-Signature=temporary')
        return { url, bytes, contentType: 'application/pdf' };
      throw Error('Unavailable');
    });
    try {
      const path =
        prefix + '/' + (await f.post(prefix, { method: 'doi', value: '10.1234/example' })).json().id;
      const result = (await f.post(path + '/acquire')).json();
      expect(result.status).toBe('ready');
      const version = await f.get(path + '/versions/' + result.versions[0].revisionRef.id);
      expect(version.json().acquisition.resolvedUrl).toBe('https://journal.example/main.pdf');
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
function repeatedAndScannedPdf(first = 'Repeated sentence.', second = 'Repeated sentence.'): Buffer {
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
    stream('BT /F1 11 Tf 10 220 Td (' + first + ') Tj 0 -20 Td (' + second + ') Tj ET'),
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

import { gatherPaper } from '../../workspace/GatherSources.js';
import { PaperSourceWorkbench } from './PaperSourceWorkbench.js';
it('opens a gathered paper at the saved revision and reuses the same upload', async () => {
  const f = await fixture();
  try {
    const service = new PaperSourceWorkbench(f.ctx, f.blobs);
    const bytes = await readFile(synthetic);
    const first = await gatherPaper(service, owner, 'file', 'paper.pdf', bytes, 'paper.pdf');
    expect(first.ready).toBe(true);
    expect(first.route).toContain('&version=REV-');
    const second = await gatherPaper(service, owner, 'file', 'paper.pdf', bytes, 'paper.pdf');
    expect(second).toMatchObject({ id: first.id, version: first.version, reused: true });
  } finally {
    await f.close();
  }
}, 60000);

it('returns a browser PDF and two files from the same page to one private paper through Gather', async () => {
  const f = await fixture(async () => {
    throw Error('Offline');
  });
  const library = Fastify();
  try {
    const service = new PaperSourceWorkbench(f.ctx, f.blobs, async () => {
      throw Error('Offline');
    });
    const { id } = await service.select(
      owner,
      { method: 'doi', value: '10.1234/paper' },
      {
        title: 'Study',
        abstract: 'Existing abstract',
        source: 'crossref',
        retrievedAt: new Date().toISOString(),
        doi: '10.1234/paper',
        authors: '',
        journal: '',
        year: '',
        pmid: '',
        pmcid: '',
        url: 'https://example.org/paper',
      },
    );
    await service.acquire(owner, id);
    const ids = new Set([id]);
    Object.assign(f.ctx, { sourceReads: { view: async () => ({ ids }) } });
    await registerDocumentLibrary(library, f.ctx, {} as never, undefined, f.blobs);
    await library.ready();
    const db = new Database(join(f.root, 'var', 'document-intake', 'jobs.sqlite'));
    const parentItem = randomUUID(),
      parentBatch = randomUUID();
    try {
      const g = new Gather(db);
      g.create(
        owner,
        {
          id: parentBatch,
          purpose: 'What changed?',
          items: [{ id: parentItem, kind: 'file', value: 'study.pdf' }],
        },
        {} as never,
        ids,
      );
      db.prepare("UPDATE jobs SET recordId=?,state='abstract-only' WHERE id=?").run(id, parentItem);
      g.complete(owner, parentItem, '/library?doc=' + id);
    } finally {
      db.close();
    }
    const headers = { 'x-user-id': owner };
    const items = ['study.pdf', 'table1.csv', 'table2.csv'].map((value, i) => ({
      value,
      id: randomUUID(),
      kind: 'file',
      browserSource: 'https://example.org/article',
      ...(i ? {} : { acquisition: 'browser-print' }),
      attachmentRole: i ? 'supplement' : 'pdf',
    }));
    const payload = { id: randomUUID(), items, parentItem };
    const post = (body: object, user = owner) =>
      library.inject({ method: 'POST', url: '/gather', headers: { 'x-user-id': user }, payload: body });
    expect((await post(payload, other)).statusCode).not.toBe(202);
    expect(
      (
        await post({
          ...payload,
          items: [{ ...items[0], browserSource: 'https://example.org/?token=secret' }],
        })
      ).statusCode,
    ).not.toBe(202);
    const accepted = await post(payload);
    expect(accepted.statusCode, accepted.body).toBe(202);
    for (const [index, i] of items.entries()) {
      const r = await library.inject({
        method: 'POST',
        url: '/documents/uploads',
        headers: {
          ...headers,
          'content-type': 'application/octet-stream',
          'x-upload-id': i.id,
          'x-file-name': i.value,
        },
        payload: index ? Buffer.from('row,' + index) : await readFile(synthetic),
      });
      expect(r.statusCode, r.body).toBe(202);
    }
    const batch = async (key: string) =>
      (await library.inject({ url: '/gather?batch=' + key, headers })).json().batches[0];
    await vi.waitFor(async () => expect((await batch(payload.id)).summary).toBeTruthy(), { timeout: 20000 });
    expect(await batch(payload.id)).toMatchObject({
      parentBatch,
      purpose: 'What changed?',
      summary: 'Gather · 3 ready',
    });
    expect((await batch(parentBatch)).items[0].state).toBe('saved');
    const review = await service.get(owner, id);
    expect(review.citation?.abstract).toBe('Existing abstract');
    expect((await service.metadata(owner, id, review.versions[0]!.revisionRef.id)).acquisition.method).toBe(
      'browser-print',
    );
    expect(review.versions).toHaveLength(1);
    expect(review.supplements).toHaveLength(2);
    await service.acquire(owner, id);
    expect((await service.get(owner, id)).supplements).toHaveLength(2);
  } finally {
    await library.close();
    await f.close();
  }
}, 90000);

it('records retrieval outcomes and matches an emailed PDF to the owner’s abstract without another fetch', async () => {
  const offline = async () => {
    throw Error('HTTP 403 secret-query');
  };
  const f = await fixture(offline);
  const library = Fastify();
  try {
    const service = new PaperSourceWorkbench(f.ctx, f.blobs, offline);
    const title = 'Long example study of two samples';
    const doi = '10.1234/example';
    const { id } = await service.select(
      owner,
      { method: 'doi', value: doi },
      {
        title,
        doi,
        abstract: 'Stored abstract',
        source: 'crossref',
        retrievedAt: new Date().toISOString(),
        authors: '',
        journal: '',
        year: '',
        pmid: '',
        pmcid: '',
        url: 'https://example.org',
      },
    );
    const previous = await gatherPaper(service, owner, 'doi', doi);
    expect(previous.abstractOnly).toBe(true);
    expect(previous.attempt.requests).toContainEqual({
      host: 'doi.org',
      request: 'document',
      response: 'HTTP 403',
    });
    expect(JSON.stringify(previous.attempt)).not.toContain('secret-query');
    expect(await service.matchingAbstract(owner, doi, 'Different work')).toBeUndefined();
    const ids = new Set([id]);
    Object.assign(f.ctx, { sourceReads: { view: async () => ({ ids }) } });
    await registerDocumentLibrary(library, f.ctx, {} as never, undefined, f.blobs);
    await library.ready();
    const headers = { 'x-user-id': owner },
      batch = randomUUID(),
      item = randomUUID();
    const submit = await library.inject({
      method: 'POST',
      url: '/gather',
      headers,
      payload: {
        id: batch,
        reference: true,
        items: [{ id: item, kind: 'file', value: 'mail.pdf', acquisition: 'email' }],
      },
    });
    expect(submit.statusCode, submit.body).toBe(202);
    const upload = await library.inject({
      method: 'POST',
      url: '/documents/uploads',
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'x-upload-id': item,
        'x-file-name': 'mail.pdf',
      },
      payload: repeatedAndScannedPdf(title, 'Abstract DOI ' + doi),
    });
    expect(upload.statusCode, upload.body).toBe(202);
    await vi.waitFor(
      async () =>
        expect(
          (await library.inject({ url: '/gather?batch=' + batch, headers })).json().batches[0].items[0],
        ).toMatchObject({ state: 'saved', recordId: id, history: [{ via: 'email', outcome: 'saved' }] }),
      { timeout: 20000 },
    );
    const review = await service.get(owner, id);
    expect(review.citation?.abstract).toBe('Stored abstract');
    expect((await service.metadata(owner, id, review.versions[0]!.revisionRef.id)).acquisition.method).toBe(
      'email',
    );
  } finally {
    await library.close();
    await f.close();
  }
}, 60000);
