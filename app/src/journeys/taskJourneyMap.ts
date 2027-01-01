import type {AgentTaskView,TaskAction,TaskPromptJourney} from '../types/agentTask'
import type {JourneyLane,JourneyMapModel,JourneySource,JourneyStep} from './JourneyMap'

/** A prompt journey step is positioned by the server from verified native
 * receipts only. A route visit, a local callback or a copied working value
 * never completes it; the map mirrors the derived status honestly. */
const promptJourneyStatus:Record<NonNullable<TaskPromptJourney['steps'][number]['status']>,JourneyStep['status']>={
 completed:'completed',current:'current',ready:'current',waiting:'waiting',blocked:'attention',expected:'expected'}

const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{}
function sources(action:TaskAction):JourneySource[]{
  return Object.entries(action.boundResult?.references??{}).map(([label,ref])=>({label,recordId:ref.recordId,revision:ref.revision}))
}
/** Projection of existing controller facts. Never infers a saved result from
 * visiting a route or a locally observed success callback. */
export function taskJourneyMap(view:AgentTaskView,surfaces:ReadonlyArray<{id:string;label:string}>):JourneyMapModel|null{
  const tasks=view.state.tasks
  const task=tasks.find(item=>item.taskId===view.projection.taskId)??tasks[tasks.length-1]
  if(!task||(!task.actions.length&&!task.composition?.steps.length&&!task.promptJourney))return null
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
  // A durable chat-objective journey is exposed as its own lane. Its steps
  // carry the scientist-facing need of every waiting slot and are positioned
  // only by verified native receipts derived server-side.
  let promptCurrentId:string|undefined
  if(task.promptJourney){
   const plan=task.promptJourney
   const journeySteps:JourneyStep[]=plan.steps.map(step=>({
    id:'journey:'+step.id,label:step.title,
    description:step.status==='completed'?'Saved by the native scientific tool.':step.needs?`Waiting for ${step.needs.label}.`:step.purpose||step.title,
    status:promptJourneyStatus[step.status],
    detail:step.receipt?`Verified native receipt ${step.receipt.recordId}@${step.receipt.revision}.`:step.needs?step.needs.label:step.status==='blocked'?step.reason??'The declared native dependency could not be verified.':'Unfinished values remain with this interaction.',
    sources:step.receipt?[{label:step.receipt.output,recordId:step.receipt.recordId,revision:step.receipt.revision}]:[],
    canOpen:false}))
   // A describe plan is a proposal: it is labelled as such and never marked as
   // underway. Only a started plan positions its current step from verified receipts.
   const laneLabel=plan.status==='partial'?'Requested journey (partial)':plan.status==='planned'?'Proposed journey (not started)':'Prompt journey'
   lanes.push({id:'prompt-journey',label:laneLabel,steps:journeySteps})
   promptCurrentId=plan.status!=='planned'&&plan.currentStep?'journey:'+plan.currentStep:undefined
  }
  // Parents occur before children in the durable action history. Each branch
  // owns its saved siblings; repeated ingredient visits never replace history.
  for(const parent of task.actions){
    const children=task.actions.filter(child=>child.parent?.actionId===parent.actionId)
    if(!children.length)continue
    lanes.push({id:'children:'+parent.actionId,label:'Resolve ingredients',parentStepId:ownerIds.get(parent.actionId)??'action:'+parent.actionId,steps:children.map(actionStep)})
  }
  const current=task.actions.find(action=>action.actionId===task.currentActionId)
  const currentStepId=promptCurrentId??(current?ownerIds.get(current.actionId)??'action:'+current.actionId:finished||cancelled?undefined:'return')
  const status=task.promptJourney?.status==='completed'?'completed':finished?'completed':cancelled?'cancelled':'active'
  return {id:task.taskId,title:String(task.prompt??task.context.intentPrompt??'Scientific journey'),status,lanes,...(currentStepId?{currentStepId}:{})}
}
