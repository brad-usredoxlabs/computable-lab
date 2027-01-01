import type {ComposableGraphQuery,ComposableGraphResult,ComposableQueryError,QuerySourceVersion} from './composableTypes.js';
import type {QueryScope} from './types.js';
export interface QuestionRequest {queryVersion:2;text?:string;query?:ComposableGraphQuery;scope?:Pick<QueryScope,'type'|'id'>;selectedRecordIds?:string[];sources?:QuerySourceVersion[];timeZone?:string;execute?:boolean}
export interface QuestionResolution {kind:'identity'|'time'|'scope';text:string;id?:string;from?:string;to?:string;timeZone?:string;observedAt?:string}
interface QuestionBase {queryVersion:2;planningId:string;resolutions:QuestionResolution[]}
export type QuestionResult=QuestionBase&({status:'ready';query:ComposableGraphQuery;explain:string;deterministic:boolean;result?:ComposableGraphResult|ComposableQueryError}|{status:'clarification'|'unsupported'|'unavailable';reason:string;message:string;choices?:Array<{id:string;label:string;kind:string}>});
export type QuestionCapture=QuestionResult;
export interface QuestionCapabilities {requestSchema:string;resultSchema:string;defaultTimeZone:string;modelConfigured:boolean;offlineForms:string[];maxModelCalls:number}
