import type {AgentTaskView} from '../types/agentTask'
import type {JourneyMapModel,JourneyStep} from './JourneyMap'
const object=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{}
/** Scientific milestones project native facts; selecting a dot never writes. */
export function oligoJourneyMap(view:AgentTaskView):JourneyMapModel|null{
 const task=view.state.tasks.find(item=>item.taskId===view.projection.taskId),roots=task?.actions.filter(action=>action.adapterId==='oligo-comparison'&&!action.parent)
 if(!task||!roots?.length)return null
 const current=task.actions.find(action=>action.actionId===task.currentActionId),main:JourneyStep[]=[{id:'objective',label:'Original request',description:task.prompt??'Compare oligos',status:'completed'}],lanes:JourneyMapModel['lanes']=[]
 let currentStepId:string|undefined
 for(const [index,action] of roots.entries()){
  const execution=object(action.workingValues.execution),done=action.status==='consumed'&&Boolean(action.boundResult),running=Boolean(execution.runId)||action.status==='saving',fields=object(action.workingValues.fields),prefix='oligo:'+action.actionId,active=current?.actionId===action.actionId||current?.parent?.actionId===action.actionId
  const sources=Object.entries(action.boundResult?.references??{}).map(([label,ref])=>({label,recordId:ref.recordId,revision:ref.revision})),revision=index?` · revision ${index+1}`:''
  const nativeUrl=action.continuation?.nativeSelection&&'url' in action.continuation.nativeSelection?action.continuation.nativeSelection.url:undefined
  const history=(phase:string)=>{
   if(!done||!nativeUrl?.startsWith('/')||nativeUrl.startsWith('//'))return {}
   const url=new URL(nativeUrl,'http://journey.invalid');url.searchParams.set('journeyMap',task.taskId);url.searchParams.set('journeyStep',prefix+':'+phase)
   return {canOpen:true,href:url.pathname+url.search}
  }
  main.push({id:prefix+':choose',label:'Choose oligos'+revision,description:`${fields.selection?.length??0} selected; primer/probe roles belong to this comparison.`,status:done||running?'completed':active?(current?.parent?'waiting':'current'):'expected',detail:'The saved backbone stays fixed. Add missing oligos in a retained child intake.',sources,canOpen:active&&!current?.parent,...history('choose')})
  main.push({id:prefix+':run',label:'Run comparison'+revision,description:'MAFFT places both orientations; the frozen native policy scores every original base.',status:done?'completed':execution.phase==='failed'||execution.phase==='uncertain'?'attention':active&&running?'current':'expected',...(execution.error?{attention:execution.error}:{}),detail:execution.phase??'An explicit Run accepts preparation and starts the native engine.',sources,canOpen:active&&!current?.parent,...history('run')})
  main.push({id:prefix+':result',label:'Comparison results'+revision,description:'Scores, ties, unmapped bases, chemistry and coordinate evidence remain inspectable.',status:done?'completed':'expected',sources,detail:done?'Saved by the native tool. Explicit revision keeps these results and creates a new decision.':'A queued run alone does not complete this step.',...history('result')})
  if(active)currentStepId=prefix+(running?':run':':choose')
  const children=task.actions.filter(child=>child.parent?.actionId===action.actionId)
  if(children.length)lanes.push({id:prefix+':children',label:'Add missing oligos',parentStepId:prefix+':choose',steps:children.map(child=>{
   const cancelled=child.status==='consumed'&&!child.boundResult,id='action:'+child.actionId
   if(child.actionId===task.currentActionId)currentStepId=id
   return {id,label:'Add oligo',description:String(child.input.query??'Supplied bases and modifications'),status:cancelled?'cancelled':child.status==='consumed'?'completed':child.actionId===task.currentActionId?'current':'expected',detail:cancelled?'Returned without creating an oligo.':'The parent selection and settings remain saved.',sources:Object.entries(child.boundResult?.references??{}).map(([label,ref])=>({label,recordId:ref.recordId,revision:ref.revision})),canOpen:child.actionId===task.currentActionId}
  })})
 }
 return {id:task.taskId,title:task.prompt??'Oligo comparison',status:task.status==='completed'?'completed':task.status==='cancelled'?'cancelled':'active',currentStepId,lanes:[{id:'main',label:'Oligo comparison',steps:main},...lanes]}
}
