import {describe,expect,it} from 'vitest';
import {
  GC_RETENTION_ALIGNMENT_ALGORITHM,
  GcRetentionAlignmentError,
  retentionAlignmentBracket,
  retentionAlignmentDrift,
  retentionAlignmentProblem,
  retentionForward,
  retentionInAlignmentBracket,
  retentionInverse,
  retentionResolutionMin,
  retentionScalePercent,
  retentionTransformFromAnchors,
  type GcRetentionAlignmentRecord,
} from './GcRetentionAlignment.js';

const pair=(standardPeak:number,samplePeak:number,standardRtMin:number,sampleRtMin:number)=>({standardPeak,samplePeak,standardRtMin,sampleRtMin});
const record=(pairs:Parameters<typeof retentionTransformFromAnchors>[0],resolutionMin:number|null=null):GcRetentionAlignmentRecord=>({...retentionTransformFromAnchors(pairs,{resolutionMin}),appliedAt:'2026-01-01T00:00:00.000Z'});

describe('two-anchor retention alignment',()=>{
 it('maps one measured pair to a pure translation that preserves the measured retention scale',()=>{
  const alignment=retentionTransformFromAnchors([pair(1,2,33.6,33.8)]);
  expect(alignment.transform.slope).toBe(1);
  expect(alignment.transform.intercept).toBeCloseTo(0.2,12);
  expect(retentionScalePercent(alignment.transform)).toBe(0);
  expect(retentionForward(alignment.transform,35.1)).toBeCloseTo(35.3,12);
  // Reversible: the inverse returns the exact measured standard time.
  expect(retentionInverse(alignment.transform,retentionForward(alignment.transform,33.6))).toBeCloseTo(33.6,12);
  // One pair is preview-only: it may not be retained as an applied alignment.
  expect(retentionAlignmentProblem({...alignment,appliedAt:'2026-01-01T00:00:00.000Z'})).toMatch(/requires two reviewed peak pairs/);
 });
 it('applies only two reviewed pairs and refuses records that carry fewer',()=>{
  // The transform function still accepts one pair for the preview, but a
  // retained record with a single anchor is not an applicable alignment.
  const one=record([pair(1,2,33.6,33.8)]);
  expect(one.anchors).toHaveLength(1);
  expect(retentionAlignmentProblem(one)).toMatch(/requires two reviewed peak pairs/);
  expect(()=>retentionTransformFromAnchors([])).toThrow(GcRetentionAlignmentError);
 });
 it('derives the anchor bracket inclusively and refuses a policy that contradicts the anchors',()=>{
  const alignment=record([pair(1,1,33.6,33.8),pair(3,3,36.6,36.7)],0.001);
  const bracket=retentionAlignmentBracket(alignment);
  expect(bracket).toEqual({minStandardRtMin:33.6,maxStandardRtMin:36.6});
  // Bracket bounds are inclusive: the anchors themselves are inside.
  expect(retentionInAlignmentBracket(alignment,33.6)).toBe(true);
  expect(retentionInAlignmentBracket(alignment,36.6)).toBe(true);
  expect(retentionInAlignmentBracket(alignment,35.1)).toBe(true);
  // The 30.00 min peak sits below the bracket and keeps the native rule.
  expect(retentionInAlignmentBracket(alignment,30.0)).toBe(false);
  expect(retentionInAlignmentBracket(alignment,37.0)).toBe(false);
  // A stored policy is validated against the anchors it travels with.
  const consistent=structuredClone(alignment);
  consistent.bracketPolicy={minStandardRtMin:33.6,maxStandardRtMin:36.6,outsideBracket:'native-standard-rt'};
  expect(retentionAlignmentProblem(consistent)).toBeNull();
  const contradictory=structuredClone(alignment);
  contradictory.bracketPolicy={minStandardRtMin:29.9,maxStandardRtMin:36.6,outsideBracket:'native-standard-rt'};
  expect(retentionAlignmentProblem(contradictory)).toMatch(/bracket policy does not match its anchors/);
  const outside=structuredClone(alignment);
  outside.bracketPolicy={minStandardRtMin:33.6,maxStandardRtMin:36.6,outsideBracket:'native-standard-rt'};
  delete (outside.bracketPolicy as any).outsideBracket;
  expect(retentionAlignmentProblem(outside)).toMatch(/invalid bracket policy/);
 });
 it('derives the affine scale from two separated pairs and hits a held-out peak exactly',()=>{
  // Shrink fixture: standard 33.60/36.60 observed in the sample at 33.80/36.70.
  const alignment=retentionTransformFromAnchors([pair(1,1,33.6,33.8),pair(3,3,36.6,36.7)],{resolutionMin:0.001});
  expect(alignment.transform.slope).toBeCloseTo(29/30,12);
  expect(retentionScalePercent(alignment.transform)).toBeCloseTo(-10/3,9);
  // Held-out peak 35.10 must land on 35.25 from the affine law alone, unrounded.
  expect(retentionForward(alignment.transform,35.1)).toBeCloseTo(35.25,9);
  expect(retentionInverse(alignment.transform,35.25)).toBeCloseTo(35.1,9);
 });
 it('is invariant to anchor order and rejects anything that cannot invert physically',()=>{
  const forward=retentionTransformFromAnchors([pair(1,1,33.6,33.8),pair(3,3,36.6,36.7)],{resolutionMin:0.001});
  const reversed=retentionTransformFromAnchors([pair(3,3,36.6,36.7),pair(1,1,33.6,33.8)],{resolutionMin:0.001});
  expect(reversed.transform).toEqual(forward.transform);
  expect(reversed.anchors.map(a=>a.standardPeak)).toEqual([1,3]);
  // Crossed anchors invert retention order; coincident anchors carry no scale.
  expect(()=>retentionTransformFromAnchors([pair(1,1,33.6,36.5),pair(3,3,36.6,33.9)])).toThrow(/cross/i);
  expect(()=>retentionTransformFromAnchors([pair(1,1,33.6,33.8),pair(3,2,36.6,33.8)])).toThrow(/coincide/i);
  expect(()=>retentionTransformFromAnchors([pair(1,1,33.6,33.8),pair(3,3,33.6,34.0)])).toThrow(/share one retention time/i);
  expect(()=>retentionTransformFromAnchors([pair(1,1,33.6,33.8),pair(1,2,36.6,36.7)])).toThrow(/distinct measured standard peaks/i);
  expect(()=>retentionTransformFromAnchors([pair(1,1,33.6,33.8),pair(2,1,36.6,36.7)])).toThrow(/distinct measured sample peaks/i);
  expect(()=>retentionTransformFromAnchors([pair(0,1,33.6,33.8)])).toThrow(GcRetentionAlignmentError);
  expect(()=>retentionTransformFromAnchors([pair(1,1,Number.NaN,33.8)])).toThrow(GcRetentionAlignmentError);
  expect(()=>retentionTransformFromAnchors([])).toThrow(GcRetentionAlignmentError);
  expect(()=>retentionTransformFromAnchors([pair(1,1,1,1),pair(2,2,2,2),pair(3,3,3,3)] as never)).toThrow(GcRetentionAlignmentError);
 });
 it('refuses a scale built from anchors closer than the measurement resolution',()=>{
  // Anchors 0.0004 min apart are below the 0.001 min sampling resolution.
  expect(()=>retentionTransformFromAnchors([pair(1,1,33.6,33.8),pair(2,2,33.6004,33.8001)],{resolutionMin:0.001})).toThrow(/resolution/i);
  // With resolution known to be finer, the same anchors are accepted.
  expect(()=>retentionTransformFromAnchors([pair(1,1,33.6,33.8),pair(2,2,33.6004,33.8001)],{resolutionMin:0.0001})).not.toThrow();
 });
 it('derives the resolution floor from a trace’s declared acquisition axis',()=>{
  expect(retentionResolutionMin({t0Min:0.05,tEndMin:5,sourceSampleCount:6000})).toBeCloseTo(4.95/5999,12);
  expect(retentionResolutionMin({t0Min:0,tEndMin:0,sourceSampleCount:6000})).toBeNull();
  expect(retentionResolutionMin({t0Min:0,tEndMin:5,sourceSampleCount:1})).toBeNull();
  expect(retentionResolutionMin({t0Min:0,tEndMin:Number.NaN,sourceSampleCount:6})).toBeNull();
 });
 it('validates retained records and refuses drift between the anchors and the measured tables',()=>{
  const alignment=record([pair(1,1,33.6,33.8),pair(3,3,36.6,36.7)],0.001);
  expect(alignment.algorithm).toEqual(GC_RETENTION_ALIGNMENT_ALGORITHM);
  expect(retentionAlignmentProblem(alignment)).toBeNull();
  const tampered=structuredClone(alignment);tampered.transform.slope=1;
  expect(retentionAlignmentProblem(tampered)).toMatch(/own measured anchors/);
  const foreign=structuredClone(alignment);foreign.algorithm={id:'something-else',version:1};
  expect(retentionAlignmentProblem(foreign)).toMatch(/unsupported algorithm/);
  const noStamp=structuredClone(alignment);delete (noStamp as any).appliedAt;
  expect(retentionAlignmentProblem(noStamp)).toMatch(/apply timestamp/);
  const standard=[{peak:1,rt_min:33.6},{peak:2,rt_min:35.1},{peak:3,rt_min:36.6}],sample=[{peak:1,rt_min:33.8},{peak:2,rt_min:35.25},{peak:3,rt_min:36.7}];
  expect(retentionAlignmentDrift(alignment,standard,sample)).toBeNull();
  expect(retentionAlignmentDrift(alignment,[{peak:1,rt_min:33.61},{peak:3,rt_min:36.6}],sample)).toMatch(/Standard peak 1 moved/);
  expect(retentionAlignmentDrift(alignment,standard,[{peak:1,rt_min:33.8},{peak:3,rt_min:36.71}])).toMatch(/Sample peak 3 moved/);
  expect(retentionAlignmentDrift(alignment,[{peak:2,rt_min:35.1}],sample)).toMatch(/no longer a measured peak/);
  expect(retentionAlignmentProblem(undefined)).toMatch(/not a record/);
 });
 it('pins the source peak tables as optional provenance and refuses incomplete pins',()=>{
  const alignment=record([pair(1,1,33.6,33.8),pair(3,3,36.6,36.7)],0.001);
  // Legacy records without pins stay valid; the field is additive provenance.
  expect(retentionAlignmentProblem(alignment)).toBeNull();
  const pinned=structuredClone(alignment);
  pinned.sourcePins={standardPeakTable:{id:'ART-STD',revision:'rev-1'},samplePeakTable:{id:'ART-SMP'}};
  expect(retentionAlignmentProblem(pinned)).toBeNull();
  const missing=structuredClone(pinned);delete (missing.sourcePins as any).samplePeakTable;
  expect(retentionAlignmentProblem(missing)).toMatch(/pin its source peak tables/);
  const empty=structuredClone(pinned);empty.sourcePins!.standardPeakTable.id='';
  expect(retentionAlignmentProblem(empty)).toMatch(/pin its source peak tables/);
 });
 it('enforces the source pins on read: a replaced or changed peak table is drift',()=>{
  const alignment=record([pair(1,1,33.6,33.8),pair(3,3,36.6,36.7)],0.001);
  alignment.sourcePins={standardPeakTable:{id:'ART-STD',revision:'rev-1'},samplePeakTable:{id:'ART-SMP',revision:'rev-2'}};
  const standard=[{peak:1,rt_min:33.6},{peak:3,rt_min:36.6}],sample=[{peak:1,rt_min:33.8},{peak:3,rt_min:36.7}];
  // Without current-pin information the RT-only check still applies (legacy).
  expect(retentionAlignmentDrift(alignment,standard,sample)).toBeNull();
  // The same RTs from a replaced standard peak table are drift.
  expect(retentionAlignmentDrift(alignment,standard,sample,{
    standardArtifactId:'ART-OTHER',sampleArtifactId:'ART-SMP',standardRevision:'rev-1',sampleRevision:'rev-2',
  })).toMatch(/standard peak table was replaced \(ART-STD → ART-OTHER\)/);
  // A changed revision of the pinned table is drift even when the id matches.
  expect(retentionAlignmentDrift(alignment,standard,sample,{
    standardArtifactId:'ART-STD',sampleArtifactId:'ART-SMP',standardRevision:'rev-9',sampleRevision:'rev-2',
  })).toMatch(/standard peak table revision changed \(rev-1 → rev-9\)/);
  expect(retentionAlignmentDrift(alignment,standard,sample,{
    standardArtifactId:'ART-STD',sampleArtifactId:'ART-NEW',standardRevision:'rev-1',sampleRevision:'rev-2',
  })).toMatch(/sample peak table was replaced \(ART-SMP → ART-NEW\)/);
  // Current pins that match the recorded pins leave the alignment intact.
  expect(retentionAlignmentDrift(alignment,standard,sample,{
    standardArtifactId:'ART-STD',sampleArtifactId:'ART-SMP',standardRevision:'rev-1',sampleRevision:'rev-2',
  })).toBeNull();
 });
});