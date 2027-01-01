import {object} from '../revisions/RecordRevisionService.js';

export type GcNumericTrace={axis:number[];values:number[];baseline?:number[];value_units?:string};
// Python's round uses ties-to-even. Match the producing engine's sample spacing.
function pythonRound(value:number){const floor=Math.floor(value),fraction=value-floor;return fraction===.5?(floor%2===0?floor:floor+1):Math.round(value)}
export function gcDetectionReplay(trace:GcNumericTrace,parameters:Record<string,unknown>,detection:unknown){
 if(!trace.baseline)return {available:false,reason:'No saved baseline; a detection decision cannot be reconstructed.'};
 if(!['legacy-distance','resolved-valley'].includes(String(detection)))return {available:false,reason:'The producing detector is not qualified for replay.'};
 const {axis,values,baseline}=trace,n=axis.length,dt=n>1?(axis[n-1]!-axis[0]!)/(n-1):0,candidates:number[]=[];
 for(let i=0;i<n;){let j=i;while(j+1<n&&values[j+1]===values[i])j++;if(values[i]!>(i>0?values[i-1]!:-Infinity)&&values[i]!>(j+1<n?values[j+1]!:-Infinity))candidates.push(Math.floor((i+j)/2));i=j+1}
 const events=(Array.isArray(parameters.timed_events)?parameters.timed_events:[]).map(object),bounds:Array<{start:number;end:number;state:unknown;event:Record<string,unknown>}>=[];
 let cursor=axis[0]!,state:unknown='on',event:Record<string,unknown>={};
 for(const next of events){const at=Number(next.at_min);if(!Number.isFinite(at)||at<cursor)throw new Error('The producing timed events are not ordered.');if(at>cursor)bounds.push({start:cursor,end:at,state,event});cursor=Math.max(cursor,at);state=next.integration;event=next}
 if(cursor<axis[n-1]!)bounds.push({start:cursor,end:axis[n-1]!,state,event});
 const decisions:Array<Record<string,any>>=[];
 for(const segment of bounds){
  const indices:number[]=[];for(let i=0;i<n;i++)if(axis[i]!>=segment.start&&axis[i]!<segment.end)indices.push(i);if(!indices.length)continue;
  const effective=(key:string)=>segment.event[key]??parameters[key],sensitivity=Number(effective('slope_sensitivity')),width=Number(effective('peak_width_s'));
  if(!Number.isFinite(sensitivity)||sensitivity<0||sensitivity>1||!Number.isFinite(width)||width<0)throw new Error('The producing detection settings are invalid.');
  let max=-Infinity,min=Infinity;for(const i of indices){max=Math.max(max,values[i]!);min=Math.min(min,baseline[i]!)}
  const floor=sensitivity*(max-min),distance=dt>0?Math.max(1,pythonRound(width/(60*dt))):1,regions=new Map<number,number>();let region=0,inside=false;
  for(const i of indices){const above=values[i]!-baseline[i]!>floor;if(above&&!inside)region++;if(above)regions.set(i,region);inside=above}
  const inSegment=candidates.filter(i=>axis[i]!>=segment.start&&axis[i]!<segment.end),kept:number[]=[];
  for(const i of [...inSegment].sort((a,b)=>values[b]!-values[a]!||a-b)){
   const above=values[i]!>baseline[i]!+floor,blocker=above?kept.find(j=>Math.abs(j-i)<distance&&(detection==='legacy-distance'||regions.get(j)===regions.get(i))):undefined;
   const status=!above?'below_detection_floor':blocker!==undefined?'suppressed_spacing':segment.state==='on'?'candidate':'integration_off';if(above&&blocker===undefined)kept.push(i);
   let valley:number|undefined;if(blocker!==undefined){valley=Infinity;for(let j=Math.min(i,blocker);j<=Math.max(i,blocker);j++)valley=Math.min(valley,values[j]!-baseline[j]!)}
   decisions.push({sample_index:i,rt_min:axis[i],signal_pa:values[i],baseline_pa:baseline[i],height_pa:values[i]!-baseline[i]!,status,floor_pa:floor,effective:{peak_width_s:width,slope_sensitivity:sensitivity,minimum_width_s:Number(parameters.min_width_factor)*width,maximum_width_s:Number(parameters.max_width_factor)*width,area_reject_pa_min:effective('area_reject_pa_min')??null,height_reject_pa:effective('height_reject_pa')??null},...(blocker!==undefined?{blockingPeak:{sample_index:blocker,rt_min:axis[blocker],signal_pa:values[blocker],separation_s:Math.abs(axis[i]!-axis[blocker]!)*60,valley_height_pa:valley,resolved_valley:valley!<=floor}}:{})});
  }
 }
 return {available:true,origin:'Detection replay against the saved baseline and producing parameters; no baseline rebuilding or integration was executed.',decisions:decisions.sort((a,b)=>a.sample_index-b.sample_index)};
}

/** Presentation aggregation only. Every bucket retains signal and baseline
 * extrema; full-resolution samples remain available through inspect_gc_trace. */
export function gcGraphEnvelope(trace:GcNumericTrace,startMin=trace.axis[0]!,endMin=trace.axis.at(-1)!){
 const indices:number[]=[];for(let i=0;i<trace.axis.length;i++)if(trace.axis[i]!>=startMin&&trace.axis[i]!<=endMin)indices.push(i);
 const buckets=160,size=Math.max(1,Math.ceil(indices.length/buckets)),selected=new Set<number>();
 for(let k=0;k<indices.length;k+=size){const part=indices.slice(k,k+size);for(const values of [trace.values,...(trace.baseline?[trace.baseline]:[])]){let lo=part[0]!,hi=part[0]!;for(const i of part){if(values[i]!<values[lo]!)lo=i;if(values[i]!>values[hi]!)hi=i}selected.add(lo);selected.add(hi)}}
 const rows=[...selected].sort((a,b)=>a-b).map(i=>[i,trace.axis[i]!,trace.values[i]!,...(trace.baseline?[trace.baseline[i]!]:[])]);
 return {representation:'min-max-envelope',fullResolution:rows.length===indices.length,truncated:false,aggregation:'Signal and baseline extrema retained per bucket; this is not a full-resolution trace.',columns:['sample_index','time_min','signal',...(trace.baseline?['baseline']:[])],signalUnit:trace.value_units??null,intervalMin:[startMin,endMin],sourceSampleCount:indices.length,samples:rows};
}
