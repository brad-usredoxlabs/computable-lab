import type {PlateEvent} from './events'
import type {Labware} from './labware'
export interface RunExecutionSurfaceState {working:Record<string,unknown>;dirty?:boolean;draftId?:string;attemptId?:string;eventId?:string}
export interface ExecutionPlanView {id:string;events:PlateEvent[];labwares:Labware[];methodInstances?:Array<{instanceId:string;method:{id:string};steps:Array<{stepId:string;eventIds:string[]}>}>}
export interface RunExecutionView {
 pendingReviews:Array<{draftId:string;revision:number}>
 runId:string;legacyStatus:string;activeAttemptId?:string;plan:ExecutionPlanView|null
 milestones:Record<string,{label:string;verified:boolean;reason?:string}>
 analysis:{available:boolean;reason?:string}
 backendAttempts:Array<{attemptId:string;status:string;mode:string;canLink:boolean}>
 attempts:Array<{history?:Array<{operation:string;observedAt:string|null;reason:string|null;actor:string;status:string;reviewId:string}>;attemptId:string;status:string;mode:string;state:string;operator:string;plan:ExecutionPlanView;actual:ExecutionPlanView;outcomes:Array<{recordId:string;actor:{actorId:string};planOutcome:{eventId:string;sequence:number;state:string;observedAt:string;actualDetails?:Record<string,unknown>;reason?:string}}>;executionComplete:boolean;saveIncomplete:boolean;coherent:boolean;review:{draftId:string;revision:number};planRef:{id:string;revisionRef:{id:string}}}>
}
