import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {object} from '../revisions/RecordRevisionService.js';

const policy=parse(readFileSync(new URL('../../../config/analysis/gc-engine-semantics.yaml',import.meta.url),'utf8'));
export function gcEngineContract(runPayload:Record<string,unknown>){
 const provenance=object(runPayload.engineProvenance),engineId=object(provenance.engineRef).id??provenance.engineRecordId,definition=object(policy.engines[engineId as string]);
 if(!definition.detection||provenance.engineVersion&&provenance.engineVersion!==definition.version)return {known:false as const,engineId:engineId??null,version:provenance.engineVersion??null,limitation:'The producing engine has no qualified parameter/decision contract. Inspect saved evidence without guessing its algorithm.'};
 return {known:true as const,engineId,version:definition.version,detection:definition.detection,detectionRule:policy.rules[String(definition.detection)],parameterSemantics:policy.parameters,limits:policy.limits,inspection:{overview:'inspect_gc_graph',decisions:'explain_gc_peaks',fullResolutionSamples:'inspect_gc_trace'}};
}
