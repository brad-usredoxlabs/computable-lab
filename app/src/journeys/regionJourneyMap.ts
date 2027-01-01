import type {AgentTaskView} from '../types/agentTask'
import type {JourneyMapModel,JourneyStep} from './JourneyMap'
export function regionJourneyMap(view:AgentTaskView):JourneyMapModel|null{
 const task=view.state.tasks.find(t=>t.taskId===view.projection.taskId),roots=task?.actions.filter(a=>a.adapterId==='sequence-regions');if(!task||!roots?.length)return null
 const steps:JourneyStep[]=[{id:'objective',label:'Original question',description:task.prompt??'Review alignment regions',status:'completed'}],lanes:JourneyMapModel['lanes']=[]
 let currentStepId:string|undefined
 for(const [i,a] of roots.entries()){
  const done=a.status==='consumed'&&Boolean(a.boundResult),active=a.actionId===task.currentActionId,fields=a.workingValues.fields as Record<string,any>??{},prefix='regions:'+a.actionId,suffix=i?' · revision '+(i+1):'',selection=a.continuation?.nativeSelection,url=selection&&'url' in selection?selection.url:undefined
  const groupsReady=Boolean(fields.question?.trim()&&fields.metric&&typeof fields.coverage==='number'&&Object.values(fields.membership??{}).length&&Object.values(fields.membership??{}).every((row:any)=>row.role&&(row.role!=='excluded'||row.reason?.trim())))
  const currentPhase=a.status==='saving'?'saved':groupsReady?'regions':'question'
  const sources=Object.entries(a.boundResult?.references??{}).map(([label,ref])=>({label,recordId:ref.recordId,revision:ref.revision}))
  for(const phase of ['question','regions','saved']){
   const id=prefix+':'+phase,href=done&&url?url+'&journeyMap='+encodeURIComponent(task.taskId)+'&journeyStep='+encodeURIComponent(id):undefined
   steps.push({id,label:({question:'Question and groups',regions:'Select regions',saved:'Saved regions'})[phase]+suffix,description:phase==='question'?String(fields.question??task.prompt):phase==='regions'?(fields.regions?.length??0)+' selected alignment ranges':'The native save verifies statistics, source maps and dependency review.',status:done?'completed':active&&phase===currentPhase?'current':active&&groupsReady&&phase==='question'?'completed':'expected',detail:phase==='question'?'Working group choices are retained; scientific records are committed by Save regions.':'Inspection never changes or recomputes saved scientific records.',sources,canOpen:Boolean(href)||active,...(href?{href}:{})})
  }
  if(active)currentStepId=prefix+':'+currentPhase
  const searches=a.workingValues.searches as Array<{id:string}>??[]
  if(searches.length||a.workingValues.pendingSearch)lanes.push({id:prefix+':search',parentStepId:prefix+':question',label:'Retained source searches',steps:[...searches.map((ref,index)=>({id:prefix+':search:'+index,label:'Search '+(index+1),description:'Retained query, returned candidates, provider count and explicit review decisions.',status:'completed' as const,sources:[{label:'Search revision',recordId:ref.id}]})),...(a.workingValues.pendingSearch?[{id:prefix+':search:pending',label:'Search in progress',description:'Only an explicit Search resumes interrupted retrieval.',status:'waiting' as const}]:[])]})
 }
 return {id:task.taskId,title:task.prompt??'Alignment regions',status:task.status==='completed'?'completed':'active',currentStepId,lanes:[{id:'main',label:'Alignment regions',steps},...lanes]}
}
