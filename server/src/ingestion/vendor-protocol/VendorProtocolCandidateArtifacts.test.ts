import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createVendorProtocolDocumentFromText, extractVendorProtocolCandidate } from './VendorProtocolPdf.js';
import { candidateArtifactRelPath, readCandidateArtifact, writeCandidateArtifact } from './VendorProtocolCandidateService.js';

describe('handbook candidate persistence', () => {
  it('round-trips long sibling ids without overwriting their shared filename prefix', async () => {
    const root = await mkdtemp(join(tmpdir(), 'candidate-artifacts-'));
    try {
      const prefix = 'vendor-protocol-dneasy-blood-pdf__purification-of-total-dna-from-animal-blood-or-cells-';
      const ids = [prefix + 'spin-column-protocol', prefix + 'dneasy-96-protocol'];
      expect(new Set(ids.map(candidateArtifactRelPath)).size).toBe(2);
      for (const id of ids) {
        const document = createVendorProtocolDocumentFromText('Protocol\n1. Mix sample.', { documentId: id, filename: 'test.txt' });
        await writeCandidateArtifact(root, extractVendorProtocolCandidate(document), id);
      }
      for (const id of ids) expect((await readCandidateArtifact(root, id))?.source.documentId).toBe(id);

      const oldId = 'long-'.repeat(30) + 'a';
      const candidate = extractVendorProtocolCandidate(createVendorProtocolDocumentFromText('Protocol\n1. Mix sample.', {documentId: oldId, filename: 'test.txt'}));
      const dir = join(root, 'artifacts/foundry/protocol-candidates');
      await mkdir(dir, {recursive: true});
      await writeFile(join(dir, oldId.slice(0,100)+'.json'), JSON.stringify(candidate));
      expect((await readCandidateArtifact(root, oldId))?.source.documentId).toBe(oldId);
      expect(await readCandidateArtifact(root, 'long-'.repeat(30) + 'b')).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
