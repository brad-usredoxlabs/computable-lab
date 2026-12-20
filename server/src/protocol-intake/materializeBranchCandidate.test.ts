import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { decodeVendorProtocolPdf, extractVendorProtocolCandidate } from '../ingestion/vendor-protocol/VendorProtocolPdf.js';
import { deriveDecisionTree } from './deriveDecisionTree.js';
import { materializeBranchCandidate } from './materializeBranchCandidate.js';
import { buildVendorProtocolCompilePrompt } from '../ingestion/vendor-protocol/VendorProtocolEventGraphDraftService.js';

const pdf = new URL('../../../resources/vendor_pdfs/_d4302_d4306_d4308_zymobiomics-96_magbead_dna_kit.pdf', import.meta.url);

describe('branch instructions from the actual Zymo PDF', () => {
  it.each([
    ['branch-1', '550', '750', '4,000', '10,000'],
    ['branch-2', '750', '550', '10,000', '4,000'],
  ])('specializes soil + %s while retaining shared steps and the source', async (conditionId, volume, otherVolume, force, otherForce) => {
    const candidate = extractVendorProtocolCandidate(await decodeVendorProtocolPdf(await readFile(pdf), { filename: 'zymo.pdf', documentId: 'zymo' }));
    const before = JSON.stringify(candidate);
    const tree = deriveDecisionTree({ documentId: 'zymo', steps: candidate.steps, tables: candidate.tables, protocolSections: candidate.sections, scaleOptions: [] });
    const equipment = tree.axes.find((axis) => axis.origin === 'document_branch')!;
    const samples = tree.axes.find((axis) => axis.origin === 'document_table')!;
    const soil = samples.conditions.find((condition) => condition.label === 'Soil')!;
    const resolved = materializeBranchCandidate(candidate, tree.axes, { [equipment.axisId]: conditionId, [samples.axisId]: soil.id! });
    expect(resolved.steps).toHaveLength(conditionId === 'branch-1' ? 17 : 16);
    expect(resolved.steps[0]!.sourceText).toContain(`${volume} µl`);
    expect(resolved.steps[0]!.sourceText).not.toContain(`${otherVolume} µl`);
    expect(resolved.steps[0]!.sourceText).toContain('Sample Type: Soil; Maximum Input: 100 mg');
    expect(resolved.steps[0]!.sourceText).not.toContain('Feces');
    expect(resolved.steps[0]!.sourceText).toContain('Note:');
    expect(resolved.steps.find((step) => step.id === 'step-4')!.sourceText).toContain(force);
    expect(resolved.steps.find((step) => step.id === 'step-4')!.sourceText).not.toContain(otherForce);
    const prompt = buildVendorProtocolCompilePrompt(resolved);
    expect(prompt).toContain(resolved.steps.at(-1)!.sourceText.split('\n')[0]!);
    expect(prompt).not.toContain(`${otherVolume} µl`);
    expect(JSON.stringify(candidate)).toBe(before);
  });
});
