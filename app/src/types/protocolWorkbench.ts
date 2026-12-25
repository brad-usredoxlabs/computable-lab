export interface ProtocolBranchDraft extends Record<string, unknown> {
  title?: string
  steps: Array<Record<string, unknown> & { stepId: string; label?: string }>
}
export interface ProtocolSourceResource {
  id: string
  label: string
  sourceText: string
  provenance: { pageStart: number; pageEnd?: number }
}
export interface ProtocolBranchQuestion {
  axisId: string
  question: string
  evidence?: Array<{ quote: string; page?: number }>
  conditions: Array<{ id: string; label?: string; then_stepIds?: string[] }>
}
export interface ProtocolAuthoringState {
  sourceId: string
  sourceToken: string
  phase: 'extracting' | 'choosing' | 'drafting' | 'review' | 'failed'
  choices: Record<string, string>
  candidateId?: string
  familyDraftId?: string
  error?: string
  edited?: boolean
}
export interface ProtocolAuthoringView {
  checkpoint?: {recordId:string}
  acceptance?: ProtocolAcceptanceView
  token: string
  sourceToken: string
  source: { id: string; title: string; pages?: Array<{pageNumber:number; text:string}> }
  authoring?: ProtocolAuthoringState
  questions: ProtocolBranchQuestion[]
  sourceContext?: Array<{ page: number; text: string }>
  choices: Record<string, string>
  family: ProtocolBranchDraft | null
  candidate: { steps: unknown[] } | null
  complete: boolean
  stale: boolean
  preview: {
    draft: ProtocolBranchDraft
    related?: Array<{sectionId:string; draft:ProtocolBranchDraft; calls:Array<{stepId:string;sectionId:string}>}>
    calls?: Array<{stepId:string;sectionId:string}>
    formulations?: Array<{tableId:string;name:string;sourceText:string;page:number;materialId?:string;saved?:{name:string;recordId:string;recipeId:string}}>
    sourceSteps: Array<{ id: string; sourceText: string; provenance: { pageStart: number } }>
    materials: ProtocolSourceResource[]
    equipment: ProtocolSourceResource[]
    labware: ProtocolSourceResource[]
  } | null
}
export interface ProtocolAuthoringRequest {
  task?: ProtocolTaskRequest
  operation: 'extract' | 'choose' | 'draft' | 'edit' | 'preview-edit'
  sourceId: string
  sourceToken: string
  expectedToken: string
  choices?: Record<string, string>
  draft?: ProtocolBranchDraft
}
export interface ProtocolTaskRequest {conversationId:string;taskId:string;actionId:string;expectedActionRevision:number;proposalDeliveryId?:string}
export interface ProtocolSaveReview {
  draftId: string
  revision: number
  reviewHash: string
  canAccept: boolean
  diagnostics: Array<{ severity?: string; message: string }>
  result: {
    localMethodReview?: LocalMethodReview
    sourceId?: string; familyId?: string; familyTitle?: string; familyStepCount?: number; familyRevisionRef?: { id: string }
    relatedProtocols?: Array<{id:string;revisionRef:{id:string};label:string}>
    procedureId?: string; procedureTitle?: string; procedureStepCount?: number; procedureRevisionRef?: { id: string }
    runId?: string; runTitle?: string
    localProtocolId?:string;localProtocolRevisionRef?:{id:string};localProtocolTitle?:string;localProtocolStepCount?:number
  }
}
export interface LocalMethodReview {
 rationale:string
 substitutions:Array<{role:string;material_ref:{kind:'record';id:string;type:string;label?:string};rationale:string;sourceStepIds?:string[];quantity?:{value:number;unit:string;dimension:'volume'|'mass'|'molar'|'count'};compatibility:{status:'unresolved'|'scientist-reviewed';assumptions:string[]}}>
 legacyAdaptationId?:string
 supersedesId?:string
 originId?:string
}
export interface ReferencedProcedure {
  parentStepId:string
  recordId:string
  revisionRef:{id:string}
  title:string
  steps:Array<{stepId:string;ordinal:number;label:string}>
}
export interface ProtocolMethodView {
 procedures?:ReferencedProcedure[]
 protocol:{recordId:string;payload:ProtocolBranchDraft}
 localProtocol?:{recordId:string;payload:Record<string,unknown>}
 localMethod?:{omittedStepIds:string[];requiresReview:boolean;diagnostics:string[];rationale?:string;stepOrigins:Array<{stepId:string;origin:string;sourceStepId?:string}>;materials:Array<LocalMethodReview['substitutions'][number]&{label:string;material:Record<string,unknown>}>}
}
export interface ProtocolAcceptanceView {
  status: 'none' | 'review' | 'incomplete' | 'accepted' | 'rejected'
  runToken?: string
  attached: boolean
  compiled?: ProtocolSaveReview
}
export type ProtocolAcceptanceRequest =
  | { operation: 'compile'; workbenchToken: string; reviewedSourceContext: true; localMethod?:LocalMethodReview }
  | { operation: 'accept' | 'reject' | 'attach'; draftId: string; revision: number; reviewHash: string; expectedRunToken?: string }
