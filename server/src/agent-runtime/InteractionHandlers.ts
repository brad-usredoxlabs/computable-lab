import type {AppContext} from '../server.js';
import {MaterialTaskService,type MaterialTaskCompile} from './MaterialTaskService.js';
import {LabwareTaskService} from './LabwareTaskService.js';
import type {InteractionHandler} from './InteractionController.js';

/** The actual dispatcher factories, also inspected by read-only discovery.
 * Merely declaring a component in YAML never installs a native handler. */
export const interactionHandlers:Readonly<Record<string,(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile)=>InteractionHandler>>={
 'material-acquisition':(ctx,root,actor,compile)=>new MaterialTaskService(ctx,root,actor,compile),
 'labware-creation':(ctx,root,actor,compile)=>new LabwareTaskService(ctx,root,actor,compile),
};
