import {describe,expect,it} from 'vitest';
import {
  baselineAvailability,
  baselineCandidateKey,
  baselineCandidateStaleness,
  baselineResidual,
  baselineViewSeries,
  integratedAreaAbove,
  planGcBaselineApply,
  restoreGcBaselineUndo,
  type GcBaselineCandidate,
  type GcBaselineUndoRecord,
} from './GcBaseline.js';
import {workingTraceEnvelope} from './GcWorkingEvidence.js';

/** Synthetic rising-baseline fixture: 100 pA at t0 rising 4 pA/min, sampled
 * every 0.05 min, with a narrow planted peak (area 800 pA·min, σ 0.15 min)
 * at 20 min. Tolerances derive from these declared constants. */
const DT=0.05, N=801;
const axis=Array.from({length:N},(_,i)=>i*DT);
const trueBaseline=(t:number)=>100+4*t;
const peak=(t:number)=>800/(0.15*Math.sqrt(2*Math.PI))*Math.exp(-0.5*((t-20)/0.15)**2);
const signal=axis.map(t=>trueBaseline(t)+peak(t));
const noisy=axis.map((t,i)=>trueBaseline(t)+peak(t)+(i%2?1:-1)*0.5);

const trace=(over:Partial<{baseline?:number[];baselineUnavailable?:string;raw?:boolean}>={})=>({
  timeMin:axis, signalPa:signal, ...over,
});

describe('baseline availability is declared, never fabricated',()=>{
  it('a saved baseline is available',()=>{
    expect(baselineAvailability(trace({baseline:signal.map(()=>100)}))).toEqual({available:true});
  });
  it('a missing baseline carries a named reason, never a zero line',()=>{
    const legacy=trace();
    expect(baselineAvailability(legacy)).toEqual({
      available:false,
      reason:'The saved integration\'s signal artifact does not carry a baseline estimate.',
    });
    expect(baselineAvailability(trace({baselineUnavailable:'Explicit reason.'}))).toEqual({
      available:false, reason:'Explicit reason.',
    });
    expect(baselineAvailability(trace({raw:true})).reason).toMatch(/raw acquisitions/i);
  });
  it('an empty baseline array is not silently treated as available',()=>{
    expect(baselineAvailability(trace({baseline:[]})).available).toBe(false);
  });
});

describe('signed residual at the shared sample points',()=>{
  it('is values minus baseline, exactly, on a synthetic ramp',()=>{
    const residual=baselineResidual(signal, axis.map(trueBaseline));
    expect(residual).toHaveLength(N);
    expect(residual[0]).toBeCloseTo(peak(0),9);
    expect(residual[Math.round(20/DT)]).toBeCloseTo(peak(20),9);
    // Noise-free regions: residual equals the planted peak, nothing else.
    expect(residual[10]).toBeCloseTo(peak(axis[10]),9);
  });
  it('refuses mismatched grids rather than resampling silently',()=>{
    expect(()=>baselineResidual(signal,[1,2,3])).toThrow(/sample grid/);
  });
});

describe('view series for original / original+baseline / corrected',()=>{
  it('original always draws the signal',()=>{
    const view=baselineViewSeries(trace({baseline:axis.map(trueBaseline)}),'original');
    expect(view.mode).toBe('original');
    expect(view.primary).toEqual(signal);
  });
  it('original+baseline keeps the signal and adds the baseline plus residual',()=>{
    const baseline=axis.map(trueBaseline);
    const view=baselineViewSeries(trace({baseline}),'original-plus-baseline');
    expect(view.primary).toEqual(signal);
    expect(view.secondary).toEqual(baseline);
    expect(view.residual![400]).toBeCloseTo(signal[400]!-baseline[400]!,9);
  });
  it('corrected draws the signed residual and keeps the baseline as secondary',()=>{
    const baseline=axis.map(trueBaseline);
    const view=baselineViewSeries(trace({baseline}),'corrected');
    expect(view.primary).toEqual(view.residual);
    expect(view.secondary).toEqual(baseline);
  });
  it('a legacy record degrades to original with the missing-baseline explanation',()=>{
    const view=baselineViewSeries(trace(),'corrected');
    expect(view.mode).toBe('original');
    expect(view.primary).toEqual(signal);
    expect(view.reason).toMatch(/does not carry a baseline/);
    expect(view.secondary).toBeUndefined();
  });
});

describe('display downsampling preserves residual structure',()=>{
  it('emits the baseline on exactly the selected signal indices',()=>{
    const envelope=workingTraceEnvelope(axis,signal,400,undefined,undefined,[],axis.map(trueBaseline));
    expect(envelope.baseline).toHaveLength(envelope.timeMin.length);
    expect(envelope.baseline![0]).toBe(trueBaseline(axis[0]));
    // Every emitted point is a native point (common grid, no resampling).
    for(const t of envelope.timeMin) expect(axis).toContain(t);
  });
  it('keeps a residual extremum that is not a signal extremum',()=>{
    // Signal: flat at 100 except one tall spike; baseline: dips far below at
    // an ordinary point. The baseline series' minimum (a residual extremum)
    // sits at the dip — a point that is neither a signal extremum nor an
    // endpoint, so only explicit residual-extrema preservation keeps it.
    const a=Array.from({length:600},(_,i)=>i*0.05);
    const v=a.map(()=>100); v[300]=400;
    const b=a.map(()=>100); b[100]=10; // residual +90 at index 100
    const envelope=workingTraceEnvelope(a,v,50,undefined,undefined,[],b);
    const times=new Set(envelope.timeMin);
    expect(times.has(a[100])).toBe(true);
    expect(times.has(a[300])).toBe(true);
    expect(times.has(a[0])).toBe(true);
    expect(times.has(a[a.length-1])).toBe(true);
    const i=envelope.timeMin.indexOf(a[100]);
    expect(envelope.baseline![i]).toBe(10);
  });
});

describe('preview integrated area uses engine area semantics',()=>{
  it('integrates max(signal − baseline, 0) over the trace',()=>{
    const area=integratedAreaAbove(axis,signal,axis.map(trueBaseline))!;
    // Planted Gaussian area 800 pA·min; discretisation error is small at this
    // spacing (σ = 3 samples) — tolerance derived from the declared area.
    expect(Math.abs(area-800)).toBeLessThan(0.05*800);
  });
  it('without a baseline it integrates the raw signal',()=>{
    const area=integratedAreaAbove(axis,noisy,null)!;
    expect(area).toBeGreaterThan(0);
  });
});

const candidate=(sampleId:string,revision:string,method='arpls'):GcBaselineCandidate=>({
  sampleId, sourceRevision:revision, engine:'ENG-PEAKINTEG-2-1',
  libraryVersions:{pybaselines:'1.2.1'}, method,
  settings:{lam:100000}, masks:[], key:baselineCandidateKey({sampleId,sourceRevision:revision,engine:'ENG-PEAKINTEG-2-1',libraryVersions:{pybaselines:'1.2.1'},method,settings:{lam:100000},masks:[]}),
  createdAt:'2026-01-01T00:00:00.000Z',
});

describe('apply candidates: identity, staleness, idempotent planning',()=>{
  it('the candidate key is deterministic and sensitive to every meaningful input',()=>{
    const a=candidate('EGG3','rev-1');
    expect(a.key).toBe(candidate('EGG3','rev-1').key);
    expect(candidate('EGG3','rev-2').key).not.toBe(a.key);
    expect(candidate('EGG1','rev-1').key).not.toBe(a.key);
    expect(candidate('EGG3','rev-1','snip').key).not.toBe(a.key);
  });
  it('a candidate fitted against an older revision is stale by name',()=>{
    expect(baselineCandidateStaleness(candidate('EGG3','rev-1'),'rev-1')).toBeNull();
    expect(baselineCandidateStaleness(candidate('EGG3','rev-1'),'rev-2')).toMatch(/older source revision/);
    expect(baselineCandidateStaleness(candidate('EGG3','rev-1'),undefined)).toMatch(/unknown/);
  });
  it('planning is one-entry-per-sample, duplicate-safe and rejects missing candidates',()=>{
    const c1=candidate('EGG1','rev-1'), c3=candidate('EGG3','rev-1');
    const {plan,rejections}=planGcBaselineApply([c1,c1,c3],['EGG1','EGG3','EGG1'],{EGG1:'rev-1',EGG3:'rev-1'});
    expect(plan).toEqual([
      {sampleId:'EGG1',candidateKey:c1.key},
      {sampleId:'EGG3',candidateKey:c3.key},
    ]);
    expect(rejections).toEqual([]);
    const missing=planGcBaselineApply([c1],['EGG1','EGG2'],{'EGG1':'rev-1'});
    expect(missing.rejections).toEqual([{sampleId:'EGG2',reason:'No reviewed baseline candidate exists for this sample.'}]);
    const stale=planGcBaselineApply([c1],['EGG1'],{'EGG1':'rev-9'});
    expect(stale.plan).toEqual([]);
    expect(stale.rejections[0]!.reason).toMatch(/older source revision/);
  });
});

describe('undo restores the exact prior integration state',()=>{
  it('puts prior results back verbatim and clears only the undone samples',()=>{
    const prior={analysisRunId:'RUN-old',peakArtifactId:'PA-old'};
    const undo:GcBaselineUndoRecord={appliedAt:'2026-01-01T00:00:00.000Z',samples:[
      {sampleId:'EGG3',candidateKey:'GCBASE-1',priorResult:prior,baselineMethod:{method:'arpls',libraryVersion:'1.2.1',parameters:{}}},
    ]};
    const restored=restoreGcBaselineUndo(undo,{
      selectedResults:{EGG1:{analysisRunId:'RUN-1'},EGG3:{analysisRunId:'RUN-new'}},
      baselineMethods:{EGG3:{method:'arpls'}},
    });
    expect(restored.selectedResults.EGG3).toEqual(prior);
    expect(restored.selectedResults.EGG1).toEqual({analysisRunId:'RUN-1'});
    expect(restored.baselineMethods).toEqual({});
  });
  it('a sample without a prior result is removed, not invented',()=>{
    const undo:GcBaselineUndoRecord={appliedAt:'2026-01-01T00:00:00.000Z',samples:[
      {sampleId:'EGG2',candidateKey:'GCBASE-2',priorResult:null,baselineMethod:{method:'arpls',libraryVersion:'1.2.1',parameters:{}}},
    ]};
    const restored=restoreGcBaselineUndo(undo,{selectedResults:{EGG2:{analysisRunId:'RUN-new'},EGG1:{}}});
    expect(restored.selectedResults.EGG2).toBeUndefined();
    expect(restored.selectedResults.EGG1).toEqual({});
  });
});