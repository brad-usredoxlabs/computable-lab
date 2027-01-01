/** Transport mirror; the registered inspection schema/Ajv owns validation. */
export interface ProtocolInspectionCursor {scopeKey:string;protocolId:string;revision:string;stepId:string;boundary:'before'|'after'}
export interface ProtocolInspectionGraph {id:string;scopeKey:string;stepId:string;sourceId:string;revisionRef:{kind:'record';type:'record-revision';id:string};sourceEventIds:string[];labwareIds:string[];events:Array<Record<string,unknown>>;labwares:Array<Record<string,unknown>>;planGraphId?:string;planEventIds?:string[]}
export interface ProtocolInspectionStep {stepId:string;status:'reviewed'|'needs-realization'|'blocked'|'documentation-only';diagnostics:string[];graph?:ProtocolInspectionGraph}
export interface ProtocolInspection {runId:string;protocolId:string;revision:string;scopeKey:string;steps:ProtocolInspectionStep[];attributedPlanEventIds?:string[]}
