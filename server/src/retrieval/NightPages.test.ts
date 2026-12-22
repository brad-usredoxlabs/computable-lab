import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassageIndex, type Manifest } from './PassageIndex.js';
import { projectPassages, type Passage } from './PassageAdapters.js';
import { loadPassagePolicy } from './policy.js';
import type { Citation } from './types.js';

// Night pages: a selected passage must still link to its ORIGINAL page and quote
// after the index file is closed and reopened. Covers blank pages (which the
// pdf-pages projection skips), repeated headings across pages/documents, and a
// revised manual whose pages shifted. Native services only; fictional records;
// deterministic literal fixtures; disposable file-backed SQLite databases.
const policy = loadPassagePolicy();

const manifest = (key: string, recordId: string, headerHash: string): Manifest => ({
    key,
    recordId,
    adapterId: 'extracted-documents',
    adapterVersion: '1',
    extractorVersion: policy.extractorVersion,
    sourceHash: headerHash.repeat(64),
    headerHash,
    state: 'ready',
    sourceState: 'current',
});

// Build reopenable citations from projected passages, mirroring how a
// record-commit locator carries the page anchor and the verbatim excerpt.
const citationsFor = (recordId: string, contentHash: string, passages: Passage[]): Citation[] =>
    passages.map(passage => {
        if (passage.anchor.kind !== 'page') throw new Error('Expected a page anchor for ' + recordId);
        const locator = {
            kind: 'record-commit' as const,
            recordId,
            schemaId: 'https://computable-lab.com/schema/computable-lab/vendor-pdf.schema.yaml',
            repositoryId: 'repo-nightpages',
            commit: 'e'.repeat(40),
            path: 'records/vendor-pdf.yaml',
            blobHash: 'f'.repeat(40),
            contentHash,
            fieldPath: passage.fieldPath,
            adapter: { id: 'extracted-documents', version: '1' },
            anchor: passage.anchor,
            textHash: passage.textHash,
        };
        return {
            id: 'cit-' + recordId + '-' + passage.anchor.pageNumber,
            sourceClass: 'extracted-document',
            meaning: 'document',
            sourceState: 'current',
            excerpt: passage.text,
            locator,
        };
    });

const pageOf = (citation: Citation) => (citation.locator.anchor as { kind: string; pageNumber?: number }).pageNumber;

describe('passage index reopen: original page and quote linkage', () => {
    it('links a selected passage to its original page and verbatim quote after reopen, with blank pages skipping without shifting numbering', async () => {
        // Fictional Halberd P-9 printer manual, revision 1. Page 3 is blank in
        // the original file; the projection must skip it without absorbing or
        // shifting the numbering of any neighbouring page.
        const quotes: Record<number, string> = {
            1: 'Cover: Halberd P-9 printer manual, revision 1. Synthetic fixture document.',
            2: 'Safety. Never open the fuser while the Halberd P-9 is printing.',
            4: 'The drum unit seats with a single click at the rear rail of the Halberd P-9.',
            5: 'Maintenance. Replace the wiper pad every fifty thousand pages.',
        };
        const blankPage = '   \t \n  ';
        const payload = {
            extractedText: [
                { pageNumber: 1, text: quotes[1]! },
                { pageNumber: 2, text: quotes[2]! },
                { pageNumber: 3, text: blankPage },
                { pageNumber: 4, text: quotes[4]! },
                { pageNumber: 5, text: quotes[5]! },
            ],
        };
        const root = mkdtempSync(join(tmpdir(), 'nightpages-printer-'));
        let index: PassageIndex | undefined;
        try {
            const projection = await projectPassages(payload, 'extracted-documents', policy);
            expect(projection.state).toBe('ready');
            // Sanity before persistence: the blank page yields no passage at all.
            expect(projection.passages).toHaveLength(4);
            expect(projection.passages.some(passage => passage.anchor.kind === 'page' && passage.anchor.pageNumber === 3)).toBe(false);

            const key = 'printer-blank-pages';
            index = new PassageIndex(join(root, 'index.sqlite'), policy);
            index.put(manifest(key, 'PRINTER-HALBERD-P9', 'aaaaaaa'), citationsFor('PRINTER-HALBERD-P9', 'b'.repeat(64), projection.passages), true);
            index.close();
            index = undefined;

            // Reopen the same file with a fresh index instance.
            index = new PassageIndex(join(root, 'index.sqlite'), policy);
            expect(index.manifest(key)).toBeDefined();
            expect(index.manifest(key)!.state).toBe('ready');
            expect(index.manifest(key)!.adapterId).toBe('extracted-documents');

            const rows = index.passages([key], 100);
            expect(rows).toHaveLength(4);
            const pageNumbers = rows.map(row => pageOf(row.citation)).sort((a, b) => a - b);
            // Blank page 3 produced nothing and neighbours keep their exact numbers.
            expect(pageNumbers).toEqual([1, 2, 4, 5]);
            for (const row of rows) {
                const pageNumber = pageOf(row.citation)!;
                expect(row.citation.locator.anchor.kind).toBe('page');
                expect(row.citation.locator.anchor.kind === 'page' && row.citation.locator.anchor.pageNumber).toBe(pageNumber);
                // Verbatim quote equality against the original literal fixture.
                expect(row.citation.excerpt).toBe(quotes[pageNumber]!);
            }
            // The specifically selected passage (page 4) still links to page 4
            // and its original quote verbatim after reopen.
            const selected = rows.find(row => pageOf(row.citation) === 4);
            expect(selected).toBeDefined();
            expect(selected!.citation.excerpt).toBe('The drum unit seats with a single click at the rear rail of the Halberd P-9.');
            expect(pageOf(selected!.citation)).toBe(4);
            expect(rows.every(row => row.manifestKey === key)).toBe(true);
        }
        finally {
            index?.close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('resolves repeated headings to their own pages and verbatim quotes after reopen, without cross-attribution', async () => {
        // The same heading word "Safety" occurs on two pages of the printer
        // manual; the camera manual repeats "Battery" across its pages. Each
        // occurrence must survive reopen as its own page anchor with its own
        // verbatim quote.
        const printerQuotes: Record<number, string> = {
            2: 'Safety. Keep hands clear of the fuser during a Halberd P-9 print run.',
            6: 'Safety. The Safety interlock opens the top cover only when the Halberd P-9 is idle.',
        };
        const cameraQuotes: Record<number, string> = {
            1: 'Battery. Insert two AA cells with the Battery contacts facing the lens side.',
            9: 'Battery. Cold weather halves the Battery runtime of the Mirefeld K2.',
        };
        const printer = {
            extractedText: [
                { pageNumber: 1, text: 'Cover: Halberd P-9 printer manual, repeated-heading fixture.' },
                { pageNumber: 2, text: printerQuotes[2]! },
                { pageNumber: 3, text: 'Paper path diagram for the Halberd P-9.' },
                { pageNumber: 6, text: printerQuotes[6]! },
            ],
        };
        const camera = {
            extractedText: [
                { pageNumber: 1, text: cameraQuotes[1]! },
                { pageNumber: 5, text: 'Mirefeld K2 shutter calibration chart.' },
                { pageNumber: 9, text: cameraQuotes[9]! },
            ],
        };
        const root = mkdtempSync(join(tmpdir(), 'nightpages-headings-'));
        let index: PassageIndex | undefined;
        try {
            const printerProjection = await projectPassages(printer, 'extracted-documents', policy);
            const cameraProjection = await projectPassages(camera, 'extracted-documents', policy);
            expect(printerProjection.state).toBe('ready');
            expect(cameraProjection.state).toBe('ready');

            index = new PassageIndex(join(root, 'index.sqlite'), policy);
            index.put(manifest('printer-repeated-heading', 'PRINTER-HALBERD-P9', 'ccccccc'), citationsFor('PRINTER-HALBERD-P9', 'd'.repeat(64), printerProjection.passages), true);
            index.put(manifest('camera-repeated-heading', 'CAMERA-MIREFELD-K2', 'eeeeeee'), citationsFor('CAMERA-MIREFELD-K2', 'a'.repeat(64), cameraProjection.passages), true);
            index.close();
            index = undefined;

            index = new PassageIndex(join(root, 'index.sqlite'), policy);
            const printerRows = index.passages(['printer-repeated-heading'], 100);
            const cameraRows = index.passages(['camera-repeated-heading'], 100);
            expect(printerRows).toHaveLength(4);
            expect(cameraRows).toHaveLength(3);

            // Each "Safety" occurrence resolves to its own page and verbatim quote.
            for (const [pageNumber, quote] of Object.entries(printerQuotes)) {
                const occurrences = printerRows.filter(row => row.citation.excerpt.includes('Safety'));
                const row = printerRows.find(r => pageOf(r.citation) === Number(pageNumber));
                expect(row, 'printer page ' + pageNumber).toBeDefined();
                expect(row!.citation.excerpt).toBe(quote);
                expect(pageOf(row!.citation)).toBe(Number(pageNumber));
                expect(row!.citation.locator.anchor.kind).toBe('page');
            }
            // No cross-attribution inside the printer key: no printer passage
            // carries camera wording.
            expect(printerRows.some(row => row.citation.excerpt.includes('Mirefeld'))).toBe(false);
            expect(printerRows.some(row => row.citation.excerpt.includes('AA cells'))).toBe(false);
            // Exactly two distinct Safety pages survive, each with its own quote.
            const safetyPages = printerRows.filter(row => row.citation.excerpt.includes('Safety')).map(row => pageOf(row.citation));
            expect(safetyPages.sort((a, b) => a - b)).toEqual([2, 6]);

            // The camera manual's repeated "Battery" heading behaves identically.
            for (const [pageNumber, quote] of Object.entries(cameraQuotes)) {
                const row = cameraRows.find(r => pageOf(r.citation) === Number(pageNumber));
                expect(row, 'camera page ' + pageNumber).toBeDefined();
                expect(row!.citation.excerpt).toBe(quote);
                expect(pageOf(row!.citation)).toBe(Number(pageNumber));
                expect(row!.citation.locator.anchor.kind).toBe('page');
            }
            const batteryPages = cameraRows.filter(row => row.citation.excerpt.includes('Battery')).map(row => pageOf(row.citation));
            expect(batteryPages.sort((a, b) => a - b)).toEqual([1, 9]);
            // No cross-attribution across documents: camera passages never carry
            // printer wording.
            expect(cameraRows.some(row => row.citation.excerpt.includes('Halberd'))).toBe(false);
        }
        finally {
            index?.close();
            rmSync(root, { recursive: true, force: true });
        }
    });

    it('keeps a revised manual resolvable per generation: shifted pages link to their own revision after reopen', async () => {
        // Revision 1 puts quote Q on page 4. Revision 2 inserts three pages
        // above it, so Q shifts to page 7. Both generations live under distinct
        // manifest keys for the same record; revision 2 is current.
        const quote = 'The drum unit seats with a single click at the rear rail of the Halberd P-9.';
        const revision1 = {
            extractedText: [
                { pageNumber: 1, text: 'Halberd P-9 manual, revision 1.' },
                { pageNumber: 4, text: quote },
            ],
        };
        const revision2 = {
            extractedText: [
                { pageNumber: 1, text: 'Halberd P-9 manual, revision 2.' },
                { pageNumber: 2, text: 'Added: regulatory compliance notice for revision 2.' },
                { pageNumber: 3, text: 'Added: recycled toner cartridge guidance for revision 2.' },
                { pageNumber: 4, text: 'Added: firmware update checklist for revision 2.' },
                { pageNumber: 7, text: quote },
            ],
        };
        const root = mkdtempSync(join(tmpdir(), 'nightpages-revision-'));
        let index: PassageIndex | undefined;
        try {
            const first = await projectPassages(revision1, 'extracted-documents', policy);
            const second = await projectPassages(revision2, 'extracted-documents', policy);
            expect(first.state).toBe('ready');
            expect(second.state).toBe('ready');

            index = new PassageIndex(join(root, 'index.sqlite'), policy);
            index.put(manifest('printer-v1', 'PRINTER-HALBERD-P9', 'aaaaaaa'), citationsFor('PRINTER-HALBERD-P9', 'b'.repeat(64), first.passages), true);
            index.put(manifest('printer-v2', 'PRINTER-HALBERD-P9', 'ccccccc'), citationsFor('PRINTER-HALBERD-P9', 'd'.repeat(64), second.passages), true);
            index.close();
            index = undefined;

            index = new PassageIndex(join(root, 'index.sqlite'), policy);
            // Both historical manifests remain resolvable after reopen.
            expect(index.manifest('printer-v1')).toBeDefined();
            expect(index.manifest('printer-v2')).toBeDefined();

            // Revision 1 still links Q to its ORIGINAL page 4.
            const v1Rows = index.passages(['printer-v1'], 100);
            expect(v1Rows).toHaveLength(2);
            const v1Quote = v1Rows.find(row => row.citation.excerpt === quote);
            expect(v1Quote, 'revision 1 must retain the verbatim quote').toBeDefined();
            expect(pageOf(v1Quote!.citation)).toBe(4);
            expect(v1Quote!.citation.locator.anchor.kind).toBe('page');
            expect(v1Rows.some(row => pageOf(row.citation) === 7)).toBe(false);

            // Revision 2 links Q to its shifted page 7.
            const v2Rows = index.passages(['printer-v2'], 100);
            expect(v2Rows).toHaveLength(5);
            const v2Quote = v2Rows.find(row => row.citation.excerpt === quote);
            expect(v2Quote, 'revision 2 must retain the verbatim quote').toBeDefined();
            expect(pageOf(v2Quote!.citation)).toBe(7);
            expect(v2Quote!.citation.locator.anchor.kind).toBe('page');

            // The current pointer follows revision 2, and the old generation is
            // still queryable by its own key.
            const current = index.current().filter(row => row.record_id === 'PRINTER-HALBERD-P9');
            expect(current).toHaveLength(1);
            expect(current[0]!.manifest_key).toBe('printer-v2');
            expect(index.passages(['printer-v1', 'printer-v2'], 100)).toHaveLength(7);
        }
        finally {
            index?.close();
            rmSync(root, { recursive: true, force: true });
        }
    });
});