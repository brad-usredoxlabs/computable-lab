import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {AjvValidator} from '../validation/AjvValidator.js';
export interface QuestionRule {
 category:'entity'|'seed'|'kind'|'relation'|'negative'|'optional'|'version'|'field'|'quantity'|'time'|'aggregate'|'actionVersion'|'scope';pattern:string;
 kind?:string;relation?:string;field?:string;value?:string;groupKind?:string;scopeTypes?:string[];
 units?:Record<string,string>;operators?:Record<string,string>;connectorKinds?:string[];connectorRelations?:string[];
}
export interface QuestionPolicy {
 version:1;limits:{maxQuestionChars:number;maxContextRecords:number;maxModelCalls:number;timeoutMs:number;maxModelBytes:number;maxOutputTokens:number};
 clock:{defaultTimeZone:string;weekdays:string[];lastWeekday:'strictly-previous'};instructions:string;stopWords:string;optionalPattern:string;rules:QuestionRule[];
 paperQuestions:Array<{id:string;pattern:string;explanation:string;query:Record<string,unknown>}>;
 templates:Array<{id:string;pattern:string;query:Record<string,unknown>}>;
 legacy:Array<{pattern:string;query:Record<string,unknown>;explain:string;captureCase?:'upper'|'preserve'}>;
}
export function loadQuestionPolicy():QuestionPolicy{
 const raw=parse(readFileSync(new URL('../../../config/agent/question-planner.yaml',import.meta.url),'utf8'),{merge:true});
 const schema=parse(readFileSync(new URL('../../../schema/query/question-planner-policy.schema.yaml',import.meta.url),'utf8'));
 const checked=new AjvValidator().validateWithSchema(raw,schema);if(!checked.valid)throw new Error('Invalid question planner policy: '+JSON.stringify(checked.errors));return raw;
}
/** Substitute only declared whole-value slots; user text is never code or a path. */
export function bindQuestionTemplate<T>(value:T,slots:Record<string,unknown>):T{
 const visit=(v:unknown):unknown=>{
  if(typeof v==='string'){
   const whole=v.match(/^\{\{([A-Za-z0-9_-]+)\}\}$/);if(whole){if(!Object.hasOwn(slots,whole[1]!))throw new Error('Missing question template binding.');return slots[whole[1]!];}
   return v.replace(/\{\{([A-Za-z0-9_-]+)\}\}/g,(_,key)=>String(slots[key]??''));
  }
  if(Array.isArray(v))return v.map(visit);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,visit(x)]));return v;
 };return visit(value) as T;
}
