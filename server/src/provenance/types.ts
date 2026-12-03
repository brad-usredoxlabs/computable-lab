import type {ResolvedCitationReference} from '../retrieval/types.js';
import type {QueryCapture} from '../graph-query/composableTypes.js';
import type {QuestionCapture} from '../graph-query/questionTypes.js';
export interface SourcePin {kind:'record';type:string;id:string;revisionRef:{kind:'record';type:'record-revision';id:string};contentHash:string}
export interface NativeActionLinkage {schemaVersion:1;requestRefs:SourcePin[];actionIds:string[]}
export type Origin={kind:'chat';endpoint:string;threadId:string;messageId:string;conversationId?:string;taskId?:string;route?:string}
  | {kind:'direct-ui'|'api'|'import'|'background';component:string;entryPoint:string;parentActionId?:string};
export interface CapturedRequest {
  kind:'action-request';id:string;schemaVersion:1;title:string;
  actor:{id:string;authority:'resolved-user'|'configured-service'};origin:Origin;observedAt:string;capturedAt:string;
  content?:{mode:'verbatim'|'redacted';value:string;hashAlgorithm:'sha256';contentHash:string;redactions?:Array<{start:number;end:number;ruleId:string;replacement:string;reason:string;offsetUnit:'utf16-code-units'}>};
  intent?:{operation:string;values:Record<string,unknown>};relations:Array<{relation:string;requestRef:SourcePin}>;attachments:SourcePin[];
  capture:{mode:'live';policyVersion:1;sourceHash:string};
}
export type WorkingHistoryRequest={target:{kind:'record'|'action';id:string}|{kind:'task';conversationId:string;taskId:string};cursor?:string};
export interface WorkingHistory {
 storage:'actor-private-journal';completeness:'complete'|'partial';gaps:string[];nextCursor?:string;
 actions:Array<{actionId:string;initiatingRequestId:string;operation:{component:string;id:string};requests:CapturedRequest[];events:Array<{action:string;occurredAt:string;executionKind?:string;failureCode?:string}>;retrievals:ResolvedCitationReference[];queries?:QueryCapture[];plans?:QuestionCapture[]}>;
}
