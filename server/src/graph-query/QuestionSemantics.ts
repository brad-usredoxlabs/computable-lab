import type {IndexEntry} from '../index/types.js';
import type {QuestionRequest,QuestionResolution} from './questionTypes.js';
import type {QuerySourceVersion} from './composableTypes.js';
import type {QuestionPolicy,QuestionRule} from './QuestionPolicy.js';
export class QuestionRefusal extends Error {
 constructor(readonly status:'clarification'|'unsupported'|'unavailable',readonly reason:string,message:string,readonly choices?:Array<{id:string;label:string;kind:string}>){super(message);}
}
export interface Obligation extends QuestionRule {text:string;id?:string;source?:QuerySourceVersion;search?:string;number?:number;unit?:string;operator?:string;from?:string;to?:string}
export interface QuestionMeaning {text:string;obligations:Obligation[];slots:Record<string,unknown>;resolutions:QuestionResolution[];allowedIds:Set<string>;optional:boolean}
const matches=(pattern:string,text:string)=>[...text.matchAll(new RegExp(pattern,'dgiu'))];
/** Calendar boundaries are server-resolved in the requested IANA zone. Search
 * the civil-date boundary rather than assuming that a day contains 24 hours. */
export function resolveQuestionTime(text:string,now:Date,timeZone:string,policy:QuestionPolicy):{from:string;to:string}{
 let formatter:Intl.DateTimeFormat;
 try{formatter=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});}catch{throw new QuestionRefusal('clarification','time-zone','Which IANA time zone should this question use?');}
 const ordinal=(date:Date)=>{const p=Object.fromEntries(formatter.formatToParts(date).map(v=>[v.type,v.value]));return Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day));};
 const today=ordinal(now),lower=text.toLowerCase();let from=today,to=today+86400000;
 if(lower==='yesterday'){from-=86400000;to-=86400000;}
 else if(lower==='last month'){const day=new Date(today);to=Date.UTC(day.getUTCFullYear(),day.getUTCMonth(),1);from=Date.UTC(day.getUTCFullYear(),day.getUTCMonth()-1,1);}
 else if(lower.startsWith('last ')){const weekday=policy.clock.weekdays.indexOf(lower.slice(5));if(weekday<0)throw new QuestionRefusal('unsupported','time','That time expression is not supported.');const ago=(new Date(today).getUTCDay()-weekday+7)%7||7;from=today-ago*86400000;to=from+86400000;}
 else if(lower!=='today')throw new QuestionRefusal('unsupported','time','That time expression is not supported.');
 const boundary=(target:number)=>{let lo=target-36*3600000,hi=target+36*3600000;while(lo<hi){const mid=Math.floor((lo+hi)/2);if(ordinal(new Date(mid))<target)lo=mid+1;else hi=mid;}if(ordinal(new Date(lo))!==target)throw new QuestionRefusal('clarification','time-zone','That calendar date does not exist in this time zone. Which interval do you mean?');return new Date(lo).toISOString();};
 return {from:boundary(from),to:boundary(to)};
}
export function questionMeaning(request:QuestionRequest,policy:QuestionPolicy,records:IndexEntry[],now:Date):QuestionMeaning{
 const text=request.text!.trim().replace(/[“”]/g,'"'),mask=new Uint8Array(text.length),protectedValues:Array<[number,number]>=[],negatives:Array<[number,number]>=[],optionals:Array<[number,number]>=[];
 const meaning:QuestionMeaning={text,obligations:[],slots:{},resolutions:[],allowedIds:new Set(request.selectedRecordIds??[]),optional:new RegExp(policy.optionalPattern,'iu').test(text)};
 const cover=(start:number,end:number)=>mask.fill(1,start,end);
 for(const rule of policy.rules)for(const match of matches(rule.pattern,text)){
  const start=match.index!,end=start+match[0].length;
  if(protectedValues.some(([a,b])=>start>=a&&end<=b)||rule.category!=='negative'&&negatives.some(([a,b])=>start>=a&&end<=b)||rule.category==='kind'&&optionals.some(([a,b])=>start>=a&&end<=b))continue;
  const o:Obligation={...rule,text:match[0]},groups=match.groups??{};
  if(['entity','seed'].includes(rule.category)&&groups.value){const span=match.indices?.groups?.value;if(span)protectedValues.push(span);}
  switch(rule.category){
   case 'entity':{
    const candidates=records.filter(r=>r.kind===rule.kind&&(groups.value?r.recordId===groups.value||r.title?.toLocaleLowerCase()===groups.value.toLocaleLowerCase():request.selectedRecordIds?.includes(r.recordId)));
    if(candidates.length!==1){
     if(!candidates.length&&/^[A-Z][A-Z0-9]*-[A-Za-z0-9_-]+$/.test(groups.value!)){o.id=groups.value!;}
     else throw new QuestionRefusal('clarification','identity',candidates.length?'Which saved record do you mean?':'Which accessible saved record do you mean?',candidates.slice(0,20).map(r=>({id:r.recordId,label:r.title??r.recordId,kind:r.kind!})));
    }else o.id=candidates[0]!.recordId;
    meaning.allowedIds.add(o.id!);meaning.slots[rule.kind!]=o.id;meaning.resolutions.push({kind:'identity',text:groups.value??match[0],id:o.id!});break;
   }
   case 'seed':o.search=JSON.stringify(groups.value);meaning.slots.search=o.search;break;
   case 'negative':negatives.push([start,end]);break;
   case 'optional':optionals.push([start,end]);break;
   case 'version':{
    const sources=request.sources??[];
    if(sources.length!==1)throw new QuestionRefusal('clarification','version','Which exact saved version should this question use?');
    o.source=sources[0]!;meaning.slots.source=o.source;
    if(o.source.kind==='private-journal')throw new QuestionRefusal('unsupported','private-version','Use an explicit structured selector for a private journal version.');
    o.id=o.source.kind==='record'?o.source.ref.id:o.source.recordId;meaning.allowedIds.add(o.id);break;
   }
   case 'quantity':{
    const unit=rule.units?.[groups.unit!.toLowerCase()],operator=rule.operators?.[groups.operator!.toLowerCase()],number=Number(groups.number);
    if(!unit||!operator||!Number.isFinite(number))throw new QuestionRefusal('unsupported','unit','That quantity or unit is not supported; no unit conversion was applied.');Object.assign(o,{unit,operator,number});Object.assign(meaning.slots,{unit,operator,number});break;
   }
   case 'time':{
    const timeZone=request.timeZone??policy.clock.defaultTimeZone,bounds=resolveQuestionTime(groups.value!,now,timeZone,policy);Object.assign(o,bounds);Object.assign(meaning.slots,bounds);meaning.resolutions.push({kind:'time',text:groups.value!,...bounds,timeZone,observedAt:now.toISOString()});break;
   }
   case 'actionVersion':o.id=groups.value!;meaning.slots.action=o.id;meaning.allowedIds.add(o.id!);break;
   case 'scope':if(!request.scope||!rule.scopeTypes?.includes(request.scope.type))throw new QuestionRefusal('clarification','scope','Which workspace scope should this question use?');meaning.resolutions.push({kind:'scope',text:match[0],id:request.scope.id});break;
  }
  meaning.obligations.push(o);cover(start,end);
 }
 for(const match of matches(policy.stopWords,text))cover(match.index!,match.index!+match[0].length);
 const unknown=text.split('').map((c,i)=>mask[i]?' ':c).join('').replace(/[^\p{L}\p{N}_-]/gu,' ').trim();
 if(unknown)throw new QuestionRefusal('unsupported','unrecognized-clause','Part of this question is outside the supported query vocabulary. Rephrase it or use a structured query; no clauses were dropped.');
 if(!meaning.obligations.length)throw new QuestionRefusal('unsupported','empty-meaning','Name the records or relationships you want to inspect.');
 return meaning;
}
