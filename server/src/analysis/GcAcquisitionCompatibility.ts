import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object} from '../revisions/RecordRevisionService.js';
import {readGcRecord} from './GcWorkflow.js';

/** Evidence about acquired conditions, independent of integration thresholds. */
export async function gcMethodEvidence(ctx:AppContext,actor:string,pkg:Record<string,any>){
 const policy=parse(readFileSync(new URL('../../../config/analysis/gc-analysis.yaml',import.meta.url),'utf8')),files=pkg.files as Array<{relativePath:string;dataReferenceRef:{id:string}}>;
 const file=files.find(file=>file.relativePath===policy.methodAsset);if(!file)throw new Error('The original recorded acquisition method is missing.');
 const record=await readGcRecord(ctx,actor,file.dataReferenceRef.id,'data-reference'),p=object(record.payload),bytes=await ctx.storageService.getProvider(String(p.storageDeviceId)).read(String(p.path));let buffer=Buffer.alloc(0);for await(const chunk of bytes)buffer=Buffer.concat([buffer,Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)]);
 const text=buffer.subarray(0,2).equals(Buffer.from([255,254]))?new TextDecoder('utf-16le',{fatal:true}).decode(buffer.subarray(2)):new TextDecoder('utf-8',{fatal:true}).decode(buffer),name=new RegExp(policy.methodPattern).exec(text)?.[1]?.trim();if(!name)throw new Error('The original acquisition method name could not be read.');
 const assets:Record<string,string>={};for(const path of policy.comparisonAssets){const item=files.find(file=>file.relativePath===path);if(!item)throw new Error('A required acquisition asset is missing: '+path);assets[path]=String(object((await readGcRecord(ctx,actor,item.dataReferenceRef.id,'data-reference')).payload).contentHash)}
 return {name,assets};
}
export async function verifyGcAcquisitionCompatibility(ctx:AppContext,actor:string,standard:Record<string,any>,sample:Record<string,any>){
 const a=await gcMethodEvidence(ctx,actor,standard),b=await gcMethodEvidence(ctx,actor,sample);
 if(a.name!==b.name)throw new Error('Recorded acquisition methods differ. A separately qualified calibration is required.');
 const differences=Object.keys(a.assets).filter(key=>a.assets[key]!==b.assets[key]);
 if(differences.length)throw new Error('Acquisition assets differ: '+differences.join(', ')+'. Review a compatible acquisition pair.');
 return {method:a.name,assets:a.assets};
}
