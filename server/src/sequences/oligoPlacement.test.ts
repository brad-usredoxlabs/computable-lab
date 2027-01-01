import {describe,it,expect} from 'vitest';
import {readFile} from 'node:fs/promises';
import {parse} from 'yaml';
import {parsePlacementMap, scorePlacement, comparePlacementOrientations, evaluateOrientationConstraints, evaluatePlacementConstraints} from './oligoPlacement.js';
const config=parse(await readFile(new URL('../../../config/sequence-analysis/oligo-placement.yaml',import.meta.url),'utf8'));
const alphabet=parse(await readFile(new URL('../../../config/sequence-analysis/alphabets.yaml',import.meta.url),'utf8')).iupac_dna;
describe('fixed-backbone placement scoring and coordinates',()=>{
 it('accounts for every original base, including insertions removed by keeplength',()=>{
  const result=parsePlacementMap('>q0\n# letter, original, alignment\na, 1, 2\nc, 2, -\ng, 3, 3\n',new Map([['q0','ACG']]));
  expect(result.get('q0')).toEqual([2,null,3]);
  expect(()=>parsePlacementMap('>q0\na, 1, 2\ng, 3, 3\n',new Map([['q0','ACG']]))).toThrow(/incomplete|position/i);
  expect(()=>parsePlacementMap('>q0\nt, 1, 2\n',new Map([['q0','A']]))).toThrow(/base/i);
 });
 it('scores a gapped reference and reports reverse-complement positions in original oligo coordinates',()=>{
  const ref={sequenceId:'SEQ-ref',revisionId:'REV-ref',aligned:'AC-GT',coordinateMap:[1,2,null,3,4]};
  const scored=scorePlacement(ref,'ACAGT',[1,2,3,4,5],'reverse-complement',alphabet,config.policy);
  expect(scored).toMatchObject({exact:4,referenceGaps:1,mismatches:0,score:4,referenceStart:1,referenceEnd:4,fivePrimeReference:4,threePrimeReference:1});
  expect(scored.baseMap[0]).toMatchObject({oligoPosition:5,alignmentColumn:1,referencePosition:1});
 });
 it('penalizes unmapped bases and internal query gaps, and never calls ambiguous compatibility an exact match',()=>{
  const ref={sequenceId:'r',revisionId:'v',aligned:'ACGT',coordinateMap:[1,2,3,4]};
  const scored=scorePlacement(ref,'ANCT',[1,null,2,4],'as-supplied',alphabet,config.policy);
  expect(scored).toMatchObject({exact:3,unmappedBases:1,queryGaps:1,score:-2});
  const ambiguous=scorePlacement({...ref,aligned:'ANGT'},'ARGT',[1,2,3,4],'as-supplied',alphabet,config.policy);
  expect(ambiguous.exact).toBe(3);expect(ambiguous.mismatches).toBe(1);
  const covered=scorePlacement({...ref,aligned:'ARGT'},'ANGT',[1,2,3,4],'as-supplied',alphabet,config.policy);
  expect(covered.compatible).toBe(1);expect(covered.exact).toBe(3);
 });
 it('reports reverse wins, ties and no placement explicitly',()=>{
  expect(comparePlacementOrientations({score:4,mappedBases:4},{score:8,mappedBases:4})).toBe('reverse-complement');
  expect(comparePlacementOrientations({score:8,mappedBases:4},{score:8,mappedBases:4})).toBe('tie');
  expect(comparePlacementOrientations({score:-16,mappedBases:0},{score:-16,mappedBases:0})).toBe('unplaced');
 });
 it('verifies the active hard constraints against the scored base maps with concrete evidence',()=>{
  const ref={sequenceId:'r',revisionId:'v',aligned:'ACGTT',coordinateMap:[1,2,3,4,5]};
  const exact=scorePlacement(ref,'ACGT',[1,2,3,4],'as-supplied',alphabet,config.policy);
  const gapped=scorePlacement(ref,'ACGT',[1,2,3,5],'as-supplied',alphabet,config.policy);
  const unmapped=scorePlacement(ref,'ACGT',[null,2,3,4],'as-supplied',alphabet,config.policy);
  expect(gapped.queryGapColumns).toEqual([4]);expect(unmapped.unmappedBases).toBe(1);expect(unmapped.queryGapColumns).toEqual([]);
  const row=(scored:ReturnType<typeof scorePlacement>)=>({orientation:'as-supplied' as const,residues:'ACGT',perReference:[scored]});
  // Exact ungapped placement satisfies both active constraints.
  expect(evaluateOrientationConstraints(config.policy,row(exact))).toMatchObject({status:'pass',violations:[]});
  // An internal query gap fails with the concrete unused columns.
  expect(evaluateOrientationConstraints(config.policy,row(gapped))).toMatchObject({status:'fail',violations:[{constraint:'internal-query-gap',columns:[4]}]});
  // An unmapped original base fails with the concrete oligo positions and bases.
  expect(evaluateOrientationConstraints(config.policy,row(unmapped))).toMatchObject({status:'fail',violations:[{constraint:'unmapped-base',positions:[{oligoPosition:1,base:'A'}]}]});
  // An omitted policy field inherits the declared default of true; an explicit
  // false relaxes only that constraint. There is no silent relaxation path.
  expect(evaluateOrientationConstraints({},row(gapped)).status).toBe('fail');
  expect(evaluateOrientationConstraints({forbidInternalQueryGaps:false},row(gapped))).toMatchObject({status:'pass',violations:[]});
  expect(evaluateOrientationConstraints({forbidUnmappedQueryBases:false},row(unmapped))).toMatchObject({status:'pass',violations:[]});
  // Per-oligo aggregation and the unknown state when no scored evidence exists.
  const oligos=[{recordId:'OLIGO-a',label:'Probe',role:'probe',orientations:[row(exact),row(exact)]},{recordId:'OLIGO-b',label:'Primer',role:'primer',orientations:[row(gapped),row(unmapped)]},{recordId:'OLIGO-c',orientations:[]}];
  expect(evaluatePlacementConstraints(config.policy,oligos).map(entry=>entry.status)).toEqual(['pass','fail','unknown']);
  expect(evaluatePlacementConstraints(config.policy,[{recordId:'OLIGO-b',orientations:[row(gapped)]}])[0]!.orientations[0]!.violations[0]).toMatchObject({constraint:'internal-query-gap'});
 });
});
