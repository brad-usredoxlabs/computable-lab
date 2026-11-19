export const pages = [{ pageNumber: 1, text: 'Adherent cells. Suspension cells. Fixation is required for fixed cells, not live cells. Prepare buffer. Stain adherent cells. Fix cells. Stain suspension cells.' }];
const provenance = { documentId: 'VPDF-TEST', pageStart: 1 };
export const candidate = {
  kind: 'vendor-protocol-candidate' as const,
  source: { documentId: 'VPDF-TEST', filename: 'test.txt', pageCount: 1 }, title: 'Source family',
  sections: [], tables: [], notes: [], outputs: [], diagnostics: [], labware: [], equipment: [],
  materials: [{ id: 'mat-buffer', label: 'Buffer', sourceText: 'Prepare buffer.', provenance, confidence: 1 }],
  steps: ['Prepare buffer.', 'Stain adherent cells.', 'Fix cells.', 'Stain suspension cells.'].map((text, i) => ({
    id: `step-${i + 1}`, stepNumber: i + 1, sourceText: text, actions: [{ actionKind: 'other' as const, sourceText: text, provenance }], conditions: {}, materials: i === 0 ? ['Buffer'] : [], equipment: [], labware: [], notes: [], branches: [], provenance, confidence: 1,
  })),
  branchAxes: [
    { axisId: 'cell-type', question: 'Which cells?', choiceKey: 'branchSelection', origin: 'document_branch' as const, evidence: [{ quote: 'Adherent cells. Suspension cells.', page: 1 }], conditions: [
      { id: 'adherent', label: 'Adherent cells', predicate: { op: 'equals', path: '$.branchSelection.cell-type', value: 'adherent' }, then_stepIds: ['step-2', 'step-3'] },
      { id: 'suspension', label: 'Suspension cells', predicate: { op: 'equals', path: '$.branchSelection.cell-type', value: 'suspension' }, then_stepIds: ['step-4'] },
    ] },
    { axisId: 'cell-state', question: 'Live or fixed?', choiceKey: 'branchSelection', origin: 'document_branch' as const, evidence: [{ quote: 'Fixation is required for fixed cells, not live cells.', page: 1 }], conditions: [
      { id: 'live', label: 'Live cells', predicate: { op: 'equals', path: '$.branchSelection.cell-state', value: 'live' }, then_stepIds: [] },
      { id: 'fixed', label: 'Fixed cells', predicate: { op: 'equals', path: '$.branchSelection.cell-state', value: 'fixed' }, then_stepIds: ['step-3'] },
    ] },
  ],
};
export const family = { kind: 'protocol', recordId: 'PRT-preview', title: 'Source family', steps: candidate.steps.map(s => ({ stepId: s.id, label: s.sourceText, ordinal: s.stepNumber, kind: 'other', intent: { semanticVerb: { canonical: 'stain' }, provenance: [{ kind: 'record', type: 'vendor-protocol-candidate', id: 'CAN-TEST', pageStart: 1 }] } })) };
