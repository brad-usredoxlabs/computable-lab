import { projectJourneyResume } from '../ai/ProjectJourney.js';
import type {AppContext} from '../server.js';
import type {AgentResult,EditorContext,AgentClarificationAnswer} from '../ai/types.js';
import {CreationJourneyCheckpoint} from '../ai-threads/CreationJourneyCheckpoint.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import type {RuntimeTask} from './types.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';

interface ResumeInput {ctx:AppContext;root:string;actor:string;task:RuntimeTask;prompt:string;context:EditorContext;answers:AgentClarificationAnswer[];compiler?:MaterialTaskCompile}
/** Native origin owners interpret verified component results. Adding a new
 * domain registers its owner here; the plan controller remains domain-neutral. */
export const compositionResumeOwners:Readonly<Record<string,(input:ResumeInput)=>Promise<AgentResult>>>={
 'creation-checkpoint':async({ctx,root,actor,task,prompt,context,answers,compiler})=>{
  if(!compiler)throw new AgentRuntimeError('The original compiler is temporarily unavailable; accepted native results are preserved.',503);
  const surface=task.context.surface as Parameters<MaterialTaskCompile>[3];
  return new CreationJourneyCheckpoint(root,ctx.store).run(actor,prompt,surface,context,(restored,scoped)=>{
    if(surface==='analysis')projectJourneyResume.add(restored);
    return compiler(prompt,restored,scoped??answers,surface,actor);
  },answers);
 },
};
