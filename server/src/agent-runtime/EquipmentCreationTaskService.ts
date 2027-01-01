import type {AppContext} from '../server.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {LocalCreationTaskService} from './LocalCreationTaskService.js';
export class EquipmentCreationTaskService extends LocalCreationTaskService {
 constructor(ctx:AppContext,root:string,actor:string,compiler?:MaterialTaskCompile){super(ctx,root,actor,compiler,'local-equipment-creation')}
}
