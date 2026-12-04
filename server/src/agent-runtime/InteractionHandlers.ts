import {PaperIntakeTaskService} from './PaperIntakeTaskService.js';
import {SequenceLibraryTaskService} from './SequenceLibraryTaskService.js';
import {SpecificityTaskService} from './SpecificityTaskService.js';
import {PrimerDesignTaskService} from './PrimerDesignTaskService.js';
import type {AppContext} from '../server.js';
import {GcTaskService,GcAnalysisTaskService} from './GcTaskService.js';
import {DnaAlignmentTaskService} from './DnaAlignmentTaskService.js';
import {OligoComparisonTaskService} from './OligoComparisonTaskService.js';
import {ConservationTaskService} from './ConservationTaskService.js';
import {MaterialTaskService,type MaterialTaskCompile} from './MaterialTaskService.js';
import {LabwareTaskService} from './LabwareTaskService.js';
import {PreparationTaskService} from './PreparationTaskService.js';
import {LocalCreationTaskService} from './LocalCreationTaskService.js';
import {EquipmentCreationTaskService} from './EquipmentCreationTaskService.js';
import {ProtocolTaskService,ProtocolHandoffTaskService} from './ProtocolTaskService.js';
import type {RuntimeAction,BoundResult} from './types.js';
import type {InteractionHandler} from './InteractionController.js';

/** The actual dispatcher factories, also inspected by read-only discovery.
 * Merely declaring a component in YAML never installs a native handler. */
interface NativeHandler {new(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile):InteractionHandler;compositionInputSchema:string;bindDependency?:(ctx:AppContext,actor:string,parent:RuntimeAction,bindingId:string,result:BoundResult)=>Promise<Record<string,unknown>>}
export const interactionHandlerTypes:Readonly<Record<string,()=>NativeHandler>>={
 'paper-intake':()=>PaperIntakeTaskService,
 'sequence-specificity':()=>SpecificityTaskService,
 'primer-design':()=>PrimerDesignTaskService,
 'sequence-regions':()=>ConservationTaskService,
 'oligo-comparison':()=>OligoComparisonTaskService,
 'oligo-intake':()=>OligoComparisonTaskService,
 'dna-alignment':()=>DnaAlignmentTaskService,
 'sequence-library':()=>SequenceLibraryTaskService,
 'gc-review':()=>GcTaskService,
 'gc-analysis':()=>GcAnalysisTaskService,
 'material-acquisition':()=>MaterialTaskService,
 'labware-creation':()=>LabwareTaskService,
 'formulation-preparation':()=>PreparationTaskService,
 'local-record-creation':()=>LocalCreationTaskService,
 'local-equipment-creation':()=>EquipmentCreationTaskService,
 'protocol-workbench':()=>ProtocolTaskService,
 'protocol-handoff':()=>ProtocolHandoffTaskService,
};
export const interactionHandlers:Readonly<Record<string,(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile)=>InteractionHandler>>=Object.fromEntries(Object.entries(interactionHandlerTypes).map(([id,getHandler])=>[id,(ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile)=>new (getHandler())(ctx,root,actor,compile)]));

export const nativeHandlerType=(id:string)=>Object.hasOwn(interactionHandlerTypes,id)?interactionHandlerTypes[id]!():undefined;
