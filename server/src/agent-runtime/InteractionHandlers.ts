import type {AppContext} from '../server.js';
import {MaterialTaskService,type MaterialTaskCompile} from './MaterialTaskService.js';
import {LabwareTaskService} from './LabwareTaskService.js';
import type {InteractionHandler} from './InteractionController.js';

/** The actual dispatcher factories, also inspected by read-only discovery.
 * Merely declaring a component in YAML never installs a native handler. */
export const interactionHandlerTypes:Readonly<Record<string,()=>typeof MaterialTaskService|typeof LabwareTaskService>>={
 'material-acquisition':()=>MaterialTaskService,
 'labware-creation':()=>LabwareTaskService,
};
export const interactionHandlers:Readonly<Record<string,(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile)=>InteractionHandler>>=Object.fromEntries(Object.entries(interactionHandlerTypes).map(([id,getHandler])=>[id,(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile)=>new (getHandler())(ctx,root,actor,compile)]));

export const nativeHandlerType=(id:string)=>Object.hasOwn(interactionHandlerTypes,id)?interactionHandlerTypes[id]!():undefined;
