import type {GcWorkingConfiguration,GcWorkingEvidence,GcWorkingSource} from './GcWorkingTypes.js';
// Transport-only declarations. Keep runtime services out of the browser type graph.
export interface DecisionPin {kind:'record';type:string;id:string;revisionRef:{kind:'record';type:'record-revision';id:string}}
interface WorkingPin {recordId:string;revision:string;fingerprint:string}
interface DecisionOwner {conversationId:string;taskId:string;actionId:string}
export interface GcDecisionSource {
 id:string;label:string;selection:GcWorkingSource;state:'current'|'previous'|'unresolved';diagnostic:string;jobStatus:string;
 attempt?:{jobId:string;analysisRunId?:string;status:string;diagnostic:string};
 parameters?:Record<string,unknown>;requestedParameters?:Record<string,unknown>;bindings:Record<string,DecisionPin>;
}
export interface GcDecisionSnapshot {
 title:string;notes:string;configuration:GcWorkingConfiguration;
 standard:{status:'reviewed'|'provisional';annotatedStandardRef?:DecisionPin;source:GcDecisionSource};
 samples:GcDecisionSource[];matrix:GcWorkingEvidence['matrix'];matches:GcWorkingEvidence['matches'];
 metric:{id:string;label:string;unit:string;definition:string};includeStandard:boolean;interpretation:string;
 completeness:'complete'|'partial';unresolvedCells:number;issues:string[];unavailable:GcWorkingEvidence['unavailable'];
 resultSelection:Record<string,Record<string,unknown>>;previousResults:Record<string,Record<string,unknown>>;
}
export interface GcAnalysisDecision {
 kind:'analysis-decision';id:string;schemaVersion:1;owner:string;component:string;runId:string;taskOwner:DecisionOwner;
 sessionId:string;workingVersion:number;configurationHash:string;evidenceHash:string;decisionHash:string;workingRevisionRef:DecisionPin;snapshotSchema:string;snapshot:GcDecisionSnapshot;sources:WorkingPin[];inputRef:string;requestId:string;requestFingerprint:string;
}
export interface ScientificSavePolicy {
 additionalReview:boolean;authority:string;authorized:boolean;canSave:boolean;diagnostic:string;
 partialDisposition:'allow'|'confirm'|'deny';
 signatureRequirements:Array<{action:string;statement:string;ruleId:string;reason:string}>;
}
export interface GcDecisionView {
 ref:DecisionPin;workingVersion:number;evidenceHash:string;decisionHash:string;snapshot:GcDecisionSnapshot;policy:ScientificSavePolicy;
}
