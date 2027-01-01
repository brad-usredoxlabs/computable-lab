import { describe, expect, it } from 'vitest';
import { projectProtocolBranch, validateSourceAnnotations, sourceQuestions, unmappedSourceContext } from './ProtocolWorkbenchProjection.js';
import { resolveBranchAxes } from '../protocol/BranchResolver.js';

import { pages, candidate, family } from './__fixtures__/sourceFamily.js';
describe('source-backed protocol projection', () => {
  it('surfaces uncovered introductory conditions without inventing executable steps', () => {
    const condition = 'If an alternate detector is used, first transfer the samples and follow the alternate procedure.';
    const sourcePages = [{ pageNumber: 1, text: `${condition}\n\n${pages[0]!.text}\n\n12345` }];
    const original = structuredClone(candidate);
    expect(unmappedSourceContext(candidate, sourcePages)).toContainEqual({ page: 1, text: condition });
    expect(unmappedSourceContext(candidate, [{ pageNumber: 1, text: 'Prepare buffer.' }])).toEqual([]);
    expect(candidate).toEqual(original);
  });
  it('asks conditional questions only for a procedure that can still apply', () => {
    const nested = structuredClone(candidate);
    nested.branchAxes.push({ axisId: 'suspension-readout', question: 'Which suspension readout?', choiceKey: 'branchSelection', origin: 'document_branch', evidence: [{ quote: 'Suspension cells.', page: 1 }], conditions: [
      { id: 'flow', label: 'Flow', predicate: { op: 'equals', path: '$.branchSelection.suspension-readout', value: 'flow' }, then_stepIds: ['step-4'] },
      { id: 'microscope', label: 'Microscope', predicate: { op: 'equals', path: '$.branchSelection.suspension-readout', value: 'microscope' }, then_stepIds: ['step-4'] },
    ] });
    expect(sourceQuestions(nested, {}).find(q => q.axis.axisId === 'suspension-readout')?.state).toBe('pending');
    expect(sourceQuestions(nested, { 'cell-type': 'adherent' }).find(q => q.axis.axisId === 'suspension-readout')?.state).toBe('inactive');
    expect(projectProtocolBranch(nested, family, { 'cell-type': 'adherent', 'cell-state': 'live' }).draft.steps).toHaveLength(2);
    expect(() => projectProtocolBranch(nested, family, { 'cell-type': 'suspension', 'cell-state': 'live' })).toThrow('applicable');
  });
  it('selects a concise branch while preserving the complete family and its source', () => {
    const before = JSON.stringify({ candidate, family });
    const projected = projectProtocolBranch(candidate, family, { 'cell-type': 'adherent', 'cell-state': 'live' });
    expect(projected.draft.steps.map(s => s.stepId)).toEqual(['step-1', 'step-2']);
    expect(projected.materials.map(m => m.label)).toEqual(['Buffer']);
    expect(JSON.stringify({ candidate, family })).toBe(before);
    expect(projectProtocolBranch(candidate, family, { 'cell-type': 'adherent', 'cell-state': 'fixed' }).draft.steps.map(s => s.stepId)).toEqual(['step-1', 'step-2', 'step-3']);
  });
  it('refuses missing or invented options instead of showing a partial branch', () => {
    expect(() => projectProtocolBranch(candidate, family, { 'cell-type': 'adherent' })).toThrow();
    expect(() => projectProtocolBranch(candidate, family, { 'cell-type': 'invented', 'cell-state': 'live' })).toThrow();
  });
  it('refuses invented quotations, page anchors and step references', () => {
    expect(validateSourceAnnotations(candidate, pages)).toEqual([]);
    const bad = structuredClone(candidate); bad.branchAxes[0]!.evidence[0]!.quote = 'Not in this document';
    expect(validateSourceAnnotations(bad, pages).join(' ')).toContain('evidence');
    bad.branchAxes[0]!.evidence[0] = { quote: 'Adherent cells.', page: 3 };
    expect(validateSourceAnnotations(bad, pages).length).toBeGreaterThan(0);
    bad.branchAxes[0]!.conditions[0]!.then_stepIds.push('step-missing');
    expect(validateSourceAnnotations(bad, pages).join(' ')).toContain('step-missing');
    const table = { ...candidate, tables: [{ id: 'invented-table', title: 'Unverified', headers: [], rows: [], sourceText: 'Invented preparation quantities.', provenance: { documentId: candidate.source.documentId, pageStart: 1 } }] };
    expect(validateSourceAnnotations(table, pages).join(' ')).toContain('invented-table');
  });
  it('uses conjunction for a step governed by independent axes', () => {
    const axes = candidate.branchAxes.map(a => ({ axisId: a.axisId, conditions: a.conditions, shared_stepIds: ['step-1'] }));
    const result = resolveBranchAxes({ branchAxes: axes, choices: { branchSelection: { 'cell-type': 'adherent', 'cell-state': 'live' } } as never });
    expect(result.ok && result.activeStepIds).toEqual(['step-1', 'step-2']);
  });
});

it('keeps independently numbered procedures separate, including when cited from a parent step',()=>{
  const provenance = {documentId:'VPDF-TEST',pageStart:1}
  const sections = ['main','detail'].map(id=>({id,title:id,kind:'protocol' as const,provenance}))
  const doc = {...candidate,branchAxes:[],sections,
    steps:candidate.steps.map((step,i)=>({...step,sectionId:sections[Math.floor(i/2)]!.id,stepNumber:1+i%2})),
    tables:[{id:'recipe',title:'Formulation: Buffer',headers:['Component','Amount'],rows:[{Component:'A',Amount:'1'}],sourceText:'source',provenance}]}
  const steps = family.steps.map((step,i)=>({...step,intent:{...step.intent,provenance:(i===1?sections:[sections[Math.floor(i/2)]!]).map(section=>({...step.intent.provenance[0]!,sectionId:section.id}))}}))
  const project = ()=>projectProtocolBranch(doc,{...family,steps},{})
  const view=project()
  expect(view.draft.title).toBe('main')
  expect(view.draft.steps.map(s=>s.stepId)).toEqual(['step-1','step-2'])
  expect(view.related[0]?.draft.steps.map(s=>s.ordinal)).toEqual([1,2])
  expect(view.calls).toEqual([{stepId:'step-2',sectionId:'detail'}])
  expect(view.formulations).toMatchObject([{tableId:'recipe',materialId:'mat-buffer'}])
  steps[1]!.intent.provenance.pop()
  expect(project().calls).toEqual([])
  expect(project().related).toHaveLength(1)
  doc.steps[1]!.sectionId='unassigned'
  expect(project().draft.steps).toHaveLength(4)
})
