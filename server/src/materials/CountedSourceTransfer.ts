import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { object } from '../revisions/RecordRevisionService.js';
import { concentrationToBase } from './formulationMath.js';
import { loadChainArithmeticPolicy } from '../chain/chainArithmetic.js';
import type { Concentration } from './concentration.js';
export interface CountedSource { density:Concentration; densityOrigin:string; growthMode:string }
/** Material-transfer planning, before the biological expander. The compiler
 * continues to carry explicit count/rate/volume values without doing arithmetic. */
export function planCountedSourceTransfer(action:Record<string,unknown>, source:CountedSource):Record<string,unknown> {
 const policy=object(object(parse(readFileSync(new URL('../../../config/drafting/preparation-return.yaml',import.meta.url),'utf8'))).countedSource);
 const at=(value:unknown,path:string):unknown=>path.split('.').reduce<unknown>((node,key)=>object(node)[key],value);
 const counts:number[]=[];
 const accept=(value:unknown)=>{
  if(typeof value==='number'&&Number.isFinite(value)&&value>0)counts.push(value);
  else if(value&&typeof value==='object'){
   const quantity=object(value);
   if(quantity.unit===policy.countUnit && (quantity.basis===policy.countBasis || quantity.basis===undefined))accept(quantity.value);
  }
 };
 for(const path of policy.countPaths as string[])accept(at(action,path));
 for(const path of policy.compositionPaths as string[]){
  const entries=at(action,path);
  if(Array.isArray(entries))for(const entry of entries)if(object(entry).role===policy.cellRole)accept(object(entry).count);
 }
 const distinct=[...new Set(counts)];
 if(distinct.length!==1)throw new Error('The original instruction must declare one consistent cell count per well.');
 const count=distinct[0]!;
 if(source.density.basis!==policy.densityBasis)throw new Error('The saved source has no declared count-per-volume density.');
 const perBaseVolume=concentrationToBase(source.density);
 const units=loadChainArithmeticPolicy(fileURLToPath(new URL('../../../config/drafting/mixture-preparation-arithmetic.yaml',import.meta.url)))?.scales();
 const base=units?.get(String(policy.baseVolumeUnit)),output=units?.get(String(policy.volumeUnit));
 if(!perBaseVolume||!base||!output)throw new Error('The source density or volume conversion is unavailable.');
 const volume=count/perBaseVolume*base/output;
 for(const path of policy.explicitVolumePaths as string[]){
  const raw=at(action,path);
  if(raw===undefined)continue;
  const value=typeof raw==='number'?raw:object(raw).value;
  const unit=typeof raw==='number'?String(policy.volumeUnit):String(object(raw).unit);
  const scale=units?.get(unit);
  if(typeof value!=='number'||!scale||Math.abs(value*scale/output-volume)>Number(policy.volumeTolerance))throw new Error('The original volume conflicts with its cell count and the reviewed source density. Review the instruction.');
 }
 return {...action,[String(policy.volumeArgument)]:volume,params:{...object(action.params),count,counter_density:source.density,counter_density_origin:source.densityOrigin,cell_growth_mode:source.growthMode}};
}
