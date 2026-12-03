export interface HistoricalSource {
 kind:'private-file'|'record-commit'|'transaction-receipt';identity:string;contentHash:string;
 path?:string;recordId?:string;commit?:string;repositoryId?:string;
}
export interface HistoricalRequest {messageId?:string;taskId?:string;authorId?:string;text:string;fieldPath:string;occurredAt?:string;status?:string;redacted:boolean}
export interface HistoricalLink {
 relation:'explicit-reference'|'task-owner'|'native-review'|'transaction-receipt';
 target:{kind:'record'|'task'|'receipt';id:string;taskId?:string;actionId?:string;revision?:number|string;reviewHash?:string;occurredAt?:string};
 proof:{fieldPath:string;sourceHash:string;receiptSource?:HistoricalSource};
}
export interface HistoricalItem {
 kind:'task'|'conversation'|'native-record'|'transaction-receipt';identity:string;source:HistoricalSource;
 coverage:'exact'|'partial'|'missing';availability:'available'|'retained-capture';
 requests:HistoricalRequest[];links:HistoricalLink[];gaps:string[];occurredAt?:string;status?:string;
}
export interface HistoricalProjection extends HistoricalItem {
 id:string;actor:string;schemaVersion:1;policyHash:string;capturedAt:string;
 meaning:'historical-observation';confirmation:'not-inferred';
}
export interface HistoricalPage {items:HistoricalItem[];coverage:'exact'|'partial'|'missing';gaps:string[];nextCursor?:string;sourceSetHash:string}
export interface HistoricalHistory {entries:HistoricalProjection[];coverage:'exact'|'partial'|'missing';gaps:string[];citations?:import('../retrieval/types.js').Citation[]}
