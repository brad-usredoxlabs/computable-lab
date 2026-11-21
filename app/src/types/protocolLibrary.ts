import type {RecordRef} from './ref'
export type MethodRevisionRef = RecordRef
export interface ProtocolLibraryState {open:boolean;working:Record<string,unknown>;dirty?:boolean;draftId?:string}
export interface ProtocolMethodInstance {instanceId:string;method:{kind:'record';type:'local-protocol';id:string;revisionRef:MethodRevisionRef};bindings:Record<string,unknown>;parameters:Record<string,unknown>;steps:Array<{stepId:string;eventIds:string[]}>}
export interface ProtocolLibraryContext {
 runId:string
 resources:Array<{category:string;roleField:string;field:string;definitionField:string|null}>
 methods:Array<{methodId:string;revisionRef:MethodRevisionRef;title:string;steps:number}>
 source?:{sourceId:string;sourceRevisionRef?:MethodRevisionRef;title:string;roles:Record<string,Array<{roleId:string;description?:string}>>;parameters:Array<{name:string;type:string;default?:unknown;required?:boolean;unit?:string}>;steps:Array<{stepId:string;label?:string}>;inputs:Array<{category:string;sourceId:string;required:boolean}>;parameterBindings:Array<Record<string,unknown>>;parameterTargets:Array<{stepId:string;eventId:string;path:string;value:unknown}>}
 graph?:{id:string;events:unknown[];labwares:Array<{labwareId:string;name:string}>;equipments:Record<string,unknown>}
}
