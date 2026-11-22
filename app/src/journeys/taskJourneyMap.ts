import type {AgentTaskView,TaskAction} from '../types/agentTask'
import type {JourneyLane,JourneyMapModel,JourneySource,JourneyStep} from './JourneyMap'

const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}
function sources(action:TaskAction):JourneySource[]{
  return Object.entries(action.boundResult?.references??{}).map(([label,ref])=>({label,recordId:ref.recordId,revision:ref.revision}))
}
/** Projection of existing controller facts. Never infers a saved result from
 * visiting a route or a locally observed success callback. */
export function taskJourneyMap(view:AgentTaskView,surfaces:ReadonlyArray<{id:string;label:string}>):JourneyMapModel|null{
  const task=view.state.tasks.find(item=>item.taskId===view.projection.taskId)??view.state.tasks.at(-1)
  if(!task||(!task.actions.length&&!task.composition?.steps.length))return null
  const label=(action:TaskAction)=>surfaces.find(surface=>surface.id===action.surfaceId)?.label??'Scientific review'
  const actionStep=(action:TaskAction):JourneyStep=>{
    const execution=object(action.workingValues.execution),failed=execution.phase==='failed'||!!action.workingValues.saveError
    const result=sources(action),done=['consumed','result-ready'].includes(action.status)&&result.length>0
    return {id:'action:'+action.actionId,label:label(action),description:String(action.input.query??action.input.name??label(action)),
      status:failed?'attention':done?'completed':action.status==='cancelled'?'cancelled':action.status==='suspended'?'waiting':task.currentActionId===action.actionId?'current':'expected',
      detail:action.status==='saving'?'Saving the accepted review. Reopening inspects the existing save.':done?'Saved by the native scientific tool.':action.status==='suspended'?'The parent form is retained while its ingredient is resolved.':action.review?'A native review is ready; viewing this step does not accept it.':'Unfinished values remain with this interaction.',
      sources:result,canOpen:task.currentActionId===action.actionId,...(failed?{attention:String(action.workingValues.saveError??execution.error??'Inspect the saved operation before retrying.')}:{})}
  }
  const main:JourneyStep[]=[{id:'objective',label:'Original request',description:String(task.prompt??task.context.intentPrompt??'Original scientific objective'),status:'completed'}]
  const roots=task.actions.filter(action=>!action.parent),ownerIds=new Map<string,string>()
  if(task.composition){for(const step of task.composition.steps){
    const action=roots.find(action=>action.compositionStep===step.id&&(!action.compositionId||action.compositionId===task.composition!.id))
    const item:JourneyStep=action?{...actionStep(action),label:step.title,description:step.query}: {id:'step:'+step.id,label:step.title,description:step.query,status:step.status==='completed'?'completed':step.id===task.composition.currentStep?'current':'expected'}
    if(action)ownerIds.set(action.actionId,item.id)
    main.push(item)
  }}
  for(const action of roots.filter(action=>!ownerIds.has(action.actionId))){const item=actionStep(action);main.push(item);ownerIds.set(action.actionId,item.id)}
  const finished=task.status==='completed',cancelled=task.status==='cancelled'
  main.push({id:'return',label:finished?'Saved result':cancelled?'Journey cancelled':'Return to original request',description:finished?'The native saved result remains available in this conversation.':cancelled?'Previously saved records remain available. This journey will not dispatch more work.':'Resume the original objective after its dependencies. The original Save or Apply remains explicit.',status:finished?'completed':cancelled?'cancelled':!task.currentActionId?'current':'expected'})
  const lanes:JourneyLane[]=[{id:'main',label:'Main journey',steps:main}]
  // Parents occur before children in the durable action history. Each branch
  // owns its saved siblings; repeated ingredient visits never replace history.
  for(const parent of task.actions){
    const children=task.actions.filter(child=>child.parent?.actionId===parent.actionId)
    if(!children.length)continue
    lanes.push({id:'children:'+parent.actionId,label:'Resolve ingredients',parentStepId:ownerIds.get(parent.actionId)??'action:'+parent.actionId,steps:children.map(actionStep)})
  }
  const current=task.actions.find(action=>action.actionId===task.currentActionId)
  const currentStepId=current?ownerIds.get(current.actionId)??'action:'+current.actionId:finished||cancelled?undefined:'return'
  return {id:task.taskId,title:String(task.prompt??task.context.intentPrompt??'Scientific journey'),status:finished?'completed':cancelled?'cancelled':'active',lanes,...(currentStepId?{currentStepId}:{})}
}
