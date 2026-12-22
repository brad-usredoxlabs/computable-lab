import { expect, it } from 'vitest';
import { assessPreviewRequirements } from './previewRequirements.js';
import type { ScientistIntentCompileResult } from './compileScientistIntent.js';
import type { ScientistIntentUnresolvedFact } from './types.js';

const missing = {
  label: 'Shelf plate',
  reason: 'unknown-noun',
  actionLocation: { actionIndex: 0, action: 'add_material', argument: 'labware' },
  journey: { journeyId: 'journey-labware-definition' },
} as const;
const compile = (clarifications: ScientistIntentUnresolvedFact[]) =>
  ({
    outcome: 'needs-clarification',
    diagnostics: [],
    clarifications,
    terminalArtifacts: { events: [], directives: [], gaps: [] },
  }) as unknown as ScientistIntentCompileResult;

it('keeps unsupported fields, ambiguity, real choices and missing binding proof mandatory', () => {
  const { journey: _, ...backstop } = missing;
  const needed = [
    { ...missing, reason: 'unrealized-declared-argument' },
    { ...missing, reason: 'ambiguous-noun' },
    { ...missing, candidates: [{ ref: 'LW-1', label: 'Plate' }] },
    { ...missing, actionLocation: { ...missing.actionLocation, argument: 'volumeUl' } },
    backstop,
  ];
  const compiled = compile([missing, ...needed]);
  const original = structuredClone(compiled);
  expect(assessPreviewRequirements(compiled, 'design', ['design']).required).toEqual(needed);
  expect(compiled).toEqual(original);
});

it('requires a declared use and never relaxes errors or a policy refusal', () => {
  const compiled = compile([missing]);
  for (const use of [undefined, 'standardize', 'qualify', 'validate', 'document', 'execute'] as const)
    expect(assessPreviewRequirements(compiled, use, ['explore', 'design']).required).toEqual([missing]);
  expect(assessPreviewRequirements(compiled, 'explore', undefined).required).toEqual([missing]);
  for (const code of ['policy-blocked', 'execution-blocked', 'unknown']) {
    compiled.diagnostics = [{ code, severity: 'error', message: 'Blocked' }];
    expect(assessPreviewRequirements(compiled, 'explore', ['explore']).required).toEqual([missing]);
  }
});

it('leaves a same-title concept and product unbound only for preview', () => {
  const pair = { ...missing, reason: 'ambiguous-noun', actionLocation: { ...missing.actionLocation, argument: 'material' },
    candidates: [{ label: 'Blue', confidence: 1, ref: 'MAT-blue', referentLevel: 'concept' },
      { label: 'Blue', confidence: 1, ref: 'VPR-blue', referentLevel: 'vendor-product' }] };
  const compiled = compile([pair]);
  expect(assessPreviewRequirements(compiled, 'design', ['design']).required).toEqual([]);
  expect(assessPreviewRequirements(compiled, 'validate', ['design']).required).toEqual([pair]);
  pair.candidates[1]!.label = 'Other';
  expect(assessPreviewRequirements(compiled, 'design', ['design']).required).toEqual([pair]);
});

it('projects explicit source addresses only for named, drawable design sources and keeps unrelated questions', async () => {
  const {createEmptyScientistIntent} = await import('./types.js');
  const doc = createEmptyScientistIntent();
  const action = {action:'serial_dilution' as const, source:'Rack', labware:'Plate', sourceWells:['A1','B1'], targetWells:['C2']};
  doc.actions.push(action);
  const fact = {label:'A1,B1', reason:'unrealized-declared-argument',
    actionLocation:{actionIndex:0,action:'serial_dilution',argument:'sourceWells'}} as const;
  const other = {...missing,reason:'ambiguous-noun'};
  const result = compile([fact,other]);
  const assess = () => assessPreviewRequirements(result,'design',['design'],result.clarifications,doc);
  expect(assess().required).toEqual([other]);
  expect(assess().review?.containers?.[0]).toMatchObject({label:'Rack',mentions:[{role:'source',positions:['A1','B1'],unresolved:[]}]});
  expect(assess().review?.containers?.[1]).toMatchObject({label:'Plate',mentions:[{role:'target',positions:['C2']}]});
  expect(assessPreviewRequirements(result,'execute',['design'],result.clarifications,doc).required).toEqual([fact,other]);
  action.source='';
  expect(assess().required).toEqual([fact,other]);
  action.source='Rack';
  action.sourceWells=['A1','bad address'];
  result.clarifications=[{...fact,label:action.sourceWells.join(',')}];
  expect(assess().required).toEqual(result.clarifications);
  expect(assess().review?.containers?.[0]?.mentions[0]?.positions).toEqual([]);
});
