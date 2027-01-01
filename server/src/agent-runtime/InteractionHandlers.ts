import type {AppContext} from '../server.js';
import type {RuntimeAction,BoundResult} from './types.js';
import type {InteractionHandler} from './InteractionController.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {interactionHandlerTypes} from './ComponentHandlers.generated.js';
export {interactionHandlerTypes};

/** The actual dispatcher factories, also inspected by read-only discovery.
 * Merely declaring a component in YAML never installs a native handler. */
export interface NativeHandler {new(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile):InteractionHandler;compositionInputSchema:string;
 verifySavedOutput?:(ctx:AppContext,actor:string,action:RuntimeAction,output:string,schema:string)=>Promise<{recordId:string;revision:string;recordKind:string}|undefined>;
 bindDependency?:(ctx:AppContext,actor:string,parent:RuntimeAction,bindingId:string,result:BoundResult)=>Promise<Record<string,unknown>>}
export const interactionHandlers:Readonly<Record<string,(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile)=>InteractionHandler>>=Object.fromEntries(Object.entries(interactionHandlerTypes).map(([id,getHandler])=>[id,(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile)=>new (getHandler())(ctx,root,actor,compile)]));

export const nativeHandlerType=(id:string)=>Object.hasOwn(interactionHandlerTypes,id)?interactionHandlerTypes[id]!():undefined;
